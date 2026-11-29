# LoanSaathi AI — Product Requirements Document

**Team:** Akatsuki — Raj Kharwar, Sainath Jawawdar, Aniket Bagul  
**Version:** 1.1 | **Status:** Proposed hackathon MVP | **Updated:** 29 November 2026

## 1. Product vision

From loan confusion to financial confidence. LoanSaathi AI is a multilingual lending-journey orchestration platform for small merchants, covering discovery, readiness, documentation, offer explanation, lender decisions and repayment support. It is not a lender or an autonomous underwriting system.

## 2. Problem and users

Ramesh, a kirana merchant, needs ₹150,000 for Diwali inventory. He struggles with English forms, eligibility uncertainty, document retries, opaque charges and repayment planning. Primary persona: digitally active small merchant with limited formal credit history. Secondary personas: lender operations staff and lending-platform administrators.

## 3. Goals and scope

P0: deliver one reproducible end-to-end journey using synthetic transactions, sample documents and a mock lender. Support Hindi and English text, consent, cash-flow analysis, explainable readiness, OCR review, offer comparison, simulated decision/disbursal and repayment dashboard. P1: Marathi, voice input/output, notifications, additional statement formats and enhanced forecasting. P2: authorized partner integrations and regulated pilot. No live money movement, bureau checks, actual approvals, automatic restructuring or unauthorized Paytm access in MVP.

## 4. Functional requirements

| ID | Priority | Requirement | Acceptance criteria |
|---|---|---|---|
| FR01 | P0 | Authentication and application workspace | User can sign in, create application, resume progress; another user cannot access it. |
| FR02 | P0 | Conversational intake | Hindi/English assistant captures amount, purpose, business type, tenure and existing obligations; user confirms structured values. |
| FR03 | P0 | Consent | Explicit purpose, data categories and expiry displayed; declining prevents analysis; withdrawal blocks further processing and triggers deletion workflow. |
| FR04 | P0 | Transaction ingestion | Synthetic dataset or CSV upload; validate schema, currency, dates, duplicates and file size; show errors and preview. |
| FR05 | P0 | Cash-flow readiness | Display monthly inflows/outflows, volatility, obligations, coverage and explainable indicative readiness; insufficient data produces no score. |
| FR06 | P0 | Document AI | Upload sample PDF/image, validate format and quality, extract fields, display confidence and require correction/confirmation. |
| FR07 | P0 | Loan offers | Compare mock offers by amount, tenure, rate, EMI, fee, net disbursal and total cost; show assumptions and demo label. |
| FR08 | P0 | Decision | Mock lender returns approved/declined/review with reason codes; AI explains only returned reasons. |
| FR09 | P0 | Disbursal | Approved offer can be accepted and simulated disbursal recorded once; no real transfer. |
| FR10 | P0 | Repayment support | Show schedule, projected cash balance, potential shortfall and actionable reminders; never alter contractual terms. |
| FR11 | P0 | Audit | Record consent, model version, calculation inputs, decision source and state changes without raw sensitive content. |
| FR12 | P1 | Voice and Marathi | User can switch language and review transcript before submission. |
| FR13 | P0 | Actionable financial improvement plan | After screening, show up to three actions tied to observed blockers. Each names the reason, supporting figures or missing input, and a concrete next step. Recalculate after confirmed changes. Only suggest a smaller loan as a remedy when the calculation supports it. |
| FR14 | P0 | Loan affordability simulator | Let merchants vary amount and term and compare expected sales with an editable lower-sales assumption. Show the assumed rate, sales change, EMI, existing repayments and projected cash after the EMI in each scenario. Previewing a scenario leaves the saved application and screening outcome intact. |
| FR15 | P0 | Liquidity buffer analysis | From a confirmed available balance and as-of date, show the lowest projected balance and date over the forecast period, cash available before each scheduled EMI in that period, and any payment shortfall. Ask for missing balance or timing inputs and disclose assumptions about undated payments. |
| FR16 | P0 | Existing debt and informal borrowing | In My application, record formal loans, family borrowing and supplier instalments with amount per payment, frequency and due date when known. Let the merchant confirm corrections, see the monthly equivalent and match repayments already present in the statement. Count each obligation once. |
| FR17 | P0 | Document readiness checklist | Show each required statement's upload, extraction, row review and period coverage status. Identify the specific missing item and offer its recovery action. Zero extracted rows or unresolved coverage keeps the checklist incomplete. Refresh it after correction, replacement or removal. |

