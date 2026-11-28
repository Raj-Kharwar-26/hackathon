from datetime import date, timedelta
from decimal import Decimal
import pytest
from app.finance import amortize, cashflow, month_date, project, reconcile
from app.documents import parse_csv
from app.errors import DomainError
from .helpers import intake, periods, statement, projection_payload


def test_emi_matches_reference_and_reconciles():
    values = intake()
    result = amortize(values)
    # Independently rounded reference: 150,000 INR at 16% nominal, 12 months.
    assert result["emi_paise"] == 1360963
    assert sum(s["principal_paise"] for s in result["schedule"]) == 15000000
    assert result["schedule"][-1]["balance_paise"] == 0
    assert sum(s["payment_paise"] for s in result["schedule"])+300000 == result["total_cost_paise"]


def test_zero_interest_rounding_and_deducted_fee():
    result = amortize({**intake(), "amount_paise":100001, "tenure_months":3, "annual_rate":"0", "fee_paise":1000, "fee_mode":"deducted"})
    assert [s["payment_paise"] for s in result["schedule"]] == [33334,33334,33333]
    assert result["net_disbursal_paise"] == 99001
    assert result["total_cost_paise"] == 101001


def test_month_end_does_not_drift_after_february():
    first = date(2028,1,31)
    assert month_date(first,1) == date(2028,2,29)
    assert month_date(first,2) == date(2028,3,31)


def test_cashflow_excludes_transfers_and_debt():
    rows = parse_csv(statement().decode())
    start, end = periods()
    coverage = {"start":start.isoformat(), "end":end.isoformat()}
    result = cashflow(rows, intake(), coverage)
    assert result["sufficient"]
    assert result["metrics"]["complete_months"] == 4
    adjusted = cashflow(rows + [{**rows[0], "category":"transfer", "amount_paise":100000000},
                               {**rows[1], "category":"debt", "amount_paise":1000000}], intake(), coverage)
    assert adjusted["months"] == result["months"]
    assert adjusted["metrics"]["coverage"] == result["metrics"]["coverage"]


def test_unknown_data_and_short_history_do_not_score():
    rows = parse_csv(statement().decode())
    start, end = periods()
    result = cashflow([{**r,"category":"unknown"} for r in rows], intake(), {"start":start.isoformat(),"end":end.isoformat()})
    assert not result["sufficient"]
    assert "score" not in result


def test_projection_shortfall_and_missing_debt_dates():
    rows = parse_csv(statement().decode())
    start, end = periods()
    coverage = {"start":start.isoformat(),"end":end.isoformat()}
    params = {**projection_payload(1), "starting_balance_paise":-10000000}
    result = project(rows, intake(), coverage, params)
    assert result["scenarios"][0]["max_shortfall_paise"] > 0
    for scenario in result["scenarios"]:
        assert all(day["shortfall_paise"] == 0 for day in scenario["days"] if not day["emi_paise"])
    with pytest.raises(DomainError, match="due dates"):
        project(rows, intake(), coverage, {**params,"reserve_undated_monthly_obligations":False})


def test_reconciliation_detects_bad_row():
    rows = parse_csv(statement().decode())[:3]
    assert reconcile(rows) == []
    rows[1]["balance_paise"] += 100
    assert reconcile(rows)[0]["external_ref"] == rows[1]["external_ref"]


@pytest.mark.parametrize("amount", ["NaN", "Infinity", "-1", "1.001", "1e3"])
def test_csv_rejects_invalid_money(amount):
    text = f"transaction_id,date,direction,amount_inr,category\nx,2026-01-01,CREDIT,{amount},sales\n"
    # Scientific notation is not accepted in statement currency fields.
    with pytest.raises(DomainError):
        parse_csv(text)


def test_optimize_loan_envelope():
    from app.finance import optimize_loan_envelope
    test_intake = intake()
    # High surplus scenario: surplus comfortably covers EMI
    res_optimal = optimize_loan_envelope(test_intake, 2500000, target_coverage=1.5)
    assert res_optimal["current"]["status"] == "EXCELLENT"
    assert res_optimal["current"]["approval_probability"] == 99

    # Constrained surplus scenario: requires counter-offers
    res_constrained = optimize_loan_envelope(test_intake, 1200000, target_coverage=1.5)
    assert res_constrained["current"]["status"] == "VULNERABLE"
    assert len(res_constrained["recommendations"]) >= 1
    for rec in res_constrained["recommendations"]:
        assert rec["approval_probability"] >= 95
        assert rec["amount_paise"] > 0
        assert rec["tenure_months"] >= 12
