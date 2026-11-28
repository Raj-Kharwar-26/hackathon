import hashlib
import json
import re
from datetime import date
from decimal import Decimal
from sqlalchemy import select
from .errors import DomainError, ProviderUnavailable
from .models import Policy, PolicyChunk
from .providers import embeddings
from .config import settings


def import_policy(db, data, embed=False):
    from .schemas import PolicyInput
    parsed = PolicyInput.model_validate(data)
    # Reviewed versions are immutable. Policy activation is an operator CLI action, never a merchant upload.
    if db.scalar(select(Policy).where(Policy.product == parsed.product, Policy.version == parsed.version)):
        raise DomainError("POLICY_EXISTS", "This reviewed policy version already exists.", 409)
    policy = Policy(product=parsed.product, version=parsed.version, source=parsed.source, label=parsed.label,
                    kind=parsed.kind, valid_from=parsed.valid_from.isoformat(), valid_until=parsed.valid_until.isoformat(),
                    document_hash=hashlib.sha256(json.dumps(parsed.pages, ensure_ascii=False).encode()).hexdigest(),
                    reviewed=True, rules=[rule.model_dump(mode="json") for rule in parsed.rules])
    db.add(policy)
    db.flush()
    chunks = []
    for page, text in enumerate(parsed.pages, 1):
        if not 1 <= len(text) <= 100000:
            raise DomainError("POLICY_PAGE_SIZE", "Each policy page must contain 1 to 100,000 characters.")
        for start in range(0, len(text), 1000):
            chunks.append(PolicyChunk(policy_id=policy.id, page=page, text=text[start:start+1200]))
    if embed:
        vectors = embeddings([chunk.text for chunk in chunks])
        for chunk, vector in zip(chunks, vectors, strict=True):
            chunk.embedding = vector
            chunk.embedding_model = settings.embedding_model_path
    db.add_all(chunks)
    db.flush()
    return policy


def active_policy(db, policy_id):
    policy = db.get(Policy, policy_id)
    today = date.today().isoformat()
    if not policy or not policy.reviewed:
        raise DomainError("POLICY_NOT_FOUND", "No reviewed policy with that ID is available.", 404)
    if not policy.valid_from <= today <= policy.valid_until:
        raise DomainError("POLICY_EXPIRED", "Choose a policy version effective today.", 409)
    return policy


def retrieve(db, policy, query, semantic=True):
    chunks = db.scalars(select(PolicyChunk).where(PolicyChunk.policy_id == policy.id)).all()
    if not chunks:
        return {"method": "none", "citations": []}
    if semantic:
        if any(not c.embedding or c.embedding_model != settings.embedding_model_path for c in chunks):
            raise DomainError("POLICY_NOT_EMBEDDED", "Index this policy with the configured local embedding model, or explicitly request keyword search.", 503)
        vector = embeddings([query], query=True)[0]
        def score(chunk):
            if len(vector) != len(chunk.embedding):
                raise DomainError("EMBEDDING_MISMATCH", "Reindex policy with the current embedding model.", 503)
            return sum(a*b for a, b in zip(vector, chunk.embedding))
        ranked = sorted(((score(c), c) for c in chunks), key=lambda pair: pair[0], reverse=True)[:4]
        method = "local_multilingual_embeddings"
    else:
        words = set(re.findall(r"\w+", query.casefold()))
        ranked = sorted(((len(words & set(re.findall(r"\w+", c.text.casefold()))), c) for c in chunks),
                        key=lambda pair: pair[0], reverse=True)[:4]
        ranked = [(score, c) for score, c in ranked if score > 0]
        method = "keyword_search_explicitly_requested"
    return {"method": method, "policy_id": policy.id, "version": policy.version,
            "citations": [{"id": c.id, "page": c.page, "text": c.text, "source": policy.source,
                           "similarity": float(score)} for score, c in ranked]}


def screen(policy, assessment, projection):
    values = dict(assessment["metrics"])
    baseline = next(s for s in projection["scenarios"] if s["scenario"] == "expected")
    values.update(max_shortfall_paise=baseline["max_shortfall_paise"], minimum_balance_paise=baseline["minimum_balance_paise"])
    operations = {"gte": lambda a,b:a>=b, "lte": lambda a,b:a<=b, "gt": lambda a,b:a>b, "lt": lambda a,b:a<b, "eq": lambda a,b:a==b}
    findings = []
    for rule in policy.rules:
        observed = values.get(rule["field"]) if assessment["sufficient"] else None
        status = "UNKNOWN" if observed is None else "PASS" if operations[rule["operator"]](Decimal(str(observed)), Decimal(str(rule["threshold"]))) else "FAIL"
        findings.append({**rule, "observed": observed, "status": status,
                         "source": policy.source, "policy_version": policy.version})
    outcome = "MORE_INFORMATION_NEEDED" if not findings or any(f["status"]=="UNKNOWN" for f in findings) else "CRITERIA_NOT_MET" if any(f["status"]=="FAIL" for f in findings) else "MEETS_CHECKED_CRITERIA"
    return dict(outcome=outcome, findings=findings, policy_id=policy.id, policy_version=policy.version,
                policy_label=policy.label, policy_kind=policy.kind, policy_hash=policy.document_hash,
                projection_warnings=projection["warnings"],
                stress_scenarios=[{"scenario": s["scenario"], "max_shortfall_paise": s["max_shortfall_paise"]} for s in projection["scenarios"]],
                disclaimer="Preliminary screening against the identified rules only. This is not a lender approval or rejection.")


