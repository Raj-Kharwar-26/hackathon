"""Approved platform bands, with the point thresholds in PRD section 10."""
from decimal import Decimal
import re

VERSION = "platform-v1"
SOURCE = "LoanSaathi platform criteria v1 and PRD section 10"
DESCRIPTION = dict(id=VERSION, version=VERSION, product="LoanSaathi",
                   label="Platform readiness criteria", kind="PLATFORM_CRITERIA", source=SOURCE)
RULES = [
    ("PLAT-COV-01", "coverage", "gte", "1.5", "1", 40, 20, "EMI coverage", "किस्त कवरेज"),
    ("PLAT-CV-02", "inflow_cv", "lte", ".2", ".5", 30, 15, "Monthly inflow variation", "मासिक आवक में बदलाव"),
    ("PLAT-POS-03", "positive_month_ratio", "gte", ".8", ".5", 30, 15, "Share of months with positive surplus", "बचत वाले महीनों का अनुपात"),
]


def search(query, semantic):
    from .providers import embeddings
    clauses = [
        f"{en} / {hi}: {op} {high} earns {maximum} points, {op} {mid} earns {partial}, otherwise 0."
        for _, _, op, high, mid, maximum, partial, en, hi in RULES
    ]
    if semantic:
        encoded = embeddings(clauses)
        vector = embeddings([query], query=True)[0]
        scores = [sum(x*y for x, y in zip(v, vector, strict=True)) for v in encoded]
    else:
        # Include Devanagari combining marks when matching Hindi words.
        tokens = lambda s: set(re.findall(r"[\w\u0900-\u097f]+", s.casefold()))
        scores = [len(tokens(query) & tokens(clause)) for clause in clauses]
    ranked = sorted(range(len(clauses)), key=scores.__getitem__, reverse=True)
    return dict(policy_id=VERSION, version=VERSION, method="local_multilingual_embeddings" if semantic else "keyword",
                citations=[dict(id=RULES[i][0], page=None, text=clauses[i], source=SOURCE, similarity=scores[i])
                           for i in ranked if semantic or scores[i] > 0])


def evaluate(assessment, projection_available=True):
    sufficient = assessment["sufficient"] and projection_available
    findings = []
    for code, metric, op, high, mid, maximum, partial, en, hi in RULES:
        observed = assessment["metrics"][metric]
        points = None
        if sufficient:
            value = Decimal(str(observed))
            meets = value.__ge__ if op == "gte" else value.__le__
            points = maximum if meets(Decimal(high)) else partial if meets(Decimal(mid)) else 0
        clause = f"{en}: {op} {high} earns {maximum}, {op} {mid} earns {partial}, otherwise 0."
        status = "UNKNOWN" if points is None else "FULL_POINTS" if points == maximum else "PARTIAL_POINTS" if points else "ZERO_POINTS"
        findings.append(dict(code=code, observed=observed, points=points, status=status, rule_version=VERSION,
                             threshold=high, operator=op, clause=clause, explanation_en=en, explanation_hi=hi,
                             source=SOURCE, page=None, source_references=[SOURCE, code]))
    score = sum(f["points"] for f in findings) if sufficient else None
    band = None if score is None else "STRONGER" if score >= 75 else "NEEDS_REVIEW" if score >= 45 else "LIMITED"
    outcome = {None:"MORE_INFORMATION_NEEDED","STRONGER":"MEETS_CHECKED_CRITERIA",
               "NEEDS_REVIEW":"MANUAL_REVIEW_REQUIRED","LIMITED":"CRITERIA_NOT_MET"}[band]
    return dict(score=score, band=band, outcome=outcome, findings=findings, rule_version=VERSION,
                policy_id=VERSION, policy_version=VERSION, policy_kind="PLATFORM_CRITERIA", policy_label=DESCRIPTION["label"],
                reasons=assessment["reasons"] + ([] if projection_available else ["Confirm a starting balance and generate an EMI projection."]))
