from types import SimpleNamespace

import pytest
from serving.internal import pipeline


@pytest.mark.parametrize("as_of", ["2026-10-11", "2026-10-09"])
def test_automatic_closed_session_never_opens_database(monkeypatch, tmp_path, capsys, as_of):
    monkeypatch.setenv("CHART_SERVING_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(pipeline, "official_day", lambda _: as_of)
    monkeypatch.setattr(pipeline, "active_pack", lambda _: ({"pack_id": "flow", "feature_builder_id": pipeline.BUILDER_ID}, {}, "a" * 64))

    def forbidden_store():
        pytest.fail("Closed automatic session must not query database archives")

    monkeypatch.setattr(pipeline, "SupabaseStore", forbidden_store)
    pipeline.run(SimpleNamespace(as_of=None, publish=False, dry_run=True, code=None))
    assert '"event": "holiday"' in capsys.readouterr().out


def test_explicit_historical_date_keeps_archive_requirement(monkeypatch, tmp_path):
    monkeypatch.setenv("CHART_SERVING_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(pipeline, "official_day", lambda requested=None: requested or "2026-10-12")
    monkeypatch.setattr(pipeline, "active_pack", lambda _: ({"pack_id": "flow", "feature_builder_id": pipeline.BUILDER_ID}, {}, "a" * 64))
    monkeypatch.setattr(pipeline, "SupabaseStore", lambda: object())

    def missing_archive(*_, **kwargs):
        assert kwargs["replay"] is True
        raise ValueError("Historical date lacks an archived universe")

    monkeypatch.setattr(pipeline, "collect", missing_archive)
    with pytest.raises(ValueError, match="archived universe"):
        pipeline.run(SimpleNamespace(as_of="2026-10-11", publish=False, dry_run=True, code=None))


class _Store:
    def __init__(self, published):
        self.published = published

    def last_published_as_of(self):
        return self.published


def _backup_saturday(monkeypatch, tmp_path, published):
    # 12/11(금) 실패 뒤 예비 실행이 토요일 20시에 시작한 상황
    monkeypatch.setenv("CHART_SERVING_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(pipeline, "official_day", lambda requested=None: requested or "2026-12-12")
    monkeypatch.setattr(pipeline, "active_pack", lambda _: ({"pack_id": "flow", "feature_builder_id": pipeline.BUILDER_ID}, {}, "a" * 64))
    monkeypatch.setattr(pipeline, "SupabaseStore", lambda: _Store(published))
    seen = {}

    def collect(as_of, *_, **kwargs):
        seen.update(as_of=as_of, replay=kwargs["replay"])

    monkeypatch.setattr(pipeline, "collect", collect)
    pipeline.run(SimpleNamespace(as_of=None, publish=False, dry_run=True, code=None, backup=True))
    return seen


def test_backup_on_weekend_collects_previous_trading_day_live(monkeypatch, tmp_path):
    assert _backup_saturday(monkeypatch, tmp_path, "2026-12-10") == {"as_of": "2026-12-11", "replay": False}


def test_backup_skips_previous_trading_day_already_published(monkeypatch, tmp_path, capsys):
    assert _backup_saturday(monkeypatch, tmp_path, "2026-12-11") == {}
    assert '"event": "already_published"' in capsys.readouterr().out
