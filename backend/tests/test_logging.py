import logging

from llamatch.logging_config import setup_logging


def test_log_level_from_environment(monkeypatch):
    monkeypatch.setenv("LLAMATCH_LOG_LEVEL", "debug")
    setup_logging()
    assert logging.getLogger().level == logging.DEBUG


def test_invalid_log_level_falls_back_to_info(monkeypatch):
    monkeypatch.setenv("LLAMATCH_LOG_LEVEL", "nonsense")
    setup_logging()
    assert logging.getLogger().level == logging.INFO
