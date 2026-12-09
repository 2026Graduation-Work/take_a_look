from dataclasses import replace

import pytest
from shared.data.disclosures import Evidence
from shared.data.market_notices import (
    NoticeError,
    SecurityKey,
    match_notice,
    normal_company,
    parse_notice,
)
from shared.tests.test_market_resolutions import SOURCES, official_body


def archived_notice(accession):
    entry = SOURCES[accession]
    filing, form, body = official_body(accession)
    filing = replace(filing, company_id=entry["company_id"], evidence=Evidence(**entry["publication_evidence"]))
    body = replace(body, evidence=Evidence(entry["sha256"], entry["archive_receipt"]))
    return filing, form, body


def krx_universe(accession):
    return {
        SecurityKey(
            row["code"], row["isin"], row["listing_date"], None, row["market"],
            "common" if row["master_share_type"] == "보통주" else "preferred",
        ): {normal_company(row[field]) for field in ("short_name", "master_name", "master_short_name")}
        for row in SOURCES[accession]["krx_observations"]
    }


@pytest.mark.parametrize("accession,section,code,isin", [
    ("20190916000210", 1, "002900", "KR7002900009"),
    ("20231226000787", 1, "001530", "KR7001530005"),
    ("20211020000365", 1, "28513K", "KR728513K010"),
    ("20211007000382", 1, "285130", "KR7285130001"),
    ("20211007000382", 2, "28513K", "KR728513K010"),
    ("20191107000273", 1, "002795", "KR7002791002"),
    ("20191107000267", 1, "002790", "KR7002790004"),
])
def test_archived_issuer_alias_binds_exact_security(accession, section, code, isin):
    filing, form, body = archived_notice(accession)
    facts, = [row for row in parse_notice(filing, form, body) if row.section == section]
    assert facts.code is None and facts.isin is None
    security = match_notice(filing, form, facts, body, (body.evidence,), krx_universe(accession)).security
    assert (security.code, security.isin) == (code, isin)


@pytest.mark.parametrize("accession,code,isin,company,short_name,day", [
    ("20160427000053", "002900", "KR7002900009", "동양물산기업", "동양물산", "2016-05-02"),
    ("20220413000085", "001530", "KR7001530005", "디아이동일", "DI동일", "2022-04-18"),
    ("20180102000335", "285130", "KR7285130001", "에스케이케미칼", "SK케미칼", "2018-01-05"),
])
def test_coded_kind_listing_agrees_with_contemporaneous_krx_identity(accession, code, isin, company, short_name, day):
    filing, form, body = archived_notice(accession)
    facts, = parse_notice(filing, form, body)
    assert (facts.code, facts.isin, normal_company(facts.company), facts.effective) == (code, isin, company, day)
    source, = SOURCES[accession]["krx_observations"]
    assert (source["code"], source["isin"], source["short_name"], source["date"]) == (code, isin, short_name, day)
    key, = krx_universe(accession)
    assert match_notice(filing, form, facts, body, (body.evidence,), krx_universe(accession)).security == key


def test_amore_preferred_alias_agrees_with_kind_publication_krx_day_and_listing():
    preferred = "20191107000273"
    common = "20191107000267"
    filing, form, body = archived_notice(preferred)
    facts, = parse_notice(filing, form, body)
    common_filing, common_form, common_body = archived_notice(common)
    common_facts, = parse_notice(common_filing, common_form, common_body)
    assert (filing.company_id, common_filing.company_id) == ("00279", "00279")
    assert filing.title.endswith("(아모레G우)")
    assert facts.company == common_facts.company == "아모레퍼시픽그룹"
    preferred_row, third_row = SOURCES[preferred]["krx_observations"]
    common_row, = SOURCES[common]["krx_observations"]
    assert (preferred_row["code"], preferred_row["short_name"], preferred_row["isin"], preferred_row["date"]) == (
        "002795", "아모레G우", "KR7002791002", facts.effective,
    )
    assert (common_row["code"], common_row["short_name"], common_row["date"]) == (
        "002790", "아모레G", facts.effective,
    )
    assert (third_row["code"], third_row["isin"], third_row["listing_date"]) == (
        "00279K", "KR700279K010", "2019-12-26",
    )
    universe = krx_universe(preferred)
    assert [key.code for key in universe if key.active(facts.effective)] == ["002795"]
    assert {key.code for key in universe if key.active(third_row["listing_date"])} == {"002795", "00279K"}


@pytest.mark.parametrize("fact_override,issuer", [
    ({"share_label": "2우선주"}, "00279"),
    ({"effective": "1989-06-29"}, "00279"),
    ({"effective": "2019-12-26"}, "00279"),
    ({"company": "아모레퍼시픽그룹코리아"}, "00279"),
    ({}, "00290"),
])
def test_amore_alias_keeps_issuer_listing_and_preferred_series_guards(fact_override, issuer):
    accession = "20191107000273"
    filing, form, body = archived_notice(accession)
    facts, = parse_notice(filing, form, body)
    universe = krx_universe(accession)
    with pytest.raises(NoticeError) as failure:
        match_notice(replace(filing, company_id=issuer), form, replace(facts, **fact_override), body,
                     (body.evidence,), universe)
    assert failure.value.failed_check == "notice_security_unresolved"
