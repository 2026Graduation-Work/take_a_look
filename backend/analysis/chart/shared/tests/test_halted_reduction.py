import gzip
import hashlib
import json
from dataclasses import replace
from datetime import date
from fractions import Fraction
from pathlib import Path

import pytest
from experiments.dataset.census_actions import _notice_columns, _write_csv
from shared.data.disclosures import DisclosureError, Evidence
from shared.data.events import apply_events
from shared.data.kind_market import KindBody, MarketFiling
from shared.data.market_notices import NoticeError, SecurityKey, match_notice, parse_notice
from shared.data.market_resolutions import Resolution, adjustment_events
from shared.data.resolution_snapshot import NOTICE_COLUMNS, _notice_rows
from shared.tests.test_market_resolutions import bars, resolve

FIXTURES = Path(__file__).parent / "fixtures" / "halted_reduction"
SOURCES = json.loads((FIXTURES / "sources.json").read_text())
INBIOGEN = SecurityKey("101140", "KR7101140002", "2008-04-02", None, "KOSPI", "common")
LISTING, AUCTION, RESUMPTION = "20231018000056", "20231020000410", "20250109000766"


def official_body(accession):
    info = SOURCES[accession]
    evidence = tuple(Evidence(**info["evidence"][part]) for part in ("daily_list", "viewer", "route", "body"))
    raw = gzip.decompress((FIXTURES / f"{accession}.html.gz").read_bytes())
    assert hashlib.sha256(raw).hexdigest() == evidence[-1].sha256
    body = KindBody(raw, info["charset"], evidence[-1], info["document"], tuple(info["family"]), info["final"])
    filing = MarketFiling(accession, date.fromisoformat(info["published"]), info["title"], evidence[0],
                          company="인바이오젠", company_id=info["issuer"], submitter=info["exchange_submitter"])
    return filing, info["form"], body, evidence[1:]


def match(filing, form, body, evidence):
    facts, = parse_notice(filing, form, body)
    return match_notice(filing, form, facts, body, evidence, {INBIOGEN: {"인바이오젠"}})


def official_bars():
    return bars(INBIOGEN, [
        ("2023-10-20", 0, 0, 0, 467, 0, 0, 0, 200_884_334),
        ("2023-10-23", 0, 0, 0, 9340, 0, 0, 0, 10_044_216),
    ])


def altered_body(accession, old, new):
    filing, form, body, evidence = official_body(accession)
    original = body.text()
    assert old in original
    return filing, form, replace(body, body=original.replace(old, new, 1).encode(body.charset)), evidence


def reduction_event(notices, raw=None):
    event, = resolve(INBIOGEN, official_bars() if raw is None else raw, notices, coverage_complete=True).resolutions
    return event


def test_official_reduction_converts_share_units_during_a_continuing_halt():
    notices = [match(*official_body(accession)) for accession in (LISTING, AUCTION)]
    raw = official_bars()
    result = resolve(INBIOGEN, raw, notices, coverage_complete=True)
    event, = result.resolutions
    assert (event.date, event.kind, event.price_factor, event.volume_factor, event.review, event.failed_check) == (
        "2023-10-23", Resolution.UNIT_CHANGE, 20, Fraction(1, 20), False, "",
    )
    assert event.reason == "official_kind_reduction_during_halt"
    adjusted = apply_events(raw, adjustment_events(result.resolutions))
    assert adjusted.Close.tolist() == [9340, 9340]
    assert adjusted[["Open", "High", "Low", "Volume", "Amount"]].eq(0).all().all()


HALT_STATEMENT = "동사 주권은 향후 매매거래정지 해제에 대한 추가 안내시점까지 매매거래정지가 계속됨"


@pytest.mark.parametrize("prefix", [
    "※ 관련공시 : 2023-05-04 공시 원문 인용 ",
    "관련공시 : 2023-05-04 ",
    "※ 종전 공시(2023-05-04)의 문구 ",
])
@pytest.mark.parametrize("accession,statement", [(LISTING, "* 동사의 주권은"), (AUCTION, HALT_STATEMENT)])
def test_quoted_halt_statement_is_not_current_proof(prefix, accession, statement):
    quoted = match(*altered_body(accession, statement, prefix + statement))
    other = match(*official_body(AUCTION if accession == LISTING else LISTING))
    event = reduction_event([quoted, other])
    assert not quoted.facts.continued_halt
    assert (event.kind, event.price_factor, event.volume_factor, event.review) == (
        Resolution.SEGMENT_BREAK, None, None, True,
    )


