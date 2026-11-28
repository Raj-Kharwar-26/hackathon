from pathlib import Path

import pytest

from app.documents import parse_csv
from app.finance import cashflow
from app.platform_rules import evaluate
from app.statement_tables import map_tables
from .helpers import BASE, intake


def test_supplied_statement_has_only_two_complete_months():
    path = Path(__file__).resolve().parents[1] / "samples" / "kirana-90-days.csv"
    rows = parse_csv(path.read_text(encoding="utf-8-sig"))
    assert len(rows) == 224
    assert all(row["balance_paise"] is None for row in rows)
    assessment = cashflow(rows, intake(), {"start": "2026-07-01", "end": "2026-09-28"})
    assert assessment["metrics"]["history_days"] == 90
    assert assessment["metrics"]["complete_months"] == 2
    assert evaluate(assessment)["score"] is None


@pytest.mark.parametrize("coverage,cv,positive,expected,band", [
    ("1.5", ".2", ".8", 100, "STRONGER"),
    ("1", ".5", ".5", 50, "NEEDS_REVIEW"),
    (".999999", ".500001", ".499999", 0, "LIMITED"),
])
def test_platform_thresholds(coverage, cv, positive, expected, band):
    assessment = dict(sufficient=True, reasons=[], metrics=dict(
        coverage=coverage, inflow_cv=cv, positive_month_ratio=positive))
    report = evaluate(assessment)
    assert (report["score"], report["band"]) == (expected, band)
    pending = evaluate(assessment, projection_available=False)
    assert pending["score"] is None
    assert pending["outcome"] == "MORE_INFORMATION_NEEDED"


def test_statement_table_preserves_empty_cells_and_flags_conflicting_amounts():
    table = [["Date", "Particulars", "Debit", "Credit", "Balance"],
             ["01/07/2026", "Sale", "", "1,200.50", "1,250.50"],
             ["02/07/2026", "Supplies", "50", "", "1,200.50"],
             ["03/07/2026", "Unclear", "25", "20", "1,195.50"]]
    recognized, rows, warnings = map_tables([table], page=2)
    assert recognized
    assert [(r["direction"], r["amount_paise"], r["source_page"], r["source_row"])
            for r in rows] == [("CREDIT", 120050, 2, 2), ("DEBIT", 5000, 2, 3)]
    assert len(warnings) == 1 and "row 4" in warnings[0]


def test_notice_available_before_signup(client):
    response = client.get(f"{BASE}/consent-notice")
    assert response.status_code == 200
    notice = response.json()
    assert notice["accepted_data"] == "synthetic_or_redacted_only"
    assert "7 days" in notice["wording"]["en"]
    assert "7 दिन" in notice["wording"]["hi"]


def test_voice_currency_conversion_and_limits(monkeypatch):
    from app import providers
    monkeypatch.setattr(providers, "ollama_json", lambda *args: {
        "amount_rupees": 50000, "obligations_rupees": 123.45, "tenure_months": 100})
    assert providers.intake_proposal("Loan of fifty thousand rupees and existing EMI of 123.45 rupees") == {
        "amount_paise": 5000000, "obligations_paise": 12345}
    assert providers.intake_proposal("Loan of fifty thousand rupees") == {"amount_paise": 5000000}


def test_policy_generation_outage_preserves_retrieved_clauses(monkeypatch):
    from app import guidance, platform_rules
    from app.errors import ProviderUnavailable
    def offline(*args):
        raise ProviderUnavailable("test model")
    monkeypatch.setattr(guidance, "ollama_json", offline)
    evidence = platform_rules.search("EMI coverage", False)["citations"]
    response = guidance.answer_from_evidence(evidence, "EMI coverage?", "en")
    assert response["source"] == "retrieval_only"
    assert response["citations"][0]["id"] == "PLAT-COV-01"
