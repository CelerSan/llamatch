"""Step 40: `make backup` and `make restore` (llamatch/backup.py)."""

import io
import json
import sqlite3
import tarfile
from contextlib import closing
from pathlib import Path

import pytest

from llamatch import backup
from llamatch.config import get_settings
from llamatch.db import make_engine, run_migrations


@pytest.fixture
def folders(data_dir, tmp_path):
    """A data folder with a database, a key, an attached file and an automatic backup."""
    data_dir.mkdir(parents=True)
    engine = make_engine(get_settings().database_url)
    run_migrations(engine)
    engine.dispose()
    (data_dir / "secret.key").write_text("clef")
    (data_dir / "secret.key").chmod(0o600)
    (data_dir / "uploads" / "1").mkdir(parents=True)
    (data_dir / "uploads" / "1" / "a.png").write_bytes(b"image")
    (data_dir / "backups").mkdir()
    (data_dir / "backups" / "auto.db").write_bytes(b"auto")
    write_meta(data_dir, "avant")
    return data_dir, tmp_path / "sauvegardes"


def write_meta(data: Path, value: str) -> None:
    with closing(sqlite3.connect(data / "llamatch.db")) as db, db:
        db.execute("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('essai', ?)", (value,))


def read_meta(data: Path) -> str:
    with closing(sqlite3.connect(data / "llamatch.db")) as db:
        return db.execute("SELECT value FROM app_meta WHERE key = 'essai'").fetchone()[0]


def snapshot(data: Path) -> dict[str, bytes]:
    return {
        str(p.relative_to(data)): p.read_bytes()
        for p in sorted(data.rglob("*"))
        if p.is_file() and not p.name.endswith(("-wal", "-shm"))
    }


def test_backup_then_restore_brings_everything_back(folders):
    data, backups = folders
    archive = backup.create(data, backups)
    assert archive.stat().st_mode & 0o077 == 0  # private: it holds secret.key
    assert [p.name for p in backups.iterdir()] == [archive.name]  # nothing left behind

    write_meta(data, "après")
    (data / "secret.key").write_text("autre")
    (data / "uploads" / "1" / "a.png").unlink()
    (data / "uploads" / "1" / "b.png").write_bytes(b"nouveau")

    manifest, saved = backup.restore(data, backups, archive.name)

    assert manifest["conversations"] == 0
    assert read_meta(data) == "avant"
    assert (data / "secret.key").read_text() == "clef"
    assert (data / "secret.key").stat().st_mode & 0o777 == 0o600
    assert [p.name for p in (data / "uploads" / "1").iterdir()] == ["a.png"]
    assert (data / "backups" / "auto.db").read_bytes() == b"auto"  # untouched
    assert not list(data.glob(".llamatch-*"))
    # The data replaced was saved: restoring it goes back to where we were.
    backup.restore(data, backups, saved.name)
    assert read_meta(data) == "après"
    assert (data / "uploads" / "1" / "b.png").read_bytes() == b"nouveau"


def test_backup_while_the_database_is_open(folders):
    """Changes still in SQLite's -wal file are in the backup."""
    data, backups = folders
    with closing(sqlite3.connect(data / "llamatch.db")) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("UPDATE app_meta SET value = 'en cours' WHERE key = 'essai'")
        db.commit()
        archive = backup.create(data, backups)
    with tarfile.open(archive) as tar:
        names = tar.getnames()
    assert "llamatch.db" in names and not [n for n in names if n.endswith(("-wal", "-shm"))]
    assert not [n for n in names if n.startswith("backups")]
    write_meta(data, "après")
    backup.restore(data, backups, archive.name)
    assert read_meta(data) == "en cours"


def test_restore_in_an_empty_folder(folders, tmp_path):
    data, backups = folders
    archive = backup.create(data, backups)
    _, saved = backup.restore(tmp_path / "neuf", backups, archive.name)
    assert saved is None
    assert read_meta(tmp_path / "neuf") == "avant"


