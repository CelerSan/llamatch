"""Backup and restore of the whole data folder (`make backup`, `make restore`, and
`make prod-backup`, `make prod-restore`).

Usage (inside a container, data folder on /data, backups on /backups):
    python -m llamatch.backup create  --data /data --backups /backups
    python -m llamatch.backup restore --data /data --backups /backups --file NAME

An archive (.tar.gz, readable by its owner only) holds everything in the data folder: the
database, attached files, certificate, and secret.key, without which the saved API keys cannot
be read. Left out: the automatic copies of data/backups and SQLite's temporary files.

Only the standard library is used: the module also runs inside an older production image, to
back it up before an update."""

import argparse
import json
import logging
import os
import shutil
import sqlite3
import sys
import tarfile
import tempfile
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

logger = logging.getLogger(__name__)

DATABASE = "llamatch.db"
MANIFEST = "llamatch-backup.json"
FORMAT = 1
ADDED_MODELS = "embeddings"  # data/embeddings: large, downloaded again if needed
AUTOMATIC_BACKUPS = "backups"  # data/backups: copies made before each migration
WORK_PREFIX = ".llamatch-"  # working folders inside the data folder
MIGRATIONS = Path(__file__).resolve().parent.parent / "alembic" / "versions"


class BackupError(Exception):
    """The backup or the restore cannot be done; the message is shown to the user (French)."""


def _skipped(name: str) -> bool:
    """Entries of the data folder that are neither saved nor replaced."""
    return name in (AUTOMATIC_BACKUPS, ADDED_MODELS) or name.startswith(WORK_PREFIX)


def _database_file(name: str) -> bool:
    return name in (DATABASE, f"{DATABASE}-wal", f"{DATABASE}-shm", f"{DATABASE}-journal")


def _check_database(path: Path) -> tuple[str | None, int]:
    """(schema version, number of conversations) of a healthy Llamatch database."""
    try:
        with closing(sqlite3.connect(path)) as db:
            if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise BackupError("La base de données est abîmée.")
            tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master")}
            if "alembic_version" not in tables:
                raise BackupError("Ce fichier n'est pas une base de données Llamatch.")
            version = db.execute("SELECT version_num FROM alembic_version").fetchone()
            count = 0
            if "conversations" in tables:
                count = db.execute("SELECT count(*) FROM conversations").fetchone()[0]
    except sqlite3.DatabaseError as exc:
        raise BackupError("La base de données est illisible.") from exc
    return (version[0] if version else None), count


def _copy_database(source: Path, target: Path) -> None:
    """SQLite's own backup: a consistent copy, even while Llamatch is running."""
    with closing(sqlite3.connect(source)) as db, closing(sqlite3.connect(target)) as copy:
        db.backup(copy)
        # A single file, without -wal beside it.
        copy.execute("PRAGMA journal_mode=DELETE")


def create(data: Path, backups: Path, label: str = "llamatch") -> Path:
    """Writes backups/<label>-<date>.tar.gz and returns its path."""
    if not (data / DATABASE).is_file():
        raise BackupError("Aucune base de données à sauvegarder : lance d'abord Llamatch une fois.")
    backups.mkdir(parents=True, exist_ok=True)
    now = datetime.now(UTC)
    target = backups / f"{label}-{now.strftime('%Y%m%d-%H%M%S-%f')}.tar.gz"
    with tempfile.TemporaryDirectory(prefix=".en-cours-", dir=backups) as folder:
        work = Path(folder)
        copy = work / DATABASE
        _copy_database(data / DATABASE, copy)
        version, conversations = _check_database(copy)
        manifest = work / MANIFEST
        manifest.write_text(
            json.dumps(
                {
                    "format": FORMAT,
                    "created_at": now.isoformat(),
                    "schema_version": version,
                    "conversations": conversations,
                }
            )
        )
        partial = work / "archive"
        partial.touch(mode=0o600)
        with tarfile.open(partial, "w:gz") as archive:
            archive.add(manifest, MANIFEST)
            archive.add(copy, DATABASE)
            for entry in sorted(data.iterdir()):
                if not _skipped(entry.name) and not _database_file(entry.name):
                    archive.add(entry, entry.name, filter=_plain_files_only)
        partial.rename(target)  # appears only once complete
    return target


def _plain_files_only(member: tarfile.TarInfo) -> tarfile.TarInfo | None:
    if member.isfile() or member.isdir():
        return member
    logger.warning("Ignoré (lien ou fichier spécial) : %s", member.name)
    return None


