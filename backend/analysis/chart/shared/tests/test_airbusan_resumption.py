import gzip
import hashlib
import json
from dataclasses import replace
from datetime import date
from pathlib import Path

import pytest
from shared.data.disclosures import Evidence
from shared.data.events import apply_events
from shared.data.kind_market import KindBody, MarketFiling
from shared.data.market_notices import SecurityKey, match_notice, parse_notice
from shared.data.market_resolutions import Resolution, adjustment_events
from shared.tests.test_market_resolutions import bars, resolve

FIXTURES = Path(__file__).parent / "fixtures" / "airbusan_resumption"
AIRBUSAN = SecurityKey("298690", "KR7298690009", "2018-12-27", None, "KOSPI", "common")
FALLBACK = "장기간 매매거래정지 후 재개"
RIGHTS_NOTE_20250325001486 = (
    "상기 평가가격은 유상증자 권리락(신주배정기준일 2022.7.12)이 반영된 가격임 "
    "* 관련공시 : 2022.06.27 [정정]유상증자결정 2022.08.12 유상증자 또는 주식관련사채 등의 발행결과(자율공시)"
)


@pytest.fixture
def resumption(request):
    info = json.loads((FIXTURES / "sources.json").read_text())
    refs = tuple(Evidence(**info["evidence"][part]) for part in ("daily", "viewer", "route", "body"))
    data = gzip.decompress((FIXTURES / f"{info['accession']}.html.gz").read_bytes())
    assert hashlib.sha256(data).hexdigest() == refs[-1].sha256
    if hasattr(request, "param"):
        reason, note = request.param
        assert data.count(b">-</span>") == 1
        html = data.decode(info["charset"]).replace(">-</span>", f">{note}</span>", 1)
        if reason is not None:
            row = html.rindex("<tr>", 0, html.index("5. 거래재개일"))
            tail = html[row:].replace("5. 거래재개일", "6. 거래재개일")
            tail = tail.replace("6. 근거규정", "7. 근거규정").replace("7. 기타", "8. 기타")
            html = html[:row] + f"<tr><td>5. 사유</td><td colspan=\"5\">{reason}</td></tr>" + tail
        data = html.encode(info["charset"])
    body = KindBody(data, info["charset"], refs[-1], info["document_no"], tuple(info["family"]), info["final"])
    filing = MarketFiling(info["accession"], date.fromisoformat(info["published"]), info["title"], refs[0],
                          company="에어부산", company_id=info["company_id"], submitter=info["submitter"])
    fact, = parse_notice(filing, info["form"], body)
    notice = match_notice(filing, info["form"], fact, body, refs[1:], {AIRBUSAN: {"에어부산"}})
    raw = bars(AIRBUSAN, [
        ("2021-07-15", 0, 0, 0, 3575, 0, 0, 0, 82_070_000),
        ("2021-07-16", 3910, 4180, 3585, 3625, -285, 9_195_234, 35_471_208_455, 82_070_000),
    ])
    return notice, raw


def test_99409_without_reason_resumes_the_same_share_unit(resumption):
    notice, raw = resumption
    ledger = resolve(AIRBUSAN, raw, [notice], coverage_complete=True)
    event, = ledger.resolutions
    assert (event.date, event.kind, event.reason, event.price_factor, event.volume_factor, event.review) == (
        "2021-07-16", Resolution.REFERENCE_RESET, "official_resumption_auction", 1, 1, False,
    )
    adjusted = apply_events(raw, adjustment_events(ledger.resolutions))
    assert adjusted.Close.tolist() == [3575, 3625]
    assert adjusted.Volume.tolist() == [0, 9_195_234]


@pytest.mark.parametrize("form,reason", [
    ("99328", "장기간 매매거래정지 후 재개"),
    ("99409", "재개 관련 종전 회사 조치 검토"),
    ("99409", "장기간매매거래정지 및 유상증자 권리락"),
    ("99409", "장기간 매매거래정지 후 재개 추가 안내"),
])
def test_resumption_fallback_requires_the_exact_form_and_reason(resumption, form, reason):
    notice, raw = resumption
    ambiguous = replace(notice, form=form, facts=replace(notice.facts, reason=reason))
    event, = resolve(AIRBUSAN, raw, [ambiguous], coverage_complete=True).resolutions
    assert (event.kind, event.review, event.failed_check, event.price_factor, event.volume_factor) == (
        Resolution.SEGMENT_BREAK, True, "official_terms_unmatched", None, None,
    )


def test_resumption_fallback_keeps_the_share_count_check(resumption):
    notice, raw = resumption
    raw.loc[1, "ListedShares"] += 1
    event, = resolve(AIRBUSAN, raw, [notice], coverage_complete=True).resolutions
    assert (event.kind, event.review, event.failed_check, event.price_factor, event.volume_factor) == (
        Resolution.SEGMENT_BREAK, True, "official_terms_unmatched", None, None,
    )


@pytest.mark.parametrize("resumption", [(None, "기타 조건은 매매거래재개 안내 참조"), (None, "")],
                         indirect=True, ids=["resumption-mention", "blank-note"])
def test_reasonless_99409_needs_a_dash_as_other_terms(resumption):
    notice, raw = resumption
    assert notice.facts.reason == "재개 관련 기타 조건 검토"
    event, = resolve(AIRBUSAN, raw, [notice], coverage_complete=True).resolutions
    assert (event.kind, event.review, event.failed_check, event.price_factor, event.volume_factor) == (
        Resolution.SEGMENT_BREAK, True, "official_terms_unmatched", None, None,
    )


@pytest.mark.parametrize("resumption,accepted", [
    ((None, "-"), True),
    ((FALLBACK, "-"), True),
    ((None, RIGHTS_NOTE_20250325001486), False),
    ((FALLBACK, RIGHTS_NOTE_20250325001486), False),
], indirect=["resumption"], ids=["omitted-dash", "explicit-dash", "omitted-rights", "explicit-rights"])
def test_99409_fallback_requires_dash_for_omitted_and_explicit_reason(resumption, accepted):
    notice, raw = resumption
    event, = resolve(AIRBUSAN, raw, [notice], coverage_complete=True).resolutions
    if accepted:
        assert (notice.facts.reason, event.kind, event.review, event.price_factor, event.volume_factor) == (
            FALLBACK, Resolution.REFERENCE_RESET, False, 1, 1,
        )
    else:
        assert (notice.facts.reason, event.kind, event.review, event.price_factor, event.volume_factor) == (
            "재개 관련 기타 조건 검토", Resolution.SEGMENT_BREAK, True, None, None,
        )


def test_resumption_fallback_does_not_supersede_a_same_day_division(resumption):
    notice, raw = resumption
    division = replace(notice, form="68151", facts=replace(notice.facts, kind="listing", reason="회사분할(존속)"))
    event, = resolve(AIRBUSAN, raw, [notice, division], coverage_complete=True).resolutions
    assert (event.kind, event.reason, event.price_factor, event.volume_factor) == (
        Resolution.SEGMENT_BREAK, "official_division", None, None,
    )
