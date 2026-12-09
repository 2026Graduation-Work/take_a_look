from dataclasses import replace
from fractions import Fraction

import pandas as pd
import pytest
from shared.data.calendar import scheduled_sessions
from shared.data.market_notices import SecurityKey
from shared.data.market_resolutions import Resolution
from shared.tests.test_market_resolutions import actual_notices, bars, resolve

CHONG_KUN_DANG = SecurityKey("185750", "KR7185750007", "2013-12-06", None, "KOSPI", "common")
HANMI = SecurityKey("128940", "KR7128940004", "2010-07-30", None, "KOSPI", "common")
HANMI_SCIENCE = SecurityKey("008930", "KR7008930000", "1988-06-20", None, "KOSPI", "common")

CASES = [
    (CHONG_KUN_DANG, ("20191226000491", "20191212000357", "20200120000095"), "2020-01-01", Fraction(21, 20), [
        ("2019-12-26", 98100, 98100, 96900, 97700, 100, 23278, 2265673700, 10370290),
        ("2019-12-27", 93200, 95100, 93200, 94000, 900, 29459, 2775676200, 10370290),
        ("2020-01-22", 96000, 97000, 95000, 96900, 1700, 23312, 2253758200, 10370290),
        ("2020-01-23", 96700, 96700, 95000, 96300, -600, 20385, 1955235800, 10885685),
    ]),
    (HANMI, ("20191226000497", "20191212000533", "20200120000099"), "2020-01-01", Fraction(51, 50), [
        ("2019-12-26", 303000, 307000, 302500, 306500, 2500, 27890, 8489539000, 11612184),
        ("2019-12-27", 274000, 292000, 274000, 288000, -13000, 166626, 47394164500, 11612184),
        ("2020-01-22", 298000, 303000, 296500, 299500, 4500, 44023, 13210952000, 11612184),
        ("2020-01-23", 298500, 298500, 293000, 294500, -5000, 46125, 13606754500, 11843029),
    ]),
    (HANMI_SCIENCE, ("20201228000491", "20201215000501", "20210119000106"), "2021-01-01", Fraction(51, 50), [
        ("2020-12-28", 68500, 70500, 67400, 68000, -1200, 311588, 21396453300, 66011149),
        ("2020-12-29", 66900, 77500, 66400, 74100, 7400, 1252112, 92106652100, 66011149),
        ("2021-01-21", 80200, 82200, 79000, 79800, 100, 322553, 25966233700, 66011149),
        ("2021-01-22", 80000, 80700, 78500, 78600, -1200, 204431, 16209478300, 67304611),
    ]),
    (CHONG_KUN_DANG, ("20221227000755", "20221208000240", "20230118000074"), "2023-01-01", Fraction(21, 20), [
        ("2022-12-27", 88700, 90800, 88700, 90700, 2000, 22342, 2014592200, 11988038),
        ("2022-12-28", 86200, 86600, 84700, 84700, -1900, 19854, 1691827800, 11988038),
        ("2023-01-20", 82600, 83200, 81800, 81900, -1100, 14772, 1212980800, 11988038),
        ("2023-01-25", 81700, 83300, 81700, 82800, 900, 15799, 1303876300, 12568464),
    ]),
]


def ex_date_event(security, raw, notices):
    ex_date = raw.Date.iloc[1].date().isoformat()
    event, = [event for event in resolve(security, raw, notices, coverage_complete=True).resolutions
              if event.date == ex_date]
    return event


@pytest.mark.parametrize("security,accessions,record_date,volume,rows", CASES, ids=[
    "185750-2019", "128940-2019", "008930-2020", "185750-2022",
])
def test_official_bonus_keeps_a_holiday_record_date(security, accessions, record_date, volume, rows):
    quote, terms, listing = actual_notices(security, *accessions)
    raw = bars(security, rows)
    sessions = scheduled_sessions(raw.Date.iloc[1], pd.Timestamp(record_date))
    assert quote.facts.reason == "권배락(무상증자)"
    assert terms.facts.effective == record_date
    assert len(sessions) == 2 and pd.Timestamp(record_date) not in sessions
    assert listing.facts.added_shares == terms.facts.added_shares == rows[-1][-1] - rows[-2][-1]
    event = ex_date_event(security, raw, [quote, terms, listing])
    assert (event.kind, event.price_factor, event.volume_factor, event.review, event.failed_check) == (
        Resolution.BONUS, 1 / volume, volume, False, "",
    )


@pytest.mark.parametrize("record_date,count", [("2019-12-28", 1), ("2020-01-02", 3)])
def test_official_bonus_still_requires_two_sessions(record_date, count):
    security, accessions, _, _, rows = CASES[0]
    quote, terms, listing = actual_notices(security, *accessions)
    raw = bars(security, rows)
    assert len(scheduled_sessions(raw.Date.iloc[1], pd.Timestamp(record_date))) == count
    terms = replace(terms, facts=replace(terms.facts, effective=record_date))
    event = ex_date_event(security, raw, [quote, terms, listing])
    assert (event.kind, event.review, event.failed_check) == (
        Resolution.SEGMENT_BREAK, True, "bonus_record_date_mismatch",
    )


@pytest.mark.parametrize("conflict,check", [
    ("prior_shares", "bonus_prior_shares_mismatch"),
    ("reference_price", "bonus_reference_price_mismatch"),
    ("listing_notice", "bonus_listing_notice_mismatch"),
    ("listed_shares", "bonus_listing_shares_mismatch"),
])
def test_official_bonus_holiday_records_still_enforce_krx_and_notice_agreement(conflict, check):
    security, accessions, _, _, rows = CASES[0]
    quote, terms, listing = actual_notices(security, *accessions)
    raw = bars(security, rows)
    if conflict == "prior_shares":
        terms = replace(terms, facts=replace(terms.facts, shares_before=terms.facts.shares_before - 1))
    elif conflict == "reference_price":
        raw.loc[0, "RawClose"] = 110000
    elif conflict == "listing_notice":
        listing = replace(listing, facts=replace(listing.facts, added_shares=listing.facts.added_shares + 1))
    else:
        raw.loc[3, "ListedShares"] += 1
    event = ex_date_event(security, raw, [quote, terms, listing])
    assert (event.kind, event.review, event.failed_check, event.price_factor, event.volume_factor) == (
        Resolution.SEGMENT_BREAK, True, check, None, None,
    )
