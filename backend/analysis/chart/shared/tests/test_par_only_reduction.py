import gzip
import hashlib
import json
from dataclasses import replace
from datetime import date
from pathlib import Path

import pytest
from shared.data.disclosures import DisclosureError, Evidence
from shared.data.events import apply_events
from shared.data.kind_market import KindBody, MarketFiling
from shared.data.market_notices import NoticeError, SecurityKey, match_notice, parse_notice
from shared.data.market_resolutions import Resolution, adjustment_events
from shared.tests.test_market_resolutions import bars, resolve

FIXTURES = Path(__file__).parent / "fixtures" / "par_only_reduction"
SOURCES = json.loads((FIXTURES / "sources.json").read_text())
HANSOL = SecurityKey("004710", "KR7004710000", "1988-07-06", None, "KOSPI", "common")
LISTING = "20250923000066"
AUCTION = "20250925000360"


def official_body(accession):
    info = SOURCES[accession]
    raw = gzip.decompress((FIXTURES / f"{accession}.html.gz").read_bytes())
    assert hashlib.sha256(raw).hexdigest() == info["sha256"]
    evidence = Evidence(info["sha256"], info["receipt"])
    document = info["document"]
    body = KindBody(raw, info["charset"], evidence, document, (document,), info["final"])
    filing = MarketFiling(accession, date.fromisoformat(info["published"]), info["title"],
                          Evidence("a" * 64, "b" * 64), company_id=info["issuer"])
    return filing, info["form"], body


def match(filing, form, body):
    facts, = parse_notice(filing, form, body)
    return match_notice(filing, form, facts, body, (body.evidence,), {HANSOL: {"한솔테크닉스"}})


def official_bars():
    return bars(HANSOL, [
        ("2025-09-25", 0, 0, 0, 5490, 0, 0, 0, 32_109_878),
        ("2025-09-26", 5730, 7130, 5660, 6570, 840, 6_545_074, 43_108_528_765, 32_109_878),
    ])


def altered_body(accession, old, new):
    filing, form, body = official_body(accession)
    original = body.text()
    assert old in original
    return filing, form, replace(body, body=original.replace(old, new, 1).encode(body.charset))


def test_official_par_only_reduction_preserves_observed_price_and_volume():
    notices = [match(*official_body(accession)) for accession in (LISTING, AUCTION)]
    raw = official_bars()
    result = resolve(HANSOL, raw, notices, coverage_complete=True)
    event, = result.resolutions
    assert (event.date, event.kind, event.price_factor, event.volume_factor, event.review) == (
        "2025-09-26", Resolution.REFERENCE_RESET, 1, 1, False,
    )
    adjusted = apply_events(raw, adjustment_events(result.resolutions))
    assert adjusted.Close.tolist() == [5490, 6570]
    assert adjusted.Volume.tolist() == [0, 6_545_074]


@pytest.mark.parametrize("old,new", [
    ("(변경사항 없음)", "(변경사항 있음)"),
    ("32,109,878주", "32,109,879주"),
    ("160,549,390,000원", "160,549,390,001원"),
    ("32,109,878,000원", "32,109,878,001원"),
    ("한솔테크닉스보통주", "다른회사보통주"),
    ("보통주 32,109,878주", "우선주 32,109,878주"),
    ("단축코드:A004710", "단축코드:A004711"),
    ("KR7004710000", "KR7003620002"),
])
def test_conflicting_listing_cannot_prove_par_only_reduction(old, new):
    with pytest.raises(DisclosureError):
        match(*altered_body(LISTING, old, new))


@pytest.mark.parametrize("old,new", [
    ("한솔테크닉스</span>", "다른회사</span>"),
    ("보통주식</span>", "우선주식</span>"),
])
def test_auction_must_identify_the_same_security(old, new):
    with pytest.raises(NoticeError) as error:
        match(*altered_body(AUCTION, old, new))
    assert error.value.failed_check == "notice_security_unresolved"


@pytest.mark.parametrize("old,new", [
    ("2025-09-26</span>", "2025-09-29</span>"),
    ("5,490</span>", "5,491</span>"),
    ("8,240</span>", "5,700</span>"),
])
def test_auction_mismatch_leaves_par_only_reduction_for_review(old, new):
    notices = [match(*official_body(LISTING)), match(*altered_body(AUCTION, old, new))]
    event, = resolve(HANSOL, official_bars(), notices, coverage_complete=True).resolutions
    assert (event.kind, event.price_factor, event.volume_factor, event.review) == (
        Resolution.SEGMENT_BREAK, None, None, True,
    )


@pytest.mark.parametrize("rows,column,value", [
    ([0], "ListedShares", 32_109_877),
    ([1], "ListedShares", 32_109_877),
    ([0, 1], "ListedShares", 32_109_877),
    ([1], "RawOpen", 5700),
    ([1], "RawChange", 850),
    ([1], "RawVolume", 0),
])
def test_krx_mismatch_leaves_par_only_reduction_for_review(rows, column, value):
    notices = [match(*official_body(accession)) for accession in (LISTING, AUCTION)]
    raw = official_bars()
    raw.loc[rows, column] = value
    event, = resolve(HANSOL, raw, notices, coverage_complete=True).resolutions
    assert (event.kind, event.price_factor, event.volume_factor, event.review) == (
        Resolution.SEGMENT_BREAK, None, None, True,
    )


@pytest.mark.parametrize("accession", ["20250507000545", "20250612000304"])
def test_other_99403_forms_with_continued_suspension_still_require_review(accession):
    with pytest.raises(NoticeError) as error:
        parse_notice(*official_body(accession))
    assert error.value.failed_check == "unsupported_form:99403"


def test_99403_capital_reduction_without_unpaid_par_terms_still_requires_review():
    with pytest.raises(NoticeError) as error:
        parse_notice(*altered_body(AUCTION, "액면가 감액 무상감자", "액면가 감액 유상감자"))
    assert error.value.failed_check == "unsupported_form:99403"