For real accounts these features use the merchant's consented, confirmed data and existing preliminary screening rules. Application completion records a screening result. Lender decisions and disbursals in the demo remain explicitly simulated. The existing backend owns all monetary values, projections and screening transitions. Saathi explains the same results in Hindi or English, with the figures and next steps still available when the model is offline.

## 5. Journey and state machine

```mermaid
flowchart TD
 A[Conversational intake] --> B[Consent]
 B --> C[Cash-flow analysis]
 C --> D[Readiness explanation]
 D --> E[Document review]
 E --> F[Mock offer comparison]
 F --> G[Submit to mock lender]
 G --> H{Lender decision}
 H -->|Approved| I[Accept offer]
 H -->|Declined| J[Explain reasons and next steps]
 H -->|Review| K[Pending review]
 I --> L[Simulated disbursal]
 L --> M[Repayment companion]
```

States: DRAFT → CONSENTED → ANALYZED → DOCUMENTS_VERIFIED → OFFERS_READY → SUBMITTED → APPROVED / DECLINED / REVIEW_REQUIRED → ACCEPTED → DISBURSED_SIMULATED → SERVICING → CLOSED. CANCELLED is available before acceptance. Backend enforces transitions; retry operations are idempotent. Revoked consent blocks new analysis; retention of necessary records follows the defined demo policy.

## 6. UX and screens

Extend the existing Paytm-inspired merchant workspace in both light and dark themes. Reuse its typography, spacing, navigation, form fields, cards, buttons, rupee formatting and theme tokens. Use shared presentation components for real and demo accounts, with clearly labeled synthetic data confined to demo mode. Support mobile layouts, accessible contrast, keyboard navigation, Hindi and English labels, and clear loading, error and empty states.

| Screen | Core components |
|---|---|
| Welcome/login | Language selection, sign-in, demo mode |
| Home | Application progress, chat entry, resume button |
| Chat | Messages, suggested replies, structured intake confirmation |
| Consent | Purpose, scope, expiry, grant/decline/revoke |
| My application | Existing intake and editable formal and informal repayments |
| Cash flow | CSV preview, monthly trends, readiness reasons, improvement steps, EMI scenario comparison and cash buffer |
| Documents | Upload, OCR review, editable fields, retry and actionable completeness checklist |
| Offers | Comparison, cost simulator, mock terms and acceptance |
| Decision | Status, reason codes translated into plain language |
| Repayment | Schedule, forecast, warnings, support options |

## 7. Technical architecture

Proposed stack: Next.js + TypeScript + Tailwind CSS; Python FastAPI + Pydantic + SQLAlchemy + Alembic; PostgreSQL; private object storage (local MinIO for demo); LLM provider adapter; OCR adapter (Tesseract or managed service with approved data handling); Docker Compose. RAG over curated synthetic loan FAQs and terms using pgvector if needed. No separate vector database or microservices required for MVP.

```mermaid
flowchart TD
 UI[Next.js UI] --> API[FastAPI authenticated API]
 API --> WF[Workflow service]
 WF --> AI[LLM and grounded FAQ retrieval]
 WF --> CF[Cash-flow and readiness engine]
 WF --> OCR[Document extraction]
 WF --> EMI[Deterministic loan calculator]
 WF --> ML[Mock lender adapter]
 WF --> RP[Repayment forecast]
 WF --> DB[(PostgreSQL)]
 OCR --> OS[(Private object storage)]
```

## 8. Data model

All IDs UUID; timestamps UTC; monetary values integer paise; rates stored as decimal; foreign keys and owner checks mandatory.