def test_nothing_to_back_up(tmp_path):
    with pytest.raises(backup.BackupError, match="Aucune base"):
        backup.create(tmp_path / "vide", tmp_path / "sauvegardes")


def make_archive(path: Path, files: dict[str, bytes], link: str | None = None) -> str:
    path.parent.mkdir(exist_ok=True)
    with tarfile.open(path, "w:gz") as tar:
        for name, content in files.items():
            info = tarfile.TarInfo(name)
            info.size = len(content)
            tar.addfile(info, io.BytesIO(content))
        if link:
            info = tarfile.TarInfo("lien")
            info.type, info.linkname = tarfile.SYMTYPE, link
            tar.addfile(info)
    return path.name


GOOD = json.dumps({"format": 1}).encode()


@pytest.mark.parametrize(
    ("files", "link"),
    [
        ({"autre.txt": b"x"}, None),  # not a backup
        ({backup.MANIFEST: GOOD}, None),  # no database
        ({backup.MANIFEST: GOOD, "llamatch.db": b"pas une base"}, None),
        ({backup.MANIFEST: b'{"format": 99}', "llamatch.db": b""}, None),
        ({backup.MANIFEST: GOOD, "../dehors.txt": b"x"}, None),
        ({backup.MANIFEST: GOOD}, "/etc/passwd"),
    ],
)
def test_a_bad_archive_changes_nothing(folders, files, link):
    data, backups = folders
    before = snapshot(data)
    name = make_archive(backups / "mauvaise.tar.gz", files, link)
    with pytest.raises(backup.BackupError):
        backup.restore(data, backups, name)
    assert snapshot(data) == before
    assert not list(data.glob(".llamatch-*"))
    assert not list(data.parent.rglob("dehors.txt"))


def test_a_truncated_archive_or_a_wrong_name_changes_nothing(folders):
    data, backups = folders
    archive = backup.create(data, backups)
    content = archive.read_bytes()
    archive.write_bytes(content[: len(content) // 2])
    before = snapshot(data)
    for name in (archive.name, "absente.tar.gz", f"../{backups.name}/{archive.name}", ""):
        with pytest.raises(backup.BackupError):
            backup.restore(data, backups, name)
    assert snapshot(data) == before


def test_a_backup_from_a_newer_llamatch_is_refused(folders):
    data, backups = folders
    with closing(sqlite3.connect(data / "llamatch.db")) as db, db:
        db.execute("UPDATE alembic_version SET version_num = '9999'")
    archive = backup.create(data, backups)
    with pytest.raises(backup.BackupError, match="plus récent"):
        backup.restore(data, backups, archive.name)


@pytest.mark.parametrize("fails_at", [1, 3, 5, 6])
def test_a_failed_swap_puts_the_data_back(folders, monkeypatch, fails_at):
    """The data folder holds 3 entries to replace: failures while they leave, and while the
    new ones arrive."""
    data, backups = folders
    archive = backup.create(data, backups)
    write_meta(data, "actuel")
    before = snapshot(data)
    real, calls = Path.rename, 0

    def rename(self, target):
        nonlocal calls
        if data in Path(self).parents:
            calls += 1
            if calls == fails_at:
                raise OSError("disque plein")
        return real(self, target)

    monkeypatch.setattr(Path, "rename", rename)
    with pytest.raises(backup.BackupError, match="inchangées"):
        backup.restore(data, backups, archive.name)
    monkeypatch.undo()
    assert snapshot(data) == before
    assert read_meta(data) == "actuel"
    assert not list(data.glob(".llamatch-*"))


def test_command_line(folders, capsys):
    data, backups = folders
    where = ["--data", str(data), "--backups", str(backups)]
    assert backup.main(["create", *where]) == 0
    assert "Sauvegarde créée" in capsys.readouterr().out
    name = next(backups.iterdir()).name
    assert backup.main(["restore", *where, "--file", name]) == 0
    assert "Données restaurées" in capsys.readouterr().out
    assert backup.main(["restore", *where, "--file", "absente"]) == 1
    assert "introuvable" in capsys.readouterr().out
