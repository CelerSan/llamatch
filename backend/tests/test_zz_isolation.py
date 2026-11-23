"""Runs last (alphabetical order): checks that tests never write to a real data folder."""

from llamatch.config import get_settings
from tests.conftest import FORBIDDEN_DATA_DIR


def test_each_test_uses_a_temporary_data_dir(data_dir, tmp_path):
    settings_dir = get_settings().data_dir
    assert settings_dir == data_dir
    assert settings_dir.is_relative_to(tmp_path)


def test_tests_never_use_the_default_data_dir():
    assert not FORBIDDEN_DATA_DIR.exists()
