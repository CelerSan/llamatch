"""Encryption of secrets stored in the database (API keys), with Fernet (cryptography).

The master key lives in <data_dir>/secret.key, created on first start with permissions 600.
Losing that file makes the stored API keys unreadable (they must then be entered again)."""

import logging
import os
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken

logger = logging.getLogger(__name__)

KEY_FILENAME = "secret.key"


class SecretDecryptionError(Exception):
    """The secret cannot be decrypted (secret.key changed or lost)."""


def load_or_create_key(data_dir: Path) -> bytes:
    path = data_dir / KEY_FILENAME
    try:
        # O_EXCL: never overwrite an existing key, even if two processes start together.
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        if path.stat().st_mode & 0o077:
            path.chmod(0o600)
            logger.warning("Permissions of %s were too open: reset to 600", path)
        return path.read_bytes().strip()
    key = Fernet.generate_key()
    with os.fdopen(fd, "wb") as handle:
        handle.write(key)
    logger.info("Created a new master key in %s", path)
    return key


class SecretBox:
    def __init__(self, key: bytes) -> None:
        self._fernet = Fernet(key)

    def encrypt(self, plaintext: str) -> str:
        return self._fernet.encrypt(plaintext.encode()).decode()

    def decrypt(self, token: str) -> str:
        try:
            return self._fernet.decrypt(token.encode()).decode()
        except InvalidToken as exc:
            raise SecretDecryptionError(
                "Impossible de déchiffrer la clé : le fichier secret.key a changé."
            ) from exc