@pytest.mark.parametrize("accession,old,new", [
    (LISTING, "매매거래정지는 지속되고 있음을 알려드립니다.", "매매거래정지는 해제됨을 알려드립니다."),
    (LISTING, "* 동사의 주권은", "* 관련공시 : 이전공지 * 동사의 주권은"),
    (AUCTION, HALT_STATEMENT, "추후 안내 예정"),
    (AUCTION, HALT_STATEMENT, f"* 관련공시 : 2023-05-04 {HALT_STATEMENT}"),
    (AUCTION, "2023-10-23</span>", "2023-10-24</span>"),
    (AUCTION, "9,340</span>", "9,350</span>"),
    (LISTING, "200,884,334주", "200,884,335주"),
    (LISTING, "10,044,216주", "10,044,217주"),
])
def test_conflicting_or_quoted_notice_leaves_halted_reduction_for_review(accession, old, new):
    notices = [match(*(altered_body(item, old, new) if item == accession else official_body(item)))
               for item in (LISTING, AUCTION)]
    event = reduction_event(notices)
    assert (event.kind, event.price_factor, event.volume_factor, event.review) == (
        Resolution.SEGMENT_BREAK, None, None, True,
    )


def test_other_share_class_cannot_prove_halted_reduction():
    with pytest.raises(NoticeError) as error:
        match(*altered_body(AUCTION, "보통주식</span>", "우선주식</span>"))
    assert error.value.failed_check == "notice_security_unresolved"


@pytest.mark.parametrize("row,changes", [
    (0, {"RawOpen": 467, "RawHigh": 467, "RawLow": 467, "RawVolume": 1, "Amount": 467}),
    (0, {"Amount": 467}),
    (1, {"ListedShares": 10_044_217}),
    (1, {"RawClose": 9350}),
    (1, {"RawChange": 10}),
    (1, {"RawVolume": 1}),
    (1, {"RawOpen": 9340}),
    (1, {"RawOpen": 9340, "RawHigh": 9340, "RawLow": 9340, "RawVolume": 1, "Amount": 9340}),
    (1, {"Amount": 9340}),
])
def test_nonmatching_raw_session_leaves_halted_reduction_for_review(row, changes):
    notices = [match(*official_body(accession)) for accession in (LISTING, AUCTION)]
    raw = official_bars()
    raw.loc[row, list(changes)] = list(changes.values())
    event = reduction_event(notices, raw)
    assert (event.kind, event.price_factor, event.volume_factor, event.review) == (
        Resolution.SEGMENT_BREAK, None, None, True,
    )


def test_reduction_with_an_observed_auction_still_uses_opening_trade():
    listing = match(*altered_body(LISTING, "매매거래정지는 지속되고 있음을 알려드립니다.",
                                  "매매거래정지는 해제됨을 알려드립니다."))
    auction = match(*altered_body(AUCTION, HALT_STATEMENT, "매매거래 재개"))
    raw = official_bars()
    raw.loc[1, ["RawOpen", "RawHigh", "RawLow", "RawVolume", "Amount"]] = [9340, 9340, 9340, 1, 9340]
    event = reduction_event([listing, auction], raw)
    assert (event.kind, event.reason, event.price_factor, event.volume_factor, event.review) == (
        Resolution.UNIT_CHANGE, "official_kind_reduction_auction", 20, Fraction(1, 20), False,
    )


def test_later_resumption_still_requires_review():
    raw = bars(INBIOGEN, [
        ("2025-01-09", 0, 0, 0, 9340, 0, 0, 0, 10_044_216),
        ("2025-01-10", 11700, 12410, 10000, 10250, -1450, 269_553, 2_927_773_110, 10_044_216),
    ])
    event = reduction_event([match(*official_body(RESUMPTION))], raw)
    assert (event.kind, event.review, event.failed_check) == (Resolution.SEGMENT_BREAK, True, "official_terms_unmatched")


def test_notice_csv_roundtrip_preserves_halt_proof_and_reads_legacy_absence(tmp_path):
    path = tmp_path / "notices.csv"
    rows = [_notice_columns(match(*official_body(accession))) for accession in (LISTING, AUCTION, RESUMPTION)]
    _write_csv(path, NOTICE_COLUMNS, rows)
    assert [row["ContinuedHalt"] for row in _notice_rows(path)] == ["True", "True", ""]

    row = rows[-1]
    row.pop("ContinuedHalt")
    _write_csv(path, [field for field in NOTICE_COLUMNS if field != "ContinuedHalt"], [row])
    legacy, = _notice_rows(path)
    assert legacy["ContinuedHalt"] == ""


@pytest.mark.parametrize("invalid", ["False", "1", "true"])
def test_notice_csv_rejects_invalid_halt_evidence(tmp_path, invalid):
    path = tmp_path / "notices.csv"
    row = _notice_columns(match(*official_body(AUCTION)))
    _write_csv(path, NOTICE_COLUMNS, [{**row, "ContinuedHalt": invalid}])
    with pytest.raises(DisclosureError, match="Invalid KIND continued halt evidence"):
        list(_notice_rows(path))
