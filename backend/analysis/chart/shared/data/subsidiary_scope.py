"""Verify that a KIND terms report describes another legal issuer."""

import re
from datetime import date

from bs4 import BeautifulSoup

from .disclosures import require
from .kind_market import kind_withdrawal
from .market_notices import deal_table, kind_topic, normal_company, parse_notice
from .market_resolutions import BONUS, DIVIDEND

FORMS = {
    "11307": ("무상증자결정", "4.신주배정기준일"),
    "61474": ("주식배당결정", "4.배당기준일"),
}
SUBSIDIARY_TITLE = "(자회사의주요경영사항)"


def compact(text):
    return re.sub(r"\s+", "", text)


def terms_candidates(filing, keys, candidates, notices):
    reasons = DIVIDEND if "주식배당" in compact(filing.title) else BONUS
    return [(key, candidate) for key in keys for candidate in candidates[key]
            if abs((date.fromisoformat(candidate.date) - filing.published).days) <= 120
            and any(notice.final and notice.facts.kind == "ex_price" and notice.facts.effective == candidate.date
                    and compact(notice.facts.reason) in reasons for notice in notices[key])]


def has_terms_title(filing, form, *, reporter):
    title = re.sub(r"^(?:\[(?:정정|기재정정)\])+", "", compact(filing.title))
    return (form in FORMS and kind_topic(filing) == "terms"
            and not (filing.withdrawn or kind_withdrawal(filing.title))
            and title == FORMS[form][0] + (SUBSIDIARY_TITLE if reporter else ""))


def declares_subsidiary(filing, form, body):
    return form in FORMS and (SUBSIDIARY_TITLE[1:-1] in compact(filing.title)
                             or any(row and compact(row[0]).startswith("자회사인") for row in deal_table(body.text())))


def terms_table(filing, form, body, *, reporter):
    require(has_terms_title(filing, form, reporter=reporter), "KIND subsidiary proof title or form differs")
    require(re.fullmatch(r"[0-9A-Z]{5}", filing.company_id), "KIND subsidiary proof lacks legal issuer ID")
    soup = BeautifulSoup(body.text(), "html.parser")
    tables = []
    elements = soup.find_all("table")
    for table in elements:
        cells = [row.find_all(["td", "th"], recursive=False) for row in table.find_all("tr")
                 if row.find_parent("table") is table]
        values = [tuple(" ".join("".join(cell.stripped_strings).split()) for cell in row) for row in cells]
        layout = [tuple((cell.name, cell.get("rowspan", "1"), cell.get("colspan", "1")) for cell in row) for row in cells]
        tables.append((values, layout))
    rows = [row for values, _ in tables for row in values if row]
    banners = [row for row in rows if compact(row[0]).startswith("자회사인")]
    if reporter:
        require(len(banners) == 1 and len(banners[0]) == 3 and compact(banners[0][0]) == "자회사인"
                and compact(banners[0][2]) == "의주요경영사항신고", "KIND subsidiary declaration is ambiguous")
        subject = normal_company(banners[0][1])
        require(subject and subject != normal_company(filing.company), "KIND subsidiary declaration names its reporter")
        banner_index, = [index for index, (values, _) in enumerate(tables) if banners[0] in values]
        require(tables[banner_index][0] == banners, "KIND subsidiary declaration shares a table with other content")
        tables.pop(banner_index)
        elements[banner_index].decompose()
    else:
        require(not banners, "KIND own terms contain a subsidiary declaration")
        subject = normal_company(filing.company)
    markers = {marker for _, marker in FORMS.values()}
    marked = [(index, compact(row[0])) for index, (values, _) in enumerate(tables)
              for row in values if row and compact(row[0]) in markers]
    require(len(marked) == 1 and marked[0][1] == FORMS[form][1], "KIND subsidiary proof lacks a single operative terms table")
    names = [row for row in rows if compact(row[0]).startswith("회사명")]
    require((form == "11307" and len(names) == 1 and len(names[0]) == 2
             and compact(names[0][0]) == "회사명:" and normal_company(names[0][1])
             and (not reporter or normal_company(names[0][1]) != normal_company(filing.company)))
            or (form == "61474" and not names), "KIND subsidiary proof has an ambiguous operative issuer")
    issuer = normal_company(names[0][1]) if names else subject
    for element in soup(["head", "script", "style", "template"]):
        element.decompose()
    visible = " ".join(" ".join((soup.body or soup).stripped_strings).split())
    return subject, issuer, (tables, visible)


def verify_terms_subject(report, own, form, name_witness=None):
    reporting, report_body = report
    subject, own_body = own
    require(report_body.final and own_body.final and reporting.company_id != subject.company_id
            and reporting.accession != subject.accession and not set(report_body.family) & set(own_body.family),
            "KIND subsidiary proof requires an independent final filing")
    reported_terms = terms_table(reporting, form, report_body, reporter=True)
    own_terms = terms_table(subject, form, own_body, reporter=False)
    require(reported_terms == own_terms, "KIND subsidiary issuer or whole operative table differs")
    parse_notice(subject, form, own_body)
    require((own_terms[0] != own_terms[1]) == (name_witness is not None), "KIND subsidiary issuer name witness differs")
    if name_witness is not None:
        verify_issuer_name(own, name_witness, form)


def verify_issuer_name(own, name_witness, form):
    filing, body = own
    witness, witness_body = name_witness
    require(filing.company_id == witness.company_id and filing.accession != witness.accession
            and witness_body.final and len(witness_body.family) == 1 and not set(body.family) & set(witness_body.family),
            "KIND issuer name witness is not an independent final document of the same issuer")
    require(terms_table(filing, form, body, reporter=False)[:2]
            == terms_table(witness, form, witness_body, reporter=False)[:2],
            "KIND issuer name witness does not identify both names")