| Table | Key fields |
|---|---|
| users | id, email, password_hash, locale, created_at |
| applications | id, user_id, amount_paise, purpose, business_type, tenure_months, obligations_paise, state, version |
| consents | id, application_id, scope, purpose, granted_at, expires_at, revoked_at |
| transactions | id, application_id, external_ref, date, direction, amount_paise, category |
| readiness_assessments | id, application_id, features_json, score, band, reasons_json, rule_version |
| documents | id, application_id, type, object_key, status, extracted_fields_json, confirmed_at |
| offers | id, application_id, lender_label, principal_paise, annual_rate, tenure, fee_paise, fee_mode, emi_paise, terms_version |
| decisions | id, application_id, offer_id, status, reason_codes, provider, created_at |
| loans | id, application_id, offer_id, simulated_disbursal_ref, status |
| installments | id, loan_id, due_date, principal_paise, interest_paise, status |
| forecasts | id, loan_id, forecast_date, projected_balance_paise, shortfall_paise, assumptions_json |
| chat_messages | id, application_id, role, redacted_content, created_at |
| audit_events | id, actor_id, application_id, event_type, metadata_json, created_at |

Unique constraints: transaction import dedup key, one simulated loan per application, idempotency key per mutation. Index user_id, application_id, transaction date and installment due date.

## 9. API contracts

Base `/api/v1`; JSON except multipart uploads. Authenticated owner-scoped routes; 400 validation, 401 unauthenticated, 403 unauthorized, 409 invalid state, 413 oversized file, 429 rate limit, 503 provider unavailable. Errors: `{code, message, request_id, field_errors}`. Mutating operations accept `Idempotency-Key` where relevant.

| Method | Endpoint | Input → output |
|---|---|---|
| POST | /auth/register | email, password, locale → user |
| POST | /auth/login | credentials → secure session |
| POST | /applications | amount_paise, purpose, tenure → application |
| GET | /applications/{id} | → state and progress |
| POST | /applications/{id}/chat | message, locale → reply, proposed_fields, citations |
| POST | /applications/{id}/consents | scope, purpose → consent |
| DELETE | /applications/{id}/consents/{cid} | → revocation status |
| POST | /applications/{id}/transactions/import | CSV or demo fixture → accepted/rejected counts |
| POST | /applications/{id}/readiness | → features, band, reasons, rule_version |
| POST | /applications/{id}/documents | multipart file → document and extraction status |
| PATCH | /applications/{id}/documents/{did} | confirmed fields → verification status |
| GET | /applications/{id}/offers | → calculated mock offers |
| POST | /applications/{id}/submit | offer_id → mock decision |
| POST | /applications/{id}/accept | offer_id, terms_version → acceptance |
| POST | /applications/{id}/simulate-disbursal | → simulated loan reference |
| GET | /loans/{id}/schedule | → installments |
| GET | /loans/{id}/forecast | → balance projection and warning |

## 10. Cash-flow engine

CSV schema: `transaction_id,date,direction,amount_inr,category`; direction CREDIT/DEBIT; date ISO YYYY-MM-DD. Require at least 90 days of usable demo history, exclude transfers/reversals where identifiable, distinguish sales from other credits and disclose missing categories. Aggregate monthly operating inflows/outflows, net surplus, inflow coefficient of variation, existing monthly debt obligations and estimated EMI coverage. Avoid double counting debt in outflows.

Proposed illustrative rule set (not validated underwriting): 0–40 points for median surplus / (existing obligations + proposed EMI), 0–30 for inflow stability, 0–30 for positive-surplus month ratio. Coverage >=1.5:40, >=1:20, otherwise 0; coefficient of variation <=0.2:30, <=0.5:15, otherwise 0; positive months >=80%:30, >=50%:15, otherwise 0. Bands 75–100 stronger readiness, 45–74 needs review, below 45 limited readiness. Missing data or zero mean inflow → insufficient data. Use pre-debt operating surplus for coverage. Show all feature values and reasons; do not present score as approval probability. No protected attributes or proxies deliberately used for scoring. Real underwriting requires validation, fairness review and lender ownership.

## 11. Loan calculator

