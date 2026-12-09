from dataclasses import replace
from datetime import date
from unittest.mock import Mock

import pytest
from experiments.dataset.census_actions import _collect_notices
from shared.data.kind_market import KindBody, KindUnavailable, MarketFiling
from shared.data.market_resolutions import Candidate
from shared.tests.test_notice_security import SAMSUNG, SOURCE, _price_notice


def table(*rows):
    html = ("<tr>" + "".join(f"<td>{value}</td>" for value in row) + "</tr>" for row in rows)
    return "<table>" + "".join(html) + "</table>"


def bonus_terms(issuer):
    return table(("회사명:", issuer)) + table(
        ("1. 신주의 종류와 수", "보통주식", "100"), ("기타주식", "-"),
        ("3. 증자전 발행주식총수", "보통주식", "1000"), ("기타주식", "-"),
        ("4. 신주배정기준일", "2021-07-09"),
        ("5. 1주당 신주배정주식수", "보통주식", "0.1"), ("기타주식", "-"),
        ("8. 신주의 상장예정일", "2021-07-30"), ("10. 기타 투자판단에 참고할 사항", "이사회 결정"),
    )


@pytest.mark.parametrize("control", [None, "missing_own", "same_issuer", "same_family", "changed_note",
                                     "changed_layout", "second_table", "double_banner", "changed_paragraph",
                                     "partial_table", "wrong_report_issuer", "unproved_legal_alias", "proved_legal_alias"])
def test_only_independent_issuer_proof_keeps_subsidiary_terms_off_the_parent_candidate(control):
    day = date(2021, 7, 7)
    parent = MarketFiling("20210707001001", day, "무상증자결정", SOURCE, company="삼성중공업",
                          company_id="01014", submitter="삼성중공업")
    report = replace(parent, accession="20210707001002", title="무상증자결정(자회사의 주요경영사항)")
    own = replace(parent, accession="20210707001003", company="별도발행사",
                  company_id=parent.company_id if control == "same_issuer" else "99999")
    banner = table(("자회사인", "별도발행사 (주)", "의 주요경영사항신고"))
    legal_name = "별도발행사 법인" if control in {"unproved_legal_alias", "proved_legal_alias"} else own.company
    allocation = bonus_terms(legal_name) + "<p>단수주는 발생하지 않음</p>"
    report_html = banner + allocation
    if control == "second_table":
        report_html += bonus_terms(parent.company)
    if control == "double_banner":
        report_html += banner
    if control == "partial_table":
        report_html += table(("3. 증자전 발행주식총수", "보통주식", "5000"))
    if control == "changed_paragraph":
        report_html = report_html.replace("단수주는 발생하지 않음", "단수주는 발생함")
    if control == "wrong_report_issuer":
        report_html = report_html.replace(bonus_terms(legal_name), bonus_terms(parent.company))
    if control == "changed_note":
        allocation = allocation.replace("이사회 결정", "주주총회 결정")
    if control == "changed_layout":
        allocation = allocation.replace("<td>기타주식", '<td colspan="2">기타주식', 1)
    quote, price = _price_notice("2021-07-08", [("보통주", "9200")])
    quote = replace(quote, accession="20210707001004", published=day, company_id="01014",
                    title="권리락(무상증자)", submitter="유가증권시장본부")
    price = price.text().replace("권리락(유상증자)", "권리락(무상증자)")
    documents = {parent: ("11307", bonus_terms(parent.company)), report: ("11307", report_html),
                 own: ("11307", allocation), quote: ("99301", price)}
    name_witness = replace(own, accession="20210707001005")
    if control == "proved_legal_alias":
        documents[name_witness] = "11307", bonus_terms(legal_name).replace("2021-07-09", "2021-07-10")

    def document(filing, **kwargs):
        if filing == own and control == "missing_own":
            raise KindUnavailable("Own issuer document is absent from cache")
        form, html = documents[filing]
        number = report.accession if filing == own and control == "same_family" else filing.accession
        return form, KindBody(html.encode(), "utf-8", SOURCE, number, (number,), True), (SOURCE, SOURCE, SOURCE)

    client = Mock(document=Mock(side_effect=document),
                  dated_filing=Mock(side_effect=lambda _span, accession: next(
                      filing for filing in documents if filing.accession == accession)))
    candidate = Candidate(SAMSUNG, "2021-07-08", str(day), 10100, 9200, 1000, 1000, False)
    scopes = []
    parsed, blocked, failures, *_ = _collect_notices(
        client, documents, {SAMSUNG: {"삼성중공업"}}, {SAMSUNG: [candidate]},
        anchors={}, spac_keys=set(), bounded=True, daily={day: object()}, subsidiary_scopes=scopes)
    assert not blocked[SAMSUNG]
    assert {notice.accession for notice in parsed[SAMSUNG]} == {parent.accession, quote.accession}
    if control not in {None, "proved_legal_alias"}:
        assert not scopes
        assert any(field.accession == report.accession for notice in failures[SAMSUNG][candidate.date]
                   for field in notice.evidence)
    else:
        assert not failures[SAMSUNG]
        proof, = scopes
        assert [item["AcptNo"] for item in proof["Reporting"]] == [report.accession]
        assert [item["AcptNo"] for item in proof["Own"]] == [own.accession]
        if control == "proved_legal_alias":
            assert proof["IssuerName"]["AcptNo"] == name_witness.accession
        assert proof["Candidates"] == [{"Code": SAMSUNG.code, "ISIN": SAMSUNG.isin, "ListingDate": SAMSUNG.listing,
                                        "DelistingDate": None, "Market": "KOSPI", "ShareClass": "common",
                                        "Date": candidate.date}]
