from datetime import timedelta
import pytest
from uuid import uuid4
from fastapi.testclient import TestClient
from sqlalchemy import select
from app.db import SessionLocal
from app.main import app as api
from app.models import Consent, Document, Job, now
from app.policies import import_policy
from app.worker import process_one, cleanup_expired
from .conftest import signup
from .helpers import BASE, intake, mutate, policy_data, prepare_application, projection_payload, statement


def test_failed_screen_blocks_completion_and_old_pass_but_keeps_preview(client):
    signup(client)
    app, url, _ = prepare_application(client)
    projection = mutate(client, "POST", url+"/projections", projection_payload(app["version"])).json()
    body = {"projection_id": projection["report"]["id"], "expected_version": projection["application"]["version"]}
    passed = mutate(client, "POST", url+"/screening", {**body, "policy_id": "platform-v1"}).json()
    policy = policy_data()
    policy["rules"][0]["threshold"] = "10"
    with SessionLocal() as db:
        imported = import_policy(db, policy)
        db.commit()
        policy_id = imported.id
    denied = mutate(client, "POST", url+"/screening", {
        **body, "expected_version": passed["application"]["version"], "policy_id": policy_id}).json()
    assert denied["report"]["result"]["outcome"] == "CRITERIA_NOT_MET"
    assert denied["report"]["result"]["next_steps"]
    for screened in (denied, passed):
        response = mutate(client, "POST", url+"/complete", {
            "expected_version": denied["application"]["version"], "confirmed": True,
            "screening_report_id": screened["report"]["id"]})
        assert response.status_code == 409
    assert client.get(url+"/lender-matches").status_code == 409
    assert client.post(url+"/screening-preview", json={
        "screening_report_id": denied["report"]["id"], "amount_paise": 5000000, "tenure_months": 24}).status_code == 200
    assert client.get(url).json()["state"] == "SCREENED"


def test_real_offer_gate_checks_documents_policy_and_saves_choice(client):
    signup(client)
    application, url, _ = prepare_application(client)
    readiness = client.get(url + "/offer-readiness")
    assert readiness.status_code == 200
    assert readiness.json()["outcome"] == "DOCUMENTS_NEEDED"

    with SessionLocal() as db:
        for kind, merchant_name in (("identity", "Test Merchant"), ("business", "Other Merchant")):
            db.add(Document(application_id=application["id"], object_key=f"{uuid4()}.png",
                            sha256=uuid4().hex, mime="image/png", size_bytes=100,
                            status="UPLOADED", extraction={"document_type": kind,
                                "confirmed_details": {"merchant_name": merchant_name,
                                                      "business_name": "Test Shop"}}))
        db.commit()
    assert client.get(url + "/offer-readiness").json()["outcome"] == "DOCUMENT_MISMATCH"

    with SessionLocal() as db:
        business = next(doc for doc in db.scalars(select(Document).where(
            Document.application_id == application["id"])).all()
            if doc.extraction.get("document_type") == "business")
        business.extraction = {**business.extraction, "confirmed_details": {
            "merchant_name": "Test Merchant", "business_name": "Test Shop"}}
        db.commit()
    planning = client.get(url + "/offer-readiness").json()
    assert planning["outcome"] == "PROJECTION_NEEDED"
    assert planning["policy_id"] == "platform-v1"

    policy = policy_data()
    policy.update(kind="BANK_POLICY", version="test-bank-v1", label="Synthetic bank test policy")
    document_clause = "Synthetic test rule: names on supporting proofs must match."
    policy["pages"] = [policy["pages"][0] + "\n" + document_clause]
    policy["rules"].append(dict(code="TEST_NAME_MATCH", field="merchant_name_match",
        operator="eq", threshold="1", page=1, clause=document_clause,
        explanation_en="Check the merchant name on both proofs.",
        explanation_hi="दोनों दस्तावेज़ों पर व्यापारी का नाम जाँचें।"))
    with SessionLocal() as db:
        imported = import_policy(db, policy)
        db.commit()
        policy_id = imported.id
    assert client.get(url + "/offer-readiness").json()["outcome"] == "PROJECTION_NEEDED"

    projection = mutate(client, "POST", url + "/projections",
                        projection_payload(application["version"]))
    assert projection.status_code == 200, projection.text
    evidence = client.get(url + "/offer-readiness")
    assert evidence.status_code == 200, evidence.text
    result = evidence.json()
    assert result["outcome"] == "MEETS_CHECKED_CRITERIA"
    assert result["offers"]
    assert any(f["code"] == "TEST_NAME_MATCH" and f["status"] == "PASS" for f in result["findings"])

    selected = mutate(client, "POST", url + "/offer-selection", {
        "expected_version": projection.json()["application"]["version"],
        "policy_id": policy_id, "offer_index": 0})
    assert selected.status_code == 200, selected.text
    assert selected.json()["selection"]["result"]["illustrative"] is True
    assert client.get(url + "/offer-readiness").json()["selected_offer_id"] == "illustrative-0"


