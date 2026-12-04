from datetime import datetime

from experiments.dataset import next_chunk
from experiments.dataset.next_chunk import KST, must_wait


def at(*args):
    return datetime(*args, tzinfo=KST)


def test_serving_windows_block_start():
    # 2026-12-04 is a Friday.
    assert must_wait(at(2026, 12, 4, 15, 0)) is None
    assert must_wait(at(2026, 12, 4, 18, 25)) == at(2026, 12, 4, 19, 30)  # within the 10-minute margin
    assert must_wait(at(2026, 12, 4, 19, 0)) == at(2026, 12, 4, 19, 30)
    assert must_wait(at(2026, 12, 4, 19, 30)) is None
    assert must_wait(at(2026, 12, 5, 6, 10)) == at(2026, 12, 5, 6, 40)  # Saturday morning run of Friday's close
    assert must_wait(at(2026, 12, 5, 18, 45)) is None  # no Saturday evening run
    assert must_wait(at(2026, 12, 7, 6, 10)) is None  # no Monday morning run
    assert must_wait(at(2026, 12, 7, 18, 20)) == at(2026, 12, 7, 19, 30)


def test_earliest_unfinished_year(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(next_chunk, "chart_path", lambda value: tmp_path / value)
    monkeypatch.setattr(next_chunk, "chunk_done", lambda year, last=None: year < 2018 and last is None)
    assert next_chunk.main(["--status"]) == 0
    assert "남은 해: [2018, 2019" in capsys.readouterr().out
    assert (tmp_path / next_chunk.CHUNKS / "configs" / "kospi_2018.yaml").is_file() is False
    config = next_chunk.chunk_config(2018)
    assert '"start_date": "2018-01-01"' in config.read_text()
    assert next_chunk.main(["--final"]) == 2  # 남은 해가 있으면 합치지 않는다
    merged = next_chunk.chunk_config(2016, 2025).read_text()
    assert '"start_date": "2016-01-01"' in merged and '"end_date": "2025-12-31"' in merged
    assert "qlib_kospi_2016_2025" in merged


def test_serving_check_survives_hung_gh(monkeypatch):
    def hang(*args, **kwargs):
        raise next_chunk.subprocess.TimeoutExpired("gh", 60)
    monkeypatch.setattr(next_chunk.shutil, "which", lambda name: "/usr/bin/gh")
    monkeypatch.setattr(next_chunk.subprocess, "run", hang)
    assert next_chunk.serving_active() is None
