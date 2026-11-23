"""Simple logging setup; the level comes from the LLAMATCH_LOG_LEVEL environment variable."""

import logging
import os

DEFAULT_LEVEL = "INFO"


def setup_logging(level: str | None = None) -> None:
    """Configure the root logger once, with a readable format."""
    name = (level or os.environ.get("LLAMATCH_LOG_LEVEL") or DEFAULT_LEVEL).upper()
    numeric = logging.getLevelName(name)
    if not isinstance(numeric, int):
        numeric = logging.INFO
    logging.basicConfig(
        level=numeric,
        format="%(asctime)s %(levelname)-8s %(name)s: %(message)s",
        force=True,
    )