def test_auth_origin_csrf_and_session(client):
    registered = signup(client)
    assert "HttpOnly" in client.post(BASE+"/auth/login",json={"email":"merchant@example.com","password":"a-long-test-password"}).headers["set-cookie"]
    me = client.get(BASE+"/auth/me")
    assert me.status_code == 200
    client.headers["X-CSRF-Token"] = me.json()["csrf_token"]
    assert client.post(BASE+"/applications",headers={"Origin":"https://evil.example"}).status_code == 403
    assert client.post(BASE+"/applications",headers={"X-CSRF-Token":"bad"}).status_code == 403
    assert client.post(BASE+"/applications").status_code == 201
    assert client.post(BASE+"/auth/logout").status_code == 200
    assert client.get(BASE+"/auth/me").status_code == 401


def test_ownership_and_no_demo_defaults(client):
    signup(client)
    created = client.post(BASE+"/applications").json()
    assert created["intake"] == {}
    with TestClient(api, headers={"Origin":"http://testserver"}) as other:
        signup(other,"another@example.com")
        assert other.get(BASE+"/applications/"+created["id"]).status_code == 404


def test_idempotent_intake_and_stale_version(client):
    signup(client)
    created = client.post(BASE+"/applications").json()
    url = BASE+"/applications/"+created["id"]+"/intake"
    body = {"expected_version":1,"confirmed":True,"values":intake()}
    key = str(uuid4())
    first = mutate(client,"PATCH",url,body,key)
    assert first.status_code == 200, first.text
    replayed = mutate(client,"PATCH",url,body,key)
    assert replayed.json() == first.json()
    changed = {**body,"values":{**intake(),"purpose":"Another purpose"}}
    assert mutate(client,"PATCH",url,changed,key).status_code == 409
    assert mutate(client,"PATCH",url,body).status_code == 409


@pytest.mark.parametrize("use_platform", [False, True])
def test_end_to_end_statement_projection_screening_completion(client, use_platform):
    signup(client)
    app, url, doc_id = prepare_application(client)
    projected = mutate(client,"POST",url+"/projections",projection_payload(app["version"]))
    assert projected.status_code == 200, projected.text
    result = projected.json()
    assert len(result["report"]["result"]["scenarios"]) == 3
    if use_platform:
        policy_id = "platform-v1"
    else:
        with SessionLocal() as db:
            policy = import_policy(db,policy_data())
            db.commit()
            policy_id = policy.id
    screened = mutate(client,"POST",url+"/screening",{"expected_version":result["application"]["version"],"policy_id":policy_id,"projection_id":result["report"]["id"]})
    assert screened.status_code == 200, screened.text
    result = screened.json()
    assert result["report"]["result"]["outcome"] == "MEETS_CHECKED_CRITERIA"
    body = {"expected_version":result["application"]["version"],"screening_report_id":result["report"]["id"],"confirmed":True}
    key = str(uuid4())
    completed = mutate(client,"POST",url+"/complete",body,key)
    assert completed.status_code == 200, completed.text
    assert completed.json()["state"] == "APPLICATION_COMPLETED"
    assert mutate(client,"POST",url+"/complete",body,key).json() == completed.json()
    assert "no lender approval" in completed.json()["completion_means"].lower()
    guidance = client.post(url+"/guidance",json={"message":"What next?","locale":"hi"}).json()
    assert guidance["state"] == "APPLICATION_COMPLETED"
    assert guidance["findings"][0]["source"]