PARTNER_LENDERS = [
    {
        "id": "paytm_credit",
        "name": "Paytm Merchant Credit",
        "name_hi": "पेटीएम मर्चेंट क्रेडिट",
        "logo_tone": "blue",
        "min_monthly_sales_paise": 4000000,
        "max_ticket_paise": 50000000,
        "min_coverage": 1.25,
        "annual_rate": "14.5",
        "features": ["Daily UPI sweep option", "Zero prepayment charges", "Instant disbursal"],
        "features_hi": ["दैनिक यूपीआई कटौती सुविधा", "शून्य पूर्व-भुगतान शुल्क", "त्वरित वितरण"]
    },
    {
        "id": "dmi_finance",
        "name": "DMI MSME Growth Loan",
        "name_hi": "डीएमआई एमएसएमई ग्रोथ लोन",
        "logo_tone": "green",
        "min_monthly_sales_paise": 8000000,
        "max_ticket_paise": 150000000,
        "min_coverage": 1.40,
        "annual_rate": "13.2",
        "features": ["Lowest APR in segment", "Higher ticket size", "Dedicated account manager"],
        "features_hi": ["न्यूनतम ब्याज दर", "बड़ी ऋण राशि", "समर्पित खाता प्रबंधक"]
    },
    {
        "id": "muthoot_kirana",
        "name": "Muthoot Quick Kirana",
        "name_hi": "मुथूट क्विक किराना",
        "logo_tone": "amber",
        "min_monthly_sales_paise": 2500000,
        "max_ticket_paise": 30000000,
        "min_coverage": 1.10,
        "annual_rate": "15.8",
        "features": ["High approval tolerance", "Minimal documentation", "Same-day sanction"],
        "features_hi": ["उच्चतम स्वीकृति संभावना", "न्यूनतम दस्तावेज़ीकरण", "उसी दिन मंज़ूरी"]
    },
    {
        "id": "clix_capital",
        "name": "Clix Capital Retail",
        "name_hi": "क्लिक्स कैपिटल रिटेल",
        "logo_tone": "cyan",
        "min_monthly_sales_paise": 5000000,
        "max_ticket_paise": 75000000,
        "min_coverage": 1.20,
        "annual_rate": "14.8",
        "features": ["Flexible tenure up to 36 months", "Working capital support", "Paperless processing"],
        "features_hi": ["36 महीने तक की लचीली अवधि", "कार्यशील पूँजी सहायता", "कागज़ रहित प्रक्रिया"]
    }
]


def match_lenders(intake: dict, monthly_surplus_paise: int, monthly_inflow_paise: int = 0):
    """
    Ranks integrated lenders by matching the merchant's profile and cashflow metrics
    against each lender's risk policy, returning exact match scores (0-100%).
    """
    from .finance import amortize
    intake = {"first_emi_date": date.today().isoformat(), "fee_paise": 0, "annual_rate": "16", **intake}
    amort = amortize(intake)
    emi = amort["emi_paise"]
    principal = int(intake.get("amount_paise", 0))
    obligations = int(intake.get("obligations_paise", 0))
    total_obligation = obligations + emi
    coverage = float(monthly_surplus_paise / total_obligation) if total_obligation > 0 else 0.0

    matches = []
    for lender in PARTNER_LENDERS:
        score = 100
        reasons = []
        reasons_hi = []

        if monthly_inflow_paise > 0 and monthly_inflow_paise < lender["min_monthly_sales_paise"]:
            score -= 35
            deficit = (lender["min_monthly_sales_paise"] - monthly_inflow_paise) // 100
            reasons.append(f"Monthly turnover is ₹{deficit:,} below preferred threshold.")
            reasons_hi.append(f"मासिक बिक्री पसंदीदा सीमा से ₹{deficit:,} कम है।")

        if principal > lender["max_ticket_paise"]:
            score -= 30
            excess = (principal - lender["max_ticket_paise"]) // 100
            reasons.append(f"Requested amount exceeds lender cap by ₹{excess:,}.")
            reasons_hi.append(f"मांगी गई राशि ऋणदाता की सीमा से ₹{excess:,} अधिक है।")

        if coverage < lender["min_coverage"]:
            coverage_gap = round(lender["min_coverage"] - coverage, 2)
            score -= int(coverage_gap * 40)
            reasons.append(f"Coverage ({round(coverage, 2)}x) is below required benchmark ({lender['min_coverage']}x).")
            reasons_hi.append(f"किस्त कवरेज ({round(coverage, 2)}x) आवश्यक सीमा ({lender['min_coverage']}x) से कम है।")

        final_score = max(15, min(99, score))
        tier = "HIGH_MATCH" if final_score >= 85 else "MODERATE_MATCH" if final_score >= 60 else "LOW_MATCH"

        matches.append({
            "id": lender["id"],
            "name": lender["name"],
            "name_hi": lender["name_hi"],
            "logo_tone": lender["logo_tone"],
            "match_score": final_score,
            "tier": tier,
            "annual_rate": lender["annual_rate"],
            "features": lender["features"],
            "features_hi": lender["features_hi"],
            "status_label": "Pre-Approved" if final_score >= 90 else "Eligible" if final_score >= 70 else "Review Needed",
            "status_label_hi": "पूर्व-स्वीकृत" if final_score >= 90 else "पात्र" if final_score >= 70 else "समीक्षा आवश्यक",
            "notes": reasons if reasons else ["Meets or exceeds all risk underwriting standards."],
            "notes_hi": reasons_hi if reasons_hi else ["सभी जोखिम और पात्रता मानकों को पूरा करता है।"]
        })

    matches.sort(key=lambda m: m["match_score"], reverse=True)
    return {
        "lenders": matches,
        "recommended_lender_id": matches[0]["id"] if matches else None,
        "top_match_score": matches[0]["match_score"] if matches else 0
    }
