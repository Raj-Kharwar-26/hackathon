import calendar
import csv
import io
from datetime import date, timedelta
from uuid import uuid4
from app.finance import month_date

BASE = "/api/real/v1"


def periods():
    end = date.today().replace(day=1) - timedelta(days=1)
    start = month_date(end.replace(day=1), -3)
    return start, end


def intake():
    _, end = periods()
    return dict(amount_paise=15000000, purpose="Inventory purchase", business_type="Grocery",
                tenure_months=12, obligations_paise=250000, annual_rate="16", first_emi_date=(end+timedelta(days=15)).isoformat(),
                fee_paise=300000, fee_mode="separate")


def statement():
    start, end = periods()
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["transaction_id", "date", "direction", "amount_inr", "category", "description", "balance_inr"])
    balance = 10000
    rows = []
    for i in range((end-start).days+1):
        day = (start+timedelta(days=i)).isoformat()
        for kind, amount, category in [("CREDIT", 10000, "sales"), ("DEBIT", 8000, "inventory")]:
            balance += amount if kind == "CREDIT" else -amount
            writer.writerow([f"{i}-{kind}", day, kind, f"{amount}.00", category, f"{category} {i}", f"{balance}.00"])
    return output.getvalue().encode()


def policy_data():
    start, end = periods()
    clause = "Test platform criterion: coverage must be at least 1.20. This is not a bank rule."
    return dict(product="TEST_ONLY", version="test-v1", label="Test-only platform criteria", kind="PLATFORM_CRITERIA",
                source="Synthetic automated test policy, not a lender policy", valid_from=start.isoformat(),
                valid_until=(date.today()+timedelta(days=365)).isoformat(), pages=[clause], reviewed=True,
                rules=[dict(code="TEST_COVERAGE", field="coverage", operator="gte", threshold="1.20", page=1, clause=clause,
                            explanation_en="Compare confirmed coverage with the test platform threshold.",
                            explanation_hi="पुष्ट कवरेज की परीक्षण सीमा से तुलना करें।")])


def mutate(client, method, url, body, key=None):
    return client.request(method, url, json=body, headers={"Idempotency-Key": key or str(uuid4())})


def prepare_application(client):
    response = client.post(BASE+"/applications")
    assert response.status_code == 201, response.text
    app = response.json()
    url = BASE+"/applications/"+app["id"]
    response = mutate(client, "PATCH", url+"/intake", {"expected_version": app["version"], "confirmed": True, "values": intake()})
    assert response.status_code == 200, response.text
    app = response.json()
    response = client.post(url+"/consents", json={"expected_version": app["version"], "accepted": True, "notice_version":"v1",
        "scopes":["DOCUMENT_PROCESSING", "TRANSACTION_ANALYSIS", "REPAYMENT_FORECAST", "VOICE_PROCESSING", "AI_ASSISTANCE"]})
    assert response.status_code == 201, response.text
    app = response.json()["application"]
    response = client.post(url+"/documents", data={"expected_version": app["version"]}, files={"file": ("statement.csv", statement(), "text/csv")})
    assert response.status_code == 202, response.text
    result = response.json()
    from app.worker import process_one
    assert process_one()
    job = client.get(BASE+"/jobs/"+result["job_id"]).json()
    assert job["status"] == "SUCCEEDED", job
    doc_id = result["document_id"]
    doc = client.get(url+"/documents/"+doc_id).json()
    app = client.get(url).json()
    response = mutate(client, "PATCH", url+"/documents/"+doc_id,
                      {"expected_version":app["version"], "confirmed":True, "rows":doc["extraction"]["rows"]})
    assert response.status_code == 200, response.text
    app = response.json()
    start, end = periods()
    response = client.post(url+"/transactions/confirm", json={"expected_version":app["version"],
        "period_start":start.isoformat(), "period_end":end.isoformat(), "complete_history":True, "reviewed_all_rows":True})
    assert response.status_code == 200, response.text
    return response.json(), url, doc_id


def projection_payload(version):
    _, end = periods()
    return dict(expected_version=version, as_of_date=end.isoformat(), starting_balance_paise=1000000,
                horizon_days=30, obligations_confirmed=True, commitments=[], reserve_undated_monthly_obligations=True,
                lower_sales_percent=20, collection_delay_days=7)