def _extract(archive: Path, folder: Path) -> dict:
    """Unpacks into `folder` and checks everything, before the current data is touched."""
    try:
        with tarfile.open(archive, "r:gz") as tar:
            members = tar.getmembers()
            if any(not (m.isfile() or m.isdir()) for m in members):
                raise BackupError("Cette archive contient des liens : elle est refusée.")
            # filter="data": refuses paths that leave the folder.
            tar.extractall(folder, members=members, filter="data")
        manifest = json.loads((folder / MANIFEST).read_text())
    except (tarfile.TarError, OSError, EOFError, ValueError) as exc:
        raise BackupError("Cette sauvegarde est abîmée ou n'en est pas une.") from exc
    if not isinstance(manifest, dict) or manifest.get("format") != FORMAT:
        raise BackupError("Cette sauvegarde vient d'une version de Llamatch non reconnue.")
    if not (folder / DATABASE).is_file():
        raise BackupError("Cette sauvegarde ne contient pas de base de données.")
    version, _ = _check_database(folder / DATABASE)
    known = {p.name.split("_")[0] for p in MIGRATIONS.glob("*.py")}
    if known and version not in known:
        raise BackupError(
            f"Cette sauvegarde vient d'un Llamatch plus récent (base {version}) : "
            "mets d'abord Llamatch à jour."
        )
    (folder / MANIFEST).unlink()
    return manifest


def _swap(data: Path, incoming: Path, previous: Path) -> None:
    """Current data → `previous`, then `incoming` → data. Undone if anything fails."""
    out: list[str] = []
    arrived: list[str] = []
    try:
        for entry in [e for e in sorted(data.iterdir()) if not _skipped(e.name)]:
            entry.rename(previous / entry.name)
            out.append(entry.name)
        for entry in sorted(incoming.iterdir()):
            if not _skipped(entry.name):
                entry.rename(data / entry.name)
                arrived.append(entry.name)
    except OSError as exc:
        for name in arrived:
            (data / name).rename(incoming / name)
        for name in out:
            (previous / name).rename(data / name)
        raise BackupError("La restauration a échoué : tes données sont inchangées.") from exc


def restore(data: Path, backups: Path, name: str) -> tuple[dict, Path | None]:
    """Replaces the data folder's content by an archive's. Llamatch must be stopped.

    The archive is unpacked and checked first; the current data is saved in a new archive;
    then the two are swapped by renaming, and put back if anything fails.
    Returns (manifest, archive of the data replaced)."""
    archive = backups / name
    if Path(name).name != name or not archive.is_file():
        raise BackupError("Sauvegarde introuvable.")
    data.mkdir(parents=True, exist_ok=True)
    incoming = Path(tempfile.mkdtemp(prefix=f"{WORK_PREFIX}nouveau-", dir=data))
    previous = Path(tempfile.mkdtemp(prefix=f"{WORK_PREFIX}ancien-", dir=data))
    try:
        manifest = _extract(archive, incoming)
        saved = None
        if (data / DATABASE).is_file():
            saved = create(data, backups, "avant-restauration")
        _swap(data, incoming, previous)
        shutil.rmtree(previous, ignore_errors=True)
    finally:
        shutil.rmtree(incoming, ignore_errors=True)
        if previous.is_dir() and not any(previous.iterdir()):
            previous.rmdir()  # never deleted while it still holds data
    return manifest, saved


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="llamatch.backup")
    parser.add_argument("action", choices=("create", "restore"))
    parser.add_argument("--data", type=Path, default=Path("/data"))
    parser.add_argument("--backups", type=Path, default=Path("/backups"))
    parser.add_argument("--file", default="")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.WARNING, format="%(message)s")
    os.umask(0o077)
    try:
        if args.action == "create":
            path = create(args.data, args.backups)
            size = max(1, round(path.stat().st_size / 1000))
            print(f"✅ Sauvegarde créée : {path.name} ({size} Ko)")
            print("   Garde ce fichier privé : il contient tes conversations et la clé qui")
            print("   déchiffre tes clés API.")
        else:
            manifest, saved = restore(args.data, args.backups, args.file)
            print(f"✅ Données restaurées ({manifest.get('conversations', 0)} conversation(s)).")
            if saved is not None:
                print(f"   Les données remplacées sont gardées dans : {saved.name}")
    except (BackupError, OSError) as exc:
        print(f"❌ {exc}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