Reducing-balance EMI: `P*r*(1+r)^n / ((1+r)^n-1)` where r is annual nominal rate / 12 as a decimal. Zero-rate EMI = P/n. Use Decimal arithmetic, round to paise and reconcile final installment. Total interest = sum of installment interest; total paid = principal + interest + separately paid fees/taxes. If fee deducted, net disbursal = principal minus fee/tax; do not count fee twice. Display lender-provided APR only when available; do not label nominal rate as APR.

Demo: ₹150,000, 16% nominal annual rate, 12 months, 2% processing fee paid separately. Calculate dynamically rather than hardcoding slide estimates. GST and other charges excluded unless explicitly configured. All offers illustrative.

## 12. AI and RAG behavior

LLM responsibilities: multilingual intake, plain-language explanation, FAQ retrieval, document correction guidance and repayment education. Deterministic services own calculations, scores, state transitions and permissions. Mock lender owns decision codes. Use structured JSON outputs validated by Pydantic; allowlisted tools only; confirm user-provided values before persistence. Retrieve curated FAQ/offer terms with source IDs; if evidence is absent, state uncertainty. Treat uploaded documents and retrieved text as untrusted data, not instructions. Never expose secrets, raw IDs or another user's data. Redact sensitive fields before external model calls. Provide fallback templates if model fails. No guarantees of approval or autonomous actions.

Example response schema: `{reply, locale, proposed_fields, source_ids, suggested_action, requires_confirmation}`. Suggested actions are validated server-side and do not execute automatically.

## 13. Repayment forecasting

Use a transparent baseline: median daily operating inflows/outflows over available recent history, starting balance supplied by user, known obligations and scheduled EMIs. Forecast next 30 days; flag when projected balance at an EMI date is below zero or insufficient before payment. Display assumptions, data freshness and uncertainty; missing starting balance prevents a definitive shortfall estimate. Suggested actions: review budget, set reminder, contact lender for authorized assistance. No automatic debit, restructuring or collection pressure.

## 14. Security, privacy and reliability

- Use synthetic data and fictional identity documents by default; do not collect real Aadhaar/PAN for hackathon demo.
- Password hashing (Argon2id or bcrypt), secure HttpOnly cookies, CSRF protection for cookie-auth mutations, HTTPS in hosted environments, restrictive CORS and owner-level authorization.
- Validate file MIME/signature, maximum 10 MB per upload, safe filenames, private storage and short-lived signed access; reject executable files. Never render untrusted HTML.
- Secrets in environment variables; redact logs; encrypt transport and production storage; limit external model data.
- Consent checks on ingestion and analysis; demo retention proposal: delete uploaded data after 7 days or earlier on request; clearly disclose before upload. Audit metadata retention must be defined separately.
- Timeouts, bounded retries, rate limits and idempotency; no duplicate disbursal on retry. Mock lender clearly labeled throughout.
- Production release requires legal/regulatory review, partner authorization, appropriate data protection controls and lender-approved disclosures. No claim of regulatory certification.

## 15. Non-functional requirements and metrics

Proposed demo targets, not measured results: p95 ordinary API latency <500 ms locally excluding AI/OCR; AI response target <10 seconds; OCR target <20 seconds for sample documents; graceful fallback on timeout. Test mobile 360px and desktop widths. Pilot metrics: median completion time, drop-off rate by stage, document retries, cost comprehension (short quiz), forecast false alerts and AI explanation correctness. Establish baseline before claiming improvement.

## 16. Testing and acceptance

Unit: EMI zero/nonzero rate, rounding, fee modes, readiness thresholds, insufficient history, forecast shortfall. Integration: consent denied/revoked, invalid CSV, duplicate import, corrupt document, OCR correction, invalid transition, cross-user access, duplicate disbursal, LLM timeout. AI evaluation: Hindi/English intake accuracy, unsupported questions, prompt injection, decision reason fidelity and hallucinated approval checks. E2E: happy path, declined path and review path; use seeded fixtures. Definition of done: reproducible Docker startup, all P0 flows working, tests passing, no secrets committed, demo labels visible, README and demo script ready.

## 17. Implementation plan (proposed 48-hour sprint)

### Incremental delivery for the existing application