def test_consent_withdrawal_clears_data_and_blocks_files(client):
    signup(client)
    app,url,doc_id = prepare_application(client)
    assert client.delete(url+"/consents").status_code == 202
    assert client.get(url+"/documents/"+doc_id+"/file").status_code == 403
    assert client.get(url+"/transactions").status_code == 403
    assert process_one()
    with SessionLocal() as db:
        assert db.get(Document,doc_id) is None
    assert client.get(url).json()["state"] == "CONSENT_WITHDRAWN"


def test_report_becomes_stale_after_intake_edit(client):
    signup(client)
    app,url,_ = prepare_application(client)
    response = mutate(client,"POST",url+"/readiness",{"expected_version":app["version"]})
    assert response.status_code == 200, response.text
    values = response.json()
    response = mutate(client,"PATCH",url+"/intake",{"expected_version":values["application"]["version"],"confirmed":True,"values":{**intake(),"amount_paise":20000000}})
    assert response.status_code == 200, response.text
    assert client.get(url+"/reports?kind=readiness").json()["items"][0]["stale"]


def test_no_consent_no_upload(client):
    signup(client)
    app = client.post(BASE+"/applications").json()
    response = client.post(BASE+"/applications/"+app["id"]+"/documents",data={"expected_version":1}, files={"file":("statement.csv",statement(),"text/csv")})
    assert response.status_code == 403


def test_password_not_echoed_in_validation(client):
    response = client.post(BASE+"/auth/register",json={"email":"bad","name":"x","password":"short-secret"})
    assert response.status_code == 400
    assert "short-secret" not in response.text


def test_expired_consent_cleanup(client):
    signup(client)
    app,url,_ = prepare_application(client)
    with SessionLocal() as db:
        grant = db.scalar(select(Consent).where(Consent.application_id==app["id"]))
        grant.expires_at = now()-timedelta(seconds=1)
        db.commit()
    assert client.get(url+"/transactions").status_code == 403
    cleanup_expired()
    assert process_one()
    assert client.get(url).json()["state"] == "CONSENT_WITHDRAWN"

def test_preview_uses_itemized_debt_once_and_preserves_application(client):
    from datetime import date
    signup(client)
    app, url, _ = prepare_application(client)
    params = projection_payload(app["version"])
    due = (date.fromisoformat(params["as_of_date"]) + timedelta(days=1)).isoformat()
    values = {**intake(), "debts": [
        {"kind": "family", "amount_paise": 12000, "frequency": "weekly", "due_date": due},
        {"kind": "supplier", "amount_paise": 8000, "frequency": "monthly"}]}
    app = mutate(client, "PATCH", url+"/intake", {"confirmed":True,"expected_version":app["version"],"values":values}).json()
    assert app["intake"]["obligations_paise"] == 60000
    body = {**params, "expected_version":app["version"], "amount_paise":2000000,"tenure_months":12}
    preview = mutate(client, "POST", url+"/affordability-preview", body)
    assert preview.status_code == 200, preview.text
    expected, stressed = preview.json()["scenarios"]
    assert stressed["low"]["closing_balance_paise"] <= expected["low"]["closing_balance_paise"]
    assert client.get(url).json()["version"] == app["version"]
    saved = mutate(client, "POST", url+"/projections", {**params,"expected_version":app["version"]}).json()["report"]["result"]
    days = saved["scenarios"][0]["days"]
    assert days[0]["expenses_paise"] == saved["daily_outflow_paise"] + 12000 + 8000
    assert days[7]["expenses_paise"] == saved["daily_outflow_paise"] + 12000
