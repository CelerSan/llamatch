from pathlib import Path

from llamatch.config import Settings


def test_defaults(monkeypatch):
    for name in ("LLAMATCH_DATA_DIR", "LLAMATCH_LOG_LEVEL", "LLAMATCH_PORT"):
        monkeypatch.delenv(name, raising=False)
    settings = Settings(_env_file=None)
    assert settings.data_dir == Path("/data")
    assert settings.log_level == "INFO"
    assert settings.port == 8100
    assert settings.database_url == "sqlite:////data/llamatch.db"


def test_values_from_environment(monkeypatch, tmp_path):
    monkeypatch.setenv("LLAMATCH_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("LLAMATCH_PORT", "8200")
    settings = Settings(_env_file=None)
    assert settings.data_dir == tmp_path
    assert settings.port == 8200
    assert settings.database_path == tmp_path / "llamatch.db"