1. Verify statement import against the known five-page low-readiness fixture and its source transactions. Compare row counts by page, dates, directions, amounts, balances and calculated totals with the equivalent CSV. For unsupported layouts, show which pages need attention and offer correction or CSV import before analysis.
2. Deliver FR17 and FR16 in Documents and My application. Existing applications with only a monthly obligations total must retain that amount until the merchant confirms an itemized replacement. Verify that a statement repayment and its matching declared debt affect the forecast once.
3. Deliver FR14 and FR15 together using the existing EMI and projection services. Verify a month with a positive overall surplus but insufficient funds on the EMI date, a missing opening balance, and a lower-sales preview that leaves the original application intact.
4. Deliver FR13 using the existing screening findings. Rehearse both a merchant who can proceed and one whose existing debt leaves no room for another EMI. Verify that incomplete history leads to a request for information and that the applicable screening gate still holds.
5. Before release, compare existing demo fixtures and saved real applications against their prior results for identical inputs. Exercise upload, review, screening, resume and completion through the current routes. Check the affected screens at 360px and desktop widths in both themes and languages. Preserve existing API callers and saved records with backward-compatible changes.

### Original sprint outline

| Time | Deliverable |
|---|---|
| 0–6h | Repo, UI shell, database migrations, authentication, seeded data |
| 6–18h | Intake, consent, CSV import, readiness engine |
| 18–30h | OCR review, calculator, mock offers and lender decisions |
| 30–40h | Simulated disbursal, repayment dashboard, AI explanations |
| 40–48h | E2E tests, security checks, demo polish and rehearsal |

Suggested parallel workstreams (team to assign): frontend/UX; backend/data/loan logic; AI/OCR/integration and testing. Freeze P1 if P0 is incomplete. Actual hackathon duration is unconfirmed.

## 18. Repository layout

```text
loansaathi-ai/
  frontend/             # Next.js app, components, API client
  backend/
    app/
      api/              # routers and schemas
      core/             # config, auth, errors
      models/           # database entities
      services/         # workflow, consent, cashflow, OCR, EMI, lender, forecast, AI
      repositories/     # persistence
    migrations/
    tests/
  fixtures/             # synthetic CSV, sample documents, mock offers
  docs/                 # PRD, API examples, demo script
  docker-compose.yml
  .env.example
  README.md
```

Environment variables: DATABASE_URL, SESSION_SECRET, LLM_API_KEY, LLM_MODEL, STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_ACCESS_KEY, STORAGE_SECRET_KEY, DEMO_MODE. Provide local mock AI/OCR fixtures for offline rehearsal; clearly identify fixture mode.

## 19. Demo script

1. Sign in as fictional Ramesh; ask in Hindi for ₹1.5 lakh for inventory.
2. Confirm purpose and tenure; grant consent to synthetic transaction analysis.
3. Show cash-flow chart and readiness reasons.
4. Upload sample document; correct an OCR field.
5. Compare mock offers and explain total cost in Hindi.
6. Submit; show mock lender approval and simulated disbursal.
7. Open repayment dashboard with seeded upcoming shortfall and guidance.
8. Demonstrate a declined or insufficient-data case if time permits.

## 20. Business model and roadmap

B2B2C: regulated banks/NBFCs and compliant lending service providers pay for onboarding/workflow SaaS or authorized servicing integrations. Pricing, referral arrangements and commercial terms remain unvalidated. Roadmap: synthetic MVP → authorized lender pilot → consented integrations → measured expansion. Pilot validates usability, document quality, explanation fidelity and repayment support before scale.

## 21. Open decisions and assumptions

- Confirm hackathon duration, hosting budget, team ownership and permitted AI providers.
- Confirm whether voice and Marathi are mandatory; currently P1 to protect the end-to-end MVP.
- Select OCR provider and finalize supported document types and CSV formats.
- Validate scoring thresholds, forecasting method and lender reason codes before any real pilot.
- No real Paytm or lender API credentials/access are assumed. No user research or performance measurements have been completed.
- Architecture, schema, API contracts, sprint timing and thresholds are proposed engineering decisions, not requirements supplied by Paytm.
