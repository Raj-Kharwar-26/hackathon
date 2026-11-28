# LoanSaathi AI — Technical Requirements Document (TRD)

| Attribute | Value |
|---|---|
| Team | Akatsuki — Raj Kharwar, Sainath Jawawdar, Aniket Bagul |
| Version | 1.0 — proposed implementation baseline |
| Date | 24 November 2026 |
| Parent specification | `prd.md` v1.0 (21 sections; FR01–FR12) |
| Audience | Frontend, backend, AI/data engineers, QA and hackathon reviewers |
| Status | Design specification; not implemented or benchmarked |

> **Scope boundary:** This is a synthetic-data lending journey demonstration, not a production lending or underwriting platform. No real Paytm access, bureau checks, money movement, actual lender approvals or contractual changes. An LLM must never independently calculate authoritative financial values, approve credit or execute application transitions. Real integrations require separate authorization, validation and review.

## 1. Architecture decisions and technical scope

This TRD expands the supplied PRD into engineering contracts. The PRD governs product behavior; this document specifies a proposed implementation. Resolve conflicts explicitly before coding. P0 is Hindi/English text intake, consent, CSV, indicative readiness, OCR review, mock offers, mock decision, simulated disbursal and repayment dashboard. Marathi, voice and notifications are P1. Real integrations are P2.

| ADR | Decision | Rationale / trade-off |
|---|---|---|
| ADR-01 | Modular FastAPI monolith | One deployment and database transaction boundary; split services only with measured need. |
| ADR-02 | PostgreSQL as system of record | Relational integrity and atomic transitions; JSONB only for variable extracted fields and snapshots. |
| ADR-03 | Private MinIO object storage | Store files outside database; object lifecycle needs reconciliation. |
| ADR-04 | Server-side sessions in PostgreSQL | Avoid JWT revocation complexity for this MVP; cookie/CSRF protections needed. |
| ADR-05 | Provider adapter + validated LLM outputs | Replaceable model; deterministic fallback and strict tool boundaries. |
| ADR-06 | Curated FAQ retrieval, optional pgvector | Small corpus can use PostgreSQL full-text / curated lookup; multilingual retrieval evaluated; embeddings optional. |
| ADR-07 | Durable PostgreSQL job queue for OCR/deletion | Separate worker process in same backend codebase; no Redis/Celery dependency. |
| ADR-08 | Integer paise, Decimal rates | Reproducible calculations and rounding; never float money. |
| ADR-09 | Same-origin proxy | Browser calls `/api/v1` through frontend origin; backend not exposed directly in hosted demo. |

## 2. Technology stack

Exact dependency versions must be selected in a compatibility-tested lockfile at initialization; these are technology choices, not claims of latest releases.

| Layer | Selected technology | Responsibility |
|---|---|---|
| Web | Next.js App Router, React, TypeScript | Responsive client, routes, server rendering where useful |
| Styling | Tailwind CSS, accessible component primitives, Lucide icons | Paytm-inspired light-only theme |
| Forms / fetching | React Hook Form + Zod; TanStack Query | Client validation, server state, polling |
| Charts | Recharts | Cash-flow and forecast visuals; tables as accessible alternatives |
| API | Python 3.12, FastAPI, Uvicorn, Pydantic v2 | Typed REST and OpenAPI |
| Persistence | SQLAlchemy 2.x, psycopg 3, Alembic | Models, DB access, migrations |
| Database | PostgreSQL 16 | Transactional store, session/job state, JSONB |
| Storage | MinIO, S3-compatible SDK | Private uploads and temporary artifacts |
| Authentication | Argon2id, random opaque session IDs | Passwords and revocable sessions |
| AI | LLM provider interface, structured outputs; optional pgvector | Intake, grounded explanation and FAQs |
| OCR | Tesseract with Hindi/English packs, Pillow, PDF renderer in isolated worker | Sample PDF/image extraction |
| Data | Python csv, Decimal, statistics | CSV validation, feature engineering and forecasts |
| Testing | pytest, HTTPX, PostgreSQL integration tests, Vitest, Playwright | Unit, integration, UI and E2E |
| Tooling | Ruff, mypy, ESLint, Prettier, GitHub Actions | Lint, types and CI |
| Runtime | Docker Compose, reverse proxy / Next.js rewrite | Reproducible local demo |

Use lockfiles (`uv.lock` or equivalent, `package-lock.json`) and pinned container image versions/digests after testing. No paid AI provider, cloud account or budget is assumed.

## 3. System architecture

```mermaid
flowchart TB
    U[Merchant browser] --> W[Next.js web / same-origin API proxy]
    W --> A[FastAPI routers: auth, applications, loans]
    A --> P[Authorization, CSRF, consent, validation]
    P --> S[Workflow and domain services]
    S --> I[AI orchestration and FAQ retrieval]
    S --> C[Cash-flow readiness]
    S --> E[EMI and offer calculator]
    S --> M[Mock lender adapter]
    S --> F[Repayment forecasting]
    S --> D[(PostgreSQL)]
    S --> O[(Private MinIO)]
    D --> J[OCR and deletion worker]
    J --> O
    I --> L[External LLM or fixture adapter]
    I --> D
```

Trust boundaries: browser is untrusted; API authenticates and authorizes every operation; files and retrieved text are untrusted; external LLM sees only allowlisted redacted payloads; object storage and PostgreSQL are internal. Lender adapter is synthetic. Worker credentials are restricted to required buckets/tables. In production a separate network and threat review is required.

### 3.1 Services and ownership

| Module | Public interface / responsibility |
|---|---|
| auth | register, authenticate, create/revoke session, load actor |
| workflow | transition(application, expected_version, action), enforce prerequisites |
| consent | grant, require_active(scope), revoke, enqueue deletion |
| intake | propose fields via AI; persist only explicit confirmation |
| transactions | parse, validate, deduplicate, commit batch, feature query |
| readiness | compute_features, calculate_band, build reason codes |
| documents | validate upload, enqueue OCR, review extracted fields |
| offers | generate fixture offers, calculate amortization, snapshot terms |
| lender | submit immutable offer/application snapshot, return mock reason codes |
| servicing | accept, simulate once, generate installments, forecast |
| ai | redact, retrieve, build prompt, validate response, fallback |
| audit | append minimal event metadata within business transaction |
| jobs | claim with lease, retry, cancel, cleanup, recover stale leases |

Routers call services, not raw SQL. Repositories implement persistence; domain calculation functions are pure and independently tested. Use synchronous SQLAlchemy sessions for ordinary DB operations; do not block the async event loop with synchronous OCR/provider work. External calls occur outside long-held DB locks; verify state/consent again before committing results.

## 4. Repository structure

```text
loansaathi-ai/
  prd.md
  trd.md
  README.md
  .env.example
  .gitignore
  docker-compose.yml
  frontend/
    app/
      (auth)/login/page.tsx
      (app)/dashboard/page.tsx
      (app)/applications/[id]/chat/page.tsx
      (app)/applications/[id]/consent/page.tsx
      (app)/applications/[id]/cashflow/page.tsx
      (app)/applications/[id]/documents/page.tsx
      (app)/applications/[id]/offers/page.tsx
      (app)/applications/[id]/decision/page.tsx
      (app)/loans/[id]/repayment/page.tsx
    components/{ui,chat,cashflow,documents,offers,repayment}/
    lib/{api,auth,format,validation,i18n}/
    messages/{en,hi}.json
    tests/
  backend/
    app/
      main.py
      api/v1/                 # routers and request/response schemas
      core/                   # config, auth, errors, logging, middleware
      db/                     # session, base, transaction helper
      models/                 # SQLAlchemy entities
      repositories/
      services/{workflow,consent,intake,transactions,readiness,documents,offers,lender,servicing,forecast,ai,audit,jobs}/
      adapters/{llm,ocr,storage,lender}/
      worker.py
    migrations/versions/
    tests/{unit,integration,ai_eval}/
    pyproject.toml
  fixtures/{transactions,documents,offers,faq,ai_eval}/
  docs/{api-examples,demo-script,adr}/
  .github/workflows/ci.yml
```

## 5. Database requirements

### 5.1 Conventions

UUID primary keys generated by application or PostgreSQL; UTC `timestamptz` for instants, `date` for financial calendar days, INR only; business dates evaluated in Asia/Kolkata. Money is `bigint` paise (nonnegative unless explicitly a balance); `numeric(9,6)` rates stored as decimal fractions (0.16 = 16%). All foreign keys indexed where used for joins. Use `NOT NULL`, checks, unique constraints and explicit deletions. Do not store password plaintext, raw session tokens, Aadhaar/PAN or full raw statements in chat/audit.

### 5.2 Entity relationships

```mermaid
erDiagram
 USERS ||--o{ SESSIONS : authenticates
 USERS ||--o{ APPLICATIONS : owns
 APPLICATIONS ||--o{ CONSENTS : grants
 APPLICATIONS ||--o{ TRANSACTION_IMPORTS : imports
 TRANSACTION_IMPORTS ||--o{ TRANSACTIONS : contains
 APPLICATIONS ||--o{ TRANSACTIONS : has
 APPLICATIONS ||--o{ READINESS_ASSESSMENTS : evaluates
 APPLICATIONS ||--o{ DOCUMENTS : uploads
 APPLICATIONS ||--o{ OFFERS : receives
 OFFERS ||--o{ DECISIONS : evaluated
 APPLICATIONS ||--o{ DECISIONS : records
 APPLICATIONS ||--o| LOANS : simulates
 OFFERS ||--o| LOANS : accepted
 LOANS ||--o{ INSTALLMENTS : schedules
 LOANS ||--o{ FORECASTS : predicts
 APPLICATIONS ||--o{ CHAT_MESSAGES : converses
 APPLICATIONS ||--o{ AUDIT_EVENTS : traces
 APPLICATIONS ||--o{ JOBS : queues
 USERS ||--o{ IDEMPOTENCY_KEYS : scopes
```

### 5.3 PostgreSQL reference DDL

The following is a proposed initial migration. Translate it to Alembic and test against a clean PostgreSQL instance. It includes the 13 core PRD tables plus session, import, job, idempotency and FAQ support tables. Application-level invariants listed afterward are mandatory; DDL alone is not sufficient.

```sql
CREATE TABLE users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text NOT NULL UNIQUE CHECK (email = lower(email)),
 password_hash text NOT NULL,
 locale text NOT NULL DEFAULT 'en' CHECK (locale IN ('en','hi','mr')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 token_hash text NOT NULL UNIQUE, csrf_hash text NOT NULL,
 expires_at timestamptz NOT NULL, revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE applications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 amount_paise bigint CHECK (amount_paise > 0), purpose text, business_type text,
 tenure_months int CHECK (tenure_months BETWEEN 1 AND 60),
 obligations_paise bigint CHECK (obligations_paise >= 0),
 state text NOT NULL DEFAULT 'DRAFT' CHECK (state IN
 ('DRAFT','CONSENTED','ANALYZED','DOCUMENTS_VERIFIED','OFFERS_READY','SUBMITTED','APPROVED','DECLINED','REVIEW_REQUIRED','ACCEPTED','DISBURSED_SIMULATED','SERVICING','CLOSED','CANCELLED')),
 version int NOT NULL DEFAULT 1 CHECK (version > 0),
 accepted_offer_id uuid, accepted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE consents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 scope text[] NOT NULL CHECK (cardinality(scope)>0), purpose text NOT NULL,
 notice_version text NOT NULL, granted_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL, revoked_at timestamptz,
 CHECK (expires_at > granted_at)
);
CREATE TABLE transaction_imports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 file_sha256 text NOT NULL, source text NOT NULL CHECK (source IN ('CSV','DEMO')),
 accepted_count int NOT NULL DEFAULT 0 CHECK (accepted_count>=0), rejected_count int NOT NULL DEFAULT 0 CHECK (rejected_count>=0),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(application_id,file_sha256), UNIQUE(id,application_id)
);
CREATE TABLE transactions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 import_id uuid NOT NULL, external_ref text NOT NULL, date date NOT NULL,
 direction text NOT NULL CHECK (direction IN ('CREDIT','DEBIT')),
 amount_paise bigint NOT NULL CHECK (amount_paise>0), category text NOT NULL,
 FOREIGN KEY(import_id,application_id) REFERENCES transaction_imports(id,application_id) ON DELETE CASCADE,
 UNIQUE(application_id,external_ref)
);
CREATE TABLE readiness_assessments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 features_json jsonb NOT NULL, score int CHECK(score BETWEEN 0 AND 100),
 band text NOT NULL CHECK(band IN ('STRONGER','NEEDS_REVIEW','LIMITED','INSUFFICIENT_DATA')),
 reasons_json jsonb NOT NULL, rule_version text NOT NULL, input_hash text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((score IS NULL) = (band='INSUFFICIENT_DATA')),
 UNIQUE(application_id,input_hash,rule_version)
);
CREATE TABLE documents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 type text NOT NULL, object_key text NOT NULL UNIQUE, mime_type text NOT NULL,
 size_bytes bigint NOT NULL CHECK(size_bytes BETWEEN 1 AND 10485760), sha256 text NOT NULL,
 status text NOT NULL CHECK(status IN ('UPLOADED','PROCESSING','REVIEW_REQUIRED','VERIFIED','FAILED','DELETED')),
 extracted_fields_json jsonb, confirmed_fields_json jsonb, confirmed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(application_id,type,sha256)
);
CREATE TABLE offers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 lender_label text NOT NULL, principal_paise bigint NOT NULL CHECK(principal_paise>0),
 annual_rate numeric(9,6) NOT NULL CHECK(annual_rate BETWEEN 0 AND 1),
 tenure int NOT NULL CHECK(tenure BETWEEN 1 AND 60), fee_paise bigint NOT NULL CHECK(fee_paise>=0),
 tax_paise bigint NOT NULL DEFAULT 0 CHECK(tax_paise>=0),
 fee_mode text NOT NULL CHECK(fee_mode IN ('SEPARATE','DEDUCTED')),
 emi_paise bigint NOT NULL CHECK(emi_paise>0), terms_version text NOT NULL,
 net_disbursal_paise bigint NOT NULL CHECK(net_disbursal_paise>0),
 total_installments_paise bigint NOT NULL, total_interest_paise bigint NOT NULL CHECK(total_interest_paise>=0),
 lender_apr numeric(9,6), calc_version text NOT NULL, expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(id,application_id),
 CHECK(total_installments_paise=principal_paise+total_interest_paise),
 CHECK(net_disbursal_paise=CASE WHEN fee_mode='DEDUCTED' THEN principal_paise-fee_paise-tax_paise ELSE principal_paise END)
);
ALTER TABLE applications ADD CONSTRAINT accepted_offer_same_application
 FOREIGN KEY(accepted_offer_id,id) REFERENCES offers(id,application_id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE decisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 offer_id uuid NOT NULL, status text NOT NULL CHECK(status IN ('APPROVED','DECLINED','REVIEW_REQUIRED')),
 reason_codes text[] NOT NULL, provider text NOT NULL CHECK(provider='MOCK'),
 policy_version text NOT NULL, submission_ref text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(offer_id,application_id) REFERENCES offers(id,application_id)
);
CREATE TABLE loans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL UNIQUE REFERENCES applications(id),
 offer_id uuid NOT NULL UNIQUE, simulated_disbursal_ref text NOT NULL UNIQUE,
 status text NOT NULL CHECK(status IN ('SIMULATED','SERVICING','CLOSED')),
 disbursed_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(offer_id,application_id) REFERENCES offers(id,application_id)
);
CREATE TABLE installments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), loan_id uuid NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
 installment_no int NOT NULL CHECK(installment_no>0), due_date date NOT NULL,
 principal_paise bigint NOT NULL CHECK(principal_paise>=0), interest_paise bigint NOT NULL CHECK(interest_paise>=0),
 status text NOT NULL DEFAULT 'UPCOMING' CHECK(status IN ('UPCOMING','PAID_SIMULATED','OVERDUE_SIMULATED')),
 UNIQUE(loan_id,installment_no)
);
CREATE TABLE forecasts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), loan_id uuid NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
 run_id uuid NOT NULL, forecast_date date NOT NULL, projected_balance_paise bigint NOT NULL,
 shortfall_paise bigint NOT NULL CHECK(shortfall_paise>=0), assumptions_json jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(loan_id,run_id,forecast_date)
);
CREATE TABLE chat_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('USER','ASSISTANT')), redacted_content text NOT NULL,
 locale text NOT NULL CHECK(locale IN ('en','hi','mr')), source_ids text[] NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
 application_id uuid REFERENCES applications(id) ON DELETE SET NULL,
 event_type text NOT NULL, metadata_json jsonb NOT NULL DEFAULT '{}',
 request_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('OCR','DELETE_DATA')), target_id uuid,
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','RUNNING','DONE','FAILED','CANCELLED')),
 attempts int NOT NULL DEFAULT 0, available_at timestamptz NOT NULL DEFAULT now(),
 lease_until timestamptz, lease_token uuid, error_code text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE idempotency_keys (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 route text NOT NULL, key text NOT NULL, request_hash text NOT NULL,
 status_code int, response_json jsonb, created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL, PRIMARY KEY(user_id,route,key)
);
CREATE TABLE faq_entries (
 id text PRIMARY KEY, locale text NOT NULL CHECK(locale IN ('en','hi','mr')),
 title text NOT NULL, body text NOT NULL, source_label text NOT NULL,
 revision text NOT NULL, active boolean NOT NULL DEFAULT true
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE INDEX applications_owner_idx ON applications(user_id,updated_at DESC);
CREATE INDEX consents_app_idx ON consents(application_id,expires_at DESC);
CREATE INDEX transactions_app_date_idx ON transactions(application_id,date);
CREATE INDEX readiness_app_idx ON readiness_assessments(application_id,created_at DESC);
CREATE INDEX documents_app_idx ON documents(application_id,status);
CREATE INDEX offers_app_idx ON offers(application_id,expires_at);
CREATE INDEX decisions_app_idx ON decisions(application_id,created_at DESC);
CREATE INDEX installments_due_idx ON installments(loan_id,due_date);
CREATE INDEX forecasts_run_idx ON forecasts(loan_id,created_at DESC);
CREATE INDEX chat_app_idx ON chat_messages(application_id,created_at);
CREATE INDEX audit_app_idx ON audit_events(application_id,created_at);
CREATE INDEX jobs_claim_idx ON jobs(status,available_at);
CREATE INDEX imports_app_idx ON transaction_imports(application_id);
CREATE INDEX idempotency_expiry_idx ON idempotency_keys(expires_at);
```

### 5.4 Invariants and lifecycle

- Owner scope: join every child record through `applications.user_id`; a UUID is not authorization. Cross-application references enforced by composite FK where shown; verify any polymorphic job target in service.
- One accepted offer, one simulated loan and one schedule per application. Only an approved, unexpired, matching terms snapshot can be accepted. Use `SELECT ... FOR UPDATE` on application and version checking. Insert loan, installments, state and audit in one transaction.
- Offers immutable after creation; intake edits before submission invalidate derived readiness/offers and return workflow to appropriate earlier stage. Do not edit a submitted snapshot.
- Consent check at request start and result commit. Revocation atomically invalidates grants, cancels pending processing and schedules cleanup. Block new processing immediately, regardless of cleanup success. Preserve only minimum permitted servicing records; synthetic demo retention proposed below.
- Keep money totals consistent; verify sums across installments; scores and bands match rule version. All optional numeric inputs absent are null, not fabricated zero.
- Idempotency scope includes concrete resource path and method; store canonical request hash. Same key/different payload returns 409. Completed responses replay; in-progress conflicting requests return retryable 409. Never store raw files or sensitive content in replay payloads. Persistent business uniqueness protects after key expiry.
- Migration strategy: initial schema, reference fixtures, then versioned additive changes. Run `alembic upgrade head` as one release task, not every replica. Test upgrade/downgrade in disposable DB; do not drop financial data in normal release.

## 6. Workflow state machine

```mermaid
stateDiagram-v2
 [*] --> DRAFT
 DRAFT --> CONSENTED
 CONSENTED --> ANALYZED
 ANALYZED --> DOCUMENTS_VERIFIED
 DOCUMENTS_VERIFIED --> OFFERS_READY
 OFFERS_READY --> SUBMITTED
 SUBMITTED --> APPROVED
 SUBMITTED --> DECLINED
 SUBMITTED --> REVIEW_REQUIRED
 APPROVED --> ACCEPTED
 ACCEPTED --> DISBURSED_SIMULATED
 DISBURSED_SIMULATED --> SERVICING
 SERVICING --> CLOSED
 DRAFT --> CANCELLED
```

| Action | From | To | Guards |
|---|---|---|---|
| grant consent | DRAFT | CONSENTED | required intake confirmed; explicit valid consent |
| assess | CONSENTED / ANALYZED | ANALYZED | active scope, valid import; insufficient data stays CONSENTED |
| verify docs | ANALYZED | DOCUMENTS_VERIFIED | required sample types confirmed; OCR never auto-verifies |
| generate offers | DOCUMENTS_VERIFIED | OFFERS_READY | readiness snapshot, verified docs, deterministic calculator |
| submit | OFFERS_READY | SUBMITTED | chosen valid offer, confirmation, active consent |
| mock result | SUBMITTED | APPROVED / DECLINED / REVIEW_REQUIRED | matching immutable submission; mock provider |
| accept | APPROVED | ACCEPTED | same approved offer, valid expiry and terms version |
| simulate | ACCEPTED | DISBURSED_SIMULATED | atomic loan creation; idempotent |
| start servicing | DISBURSED_SIMULATED | SERVICING | schedule available |
| close | SERVICING | CLOSED | all demo installments settled (future simulation control) |
| cancel | any pre-acceptance nonterminal state | CANCELLED | explicit user action; no accepted loan |

Terminal declined/review cases show reason or review status; no automatic retry/approval. For demo, a fresh application is the supported retry path. Consent status is orthogonal to state: revocation does not pretend to undo a prior accepted contract. Disable processing and show status. On pre-submission data edits invalidate derived outputs and reset to DRAFT or CONSENTED depending on consent validity. These refinements are proposed extensions to PRD §5.

## 7. REST API specification

Base `/api/v1`, JSON UTF-8, OpenAPI generated by FastAPI. Browser uses HttpOnly cookie; mutation requests include CSRF header and `Idempotency-Key` for retryable writes, `expected_version` for workflow transitions. Use UUID strings, ISO dates, UTC timestamps, integer paise, decimal rate strings. Lists support cursor pagination (`limit` default 20, max 100); no unbounded exports. Resource-not-owned returns 404 to prevent enumeration; 403 for known permission/consent failure. This refines PRD §9. Validation errors use 400 via handler (rather than default FastAPI 422).

### 7.1 Endpoint inventory

| Method / path (relative to base) | Request / query | Success | Conditions |
|---|---|---|---|
| POST /auth/register | email, password, locale | 201 user | normalized email, unique |
| POST /auth/login | email, password | 200 user + cookie | generic failure |
| POST /auth/logout | CSRF | 204 | revoke session |
| GET /auth/me | — | 200 user, csrf_token | active session |
| GET /applications | cursor, limit | 200 list | owner |
| POST /applications | optional amount_paise, purpose, tenure_months | 201 application | owner |
| GET /applications/{id} | — | 200 application | owner |
| PATCH /applications/{id}/intake | confirmed fields, expected_version | 200 application | pre-submit only |
| GET /applications/{id}/chat | cursor, limit | 200 messages | owner |
| POST /applications/{id}/chat | message, locale | 200 assistant reply | redacted input, scoped context |
| POST /applications/{id}/consents | scope, purpose, notice_version, expected_version | 201 consent | explicit confirmation |
| GET /applications/{id}/consents | — | 200 grant status | owner |
| DELETE /applications/{id}/consents/{cid} | — | 202 deletion job | owner, revoke immediately |
| POST /applications/{id}/transactions/import | multipart CSV or demo fixture selector | 201 import summary | transactions scope |
| GET /applications/{id}/transactions | cursor, limit | 200 rows | active scope |
| POST /applications/{id}/readiness | expected_version | 200 assessment | valid inputs, active scope |
| GET /applications/{id}/readiness | — | 200 latest assessment | active scope |
| POST /applications/{id}/documents | multipart file, type | 202 document/job | documents scope |
| GET /applications/{id}/documents | — | 200 statuses | active scope |
| PATCH /applications/{id}/documents/{did} | confirmed_fields, expected_version | 200 document | REVIEW_REQUIRED |
| POST /applications/{id}/offers | expected_version | 201 offers | verified docs |
| GET /applications/{id}/offers | — | 200 offer snapshots | owner, applicable scope |
| POST /applications/{id}/submit | offer_id, expected_version | 200 mock decision | OFFERS_READY |
| POST /applications/{id}/accept | offer_id, terms_version, expected_version | 200 application | APPROVED |
| POST /applications/{id}/simulate-disbursal | expected_version | 201 loan | ACCEPTED; replay existing loan |
| POST /applications/{id}/cancel | expected_version | 200 application | pre-acceptance |
| GET /loans/{id}/schedule | — | 200 schedule | owner |
| POST /loans/{id}/forecast | starting_balance_paise, as_of_date | 201 forecast | active forecast consent |
| GET /loans/{id}/forecast | — | 200 latest forecast | active scope |
| GET /jobs/{id} | — | 200 status | owner through app |
| GET /health/live | — | 200 | process alive |
| GET /health/ready | — | 200 / 503 | DB and required storage ready |

GET routes never create offers or calculate persistent forecasts; POST generation endpoints are an explicit refinement of the PRD. Demo fixture selectors must be allowlisted, not arbitrary paths. Submit may return 202/SUBMITTED if mock response is delayed; status obtained from application GET; no external real lender call.

### 7.2 Example payloads

```json
{
  "amount_paise": 15000000,
  "purpose": "INVENTORY",
  "business_type": "KIRANA",
  "tenure_months": 12,
  "obligations_paise": 200000,
  "expected_version": 1
}
```

`PATCH /applications/{id}/intake`: explicit confirmation of proposed fields. `obligations_paise` represents monthly existing debt payments. Input range for demo amount proposed ₹1,000–₹500,000; tenure 1–60 months; enforce in Pydantic and UI. Do not confuse zero obligations with unknown obligations.

```json
{
  "scope": ["TRANSACTION_ANALYSIS", "DOCUMENT_PROCESSING", "REPAYMENT_FORECAST"],
  "purpose": "DEMO_LENDING_JOURNEY",
  "notice_version": "demo-consent-v1",
  "expected_version": 2
}
```

Scopes are individually selectable; external AI use on financial summaries is a separate optional `AI_FINANCIAL_SUMMARY` scope. Refusal of optional AI scope uses deterministic local explanation. Default expiry seven days from grant; user may withdraw sooner. Server fixes purpose, expiry and notice content; reject unsupported scope values.

```json
{
  "code": "INVALID_STATE",
  "message": "Confirm the required documents before generating offers.",
  "request_id": "req-demo-001",
  "field_errors": []
}
```

Status codes: 400 invalid input, 401 session missing/expired, 403 insufficient consent, 404 missing/foreign object, 409 conflict/stale version/duplicate key mismatch, 413 oversized upload, 415 unsupported content, 429 rate limit (`Retry-After`), 503 unavailable dependency. Errors never reveal stack traces or sensitive values.

## 8. Cash-flow ingestion and readiness engine

### 8.1 Input and validation

```csv
transaction_id,date,direction,amount_inr,category
T001,2026-08-01,CREDIT,4500.00,SALES
T002,2026-08-01,DEBIT,2100.00,INVENTORY
T003,2026-08-02,DEBIT,500.00,UTILITIES
```

Sample rows only; seeded fixture spans at least 90 days. UTF-8 CSV, exact required headers, 10 MiB and proposed 50,000-row maximum, ISO date not future, amount positive with <=2 decimal places, INR only. Categorization enum `SALES, INVENTORY, RENT, UTILITIES, PAYROLL, OTHER_OPERATING, DEBT_PAYMENT, TRANSFER, REVERSAL, UNKNOWN, OTHER_NONOPERATING`; invalid categories mapped to UNKNOWN with warning only if user confirms. No executable spreadsheet formulas in text fields/exports. File hash and external reference deduplicate; conflicting same-ID different values fail with actionable error. For MVP use atomic import: invalid rows reject batch with bounded row errors, preview before confirm; exact duplicates skipped. Do not use filename as identity.

### 8.2 Features

Use three or more complete calendar months within history spanning at least 90 days (proposed stricter coverage requirement; seed four months). Zero-transaction days included for complete observation periods; distinguish missing coverage. `operating_inflow` = sales and verified other operating credits; `operating_outflow` = operating debits excluding debt, transfers and reversals. Unknown categories disclosed; if material ambiguity (proposed >10% of absolute volume), return insufficient data instead of guessing. Median monthly pre-debt surplus = median(inflow - outflow). CV = population standard deviation of monthly operating inflow / mean inflow. Positive surplus ratio = count(surplus >0) / complete months. Coverage = median surplus / (existing monthly obligations + proposed EMI). If denominator <=0, zero mean, missing inputs or inadequate history, no score. Seasonality displayed qualitatively; three months cannot establish annual seasonality.

| Feature | Points (PRD §10) |
|---|---|
| Coverage >=1.5 / >=1.0 / otherwise | 40 / 20 / 0 |
| Inflow CV <=0.2 / <=0.5 / otherwise | 30 / 15 / 0 |
| Positive surplus ratio >=0.8 / >=0.5 / otherwise | 30 / 15 / 0 |

Bands: 75–100 STRONGER, 45–74 NEEDS_REVIEW, 0–44 LIMITED. `INSUFFICIENT_DATA` has null score. Proposed reference EMI uses a clearly labeled fixture rate (16% nominal) and requested tenure; recompute after intake changes. Return feature values, reasons, period, missing data and `rule_version=demo-v1`. No score is a probability or lender eligibility guarantee. No protected attributes or deliberately selected proxies; not validated for real credit decisions.

## 9. Financial calculation and mock lending

### 9.1 Deterministic EMI contract

```python
from decimal import Decimal, ROUND_HALF_UP

CENT = Decimal('0.01')
def q_inr(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)

def emi_inr(principal: Decimal, annual_rate: Decimal, n: int) -> Decimal:
    if principal <= 0 or annual_rate < 0 or n <= 0:
        raise ValueError('invalid loan terms')
    r = annual_rate / Decimal(12)
    if r == 0:
        return q_inr(principal / n)
    factor = (1 + r) ** n
    return q_inr(principal * r * factor / (factor - 1))
```

Domain service converts paise to Decimal INR, computes monthly interest on remaining principal, rounds half-up to paise, sets principal component to payment minus interest; final installment equals remaining principal plus final interest. Reject negative amortization/invalid fee or premature zero balance for configured ranges; test tiny values. Due date uses monthly anniversary of disbursal, clamped to last day of short months using original anchor day (Jan 31 → Feb end → Mar 31). This is a demo convention, not a lender contract.

- `total_installments = sum(principal_component + interest_component)`; `total_interest = total_installments - principal`.
- Separate fee: net disbursal = principal; gross borrower payments = installments + fee + tax.
- Deducted fee: net disbursal = principal - fee - tax; gross borrower payments = installments. Effective financing cost = gross payments - net disbursal in either mode.
- Show principal, nominal annual rate, term, monthly EMI (final adjustment note), fee, tax, net disbursal, total installments, total borrower payments and financing cost. Do not calculate or mislabel lender APR; display only lender-provided APR if present.
- Demo fixture ₹150,000, 16%, 12 months, ₹3,000 separate fee, no tax configured. Use calculated values (not slide estimates). All offers are fictional, not market quotes.

### 9.2 Mock lender adapter

```python
class MockLenderAdapter:
    def submit(self, application_snapshot, offer_snapshot, submission_ref):
        """Return deterministic demo status, reason_codes, policy_version and provider."""
        ...
```

Fixture cases: approved (`DEMO_REQUIREMENTS_MET`), declined (`DEMO_COVERAGE_BELOW_POLICY`), review (`DEMO_MANUAL_REVIEW_REQUIRED`). Map fixture attributes to outcomes deterministically and label clearly. Do not infer real policy from readiness band. Store snapshot IDs/hash and policy version; lender response exclusively owns status. AI only translates allowlisted reasons and cannot invent reasons or reverse a result. No payment gateway or bank API. Disbursal reference prefix `SIM-`; UI always shows simulated.

## 10. AI orchestration and RAG

```mermaid
sequenceDiagram
 participant U as User
 participant A as FastAPI
 participant S as AI orchestrator
 participant D as Domain services
 participant R as FAQ repository
 participant L as LLM adapter
 U->>A: chat message + locale
 A->>A: authenticate, ownership, consent
 A->>S: redacted input and stage
 S->>D: read authoritative summaries if allowed
 S->>R: retrieve curated FAQ snippets
 S->>L: structured context and output schema
 L-->>S: candidate JSON
 S->>S: validate fields, source IDs, intent
 S-->>A: safe reply or deterministic fallback
 A-->>U: reply and proposed fields
 U->>A: explicitly confirm intake via PATCH
```

### 10.1 Response contract

```json
{
  "reply": "I can help you explore a simulated loan for your shop.",
  "locale": "en",
  "proposed_fields": {"amount_paise": 15000000, "purpose": "INVENTORY"},
  "source_ids": ["FAQ-DEMO-001"],
  "suggested_action": "CONFIRM_INTAKE",
  "requires_confirmation": true
}
```

Pydantic forbids extra fields. `proposed_fields` allowlist matches intake schema; `suggested_action` enum `CONFIRM_INTAKE, OPEN_CONSENT, REVIEW_DOCUMENT, VIEW_OFFERS, VIEW_SCHEDULE, CONTACT_LENDER, NONE`. No arbitrary URLs, commands, SQL or mutation tools. Validate source IDs against actual retrieved set; if invalid, fallback. Numeric summaries displayed from server DTOs, not generated prose; for decision/cost/forecast use localized deterministic templates populated with authoritative values. Generative guidance is optional explanatory text and must not override facts. Never send raw documents, statement rows, email, session tokens or identity numbers to provider. Restrict context to current application, recent redacted messages and consented aggregates. Treat FAQ and uploads as data, never system instructions.

### 10.2 Retrieval and provider handling

Curated FAQ corpus: demo eligibility vs approval, fees, EMI, consent, document review, forecast uncertainty and lender contact. IDs, locale, revision, source label and active status stored in FAQ table. Seed Hindi and English authored variants; keyword/full-text plus intent tags via deterministic mapping first; optional embedding retrieval only if tested. Return at most 4 passages with IDs; no arbitrary internet retrieval. Model API key server-side. Set proposed max input/output and timeout (8s provider, one bounded retry within request budget, fallback if exhausted). Record model identifier, prompt version, latency and validation outcome without prompt content. Fixture adapter deterministic offline, visible UI label. Test prompt injection in OCR text and chat, fabricated sources and loan guarantees.

## 11. Document AI pipeline

P0 fictional identity/business proof samples only. Proposed required types `DEMO_IDENTITY` and `DEMO_BUSINESS_PROOF`; no real PAN/Aadhaar. Accept PDF, PNG, JPEG up to 10 MiB, maximum 5 PDF pages and decoded pixel limit 20 MP/page. Validate magic bytes, MIME, extension, page count, corruption, encrypted PDFs; reject archive/executable. Store random object key, never client path. Keep private; serve through authorized API or short-lived signed URLs (<=60s). Isolated worker has resource/time limits, no shell interpolation, no network access for local OCR task; scan files if scanner available, otherwise restrict demo to known synthetic files and disclose missing malware scanning.

Pipeline: upload → signature validation → private object → document row + durable OCR job → worker extracts text and confidence → normalized allowlisted fields → REVIEW_REQUIRED → user edits/confirms → VERIFIED. Image quality warnings: blurry/low contrast/unreadable, based on heuristic; no authenticity claim. Confidence is extraction quality, not identity verification. Store only fields needed (fictional name/business, reference token if necessary); avoid raw OCR text persistence. OCR failure offers retry or manual entry of sample fields; manual review is explicitly labeled. P0 cannot auto-verify documents. Poll document/job state every 2 seconds with backoff; stop at terminal state.

Jobs claim `FOR UPDATE SKIP LOCKED`; set lease token/expiry in transaction then process outside lock. Retry transient failures max 2 retries with backoff; permanent invalid file fails. Commit only if lease matches, document still active and consent valid. Clean orphan objects by reconciliation and expire temporary uploads. Deletion job must remain retryable until storage cleanup confirmed.

## 12. Repayment forecasting

Inputs: recent consented categorized transaction history, as-of date, user-confirmed starting balance (may be negative if explicitly supplied), known obligations and contractual demo installment schedule. Need at least 30 days of usable recent history (proposed); calculate median daily operating credits/debits including days with zero activity. Baseline 30 calendar days, as-of balance is end-of-day; start forecast next day. Apply operating net flows, scheduled known obligations and unpaid demo installments once on due date. Do not double count debt or historic transfers. Known obligations without due dates must be shown as assumption (e.g. reserve monthly total on first forecast day) rather than invented dates; user can confirm assumptions.

`balance[d] = balance[d-1] + median_inflow - median_outflow - known_debt_due[d] - emi_due[d]`.

On EMI day, available funds before EMI = prior balance + projected net flow minus other obligations. `shortfall = max(0, emi_due - available_before_emi)` on EMI dates; non-EMI shortfall field zero and negative balances separately flagged. Show forecast dates, assumptions, data freshness, scheduled obligations and uncertainty. No definitive result without starting balance or sufficient history. No automatic debit, repayment date changes, restructuring or pressure. Actions: budget review, reminder and lender-authorized support information. This is a deterministic projection, not a trained prediction model.

## 13. Frontend requirements and design system

| Route | Required UI and behavior |
|---|---|
| /login | sign-in/register, language, demo disclaimer |
| /dashboard | list/resume application, stepper, no empty dead ends |
| /applications/[id]/chat | localized text, proposed-field confirmation, fallback |
| /applications/[id]/consent | scoped consent, expiry, decline/revoke, processing status |
| /applications/[id]/cashflow | upload preview, row errors, charts, score explanation |
| /applications/[id]/documents | upload progress, confidence, edit/review, retry |
| /applications/[id]/offers | compare identical cost fields, calculator, assumptions |
| /applications/[id]/decision | mock status, authoritative reason, accept or next steps |
| /loans/[id]/repayment | installment timeline, forecast, shortfall, guidance |

Light-only theme: white #FFFFFF, ice blue #EAF5FA, cyan #00B9E8 accents, deep blue #007CA8 (verify contrast), navy #09223D text. No dark-mode toggle for MVP. Cyan not used for small text on white without contrast check. Responsive 360px+; keyboard navigation, labels, focus indicators, live status for uploads, error summary; never rely on color alone. INR formatting with `Intl.NumberFormat('en-IN'/'hi-IN')`; calculations remain server-side. Hindi translations reviewed for financial clarity. Avoid storing financial state or session tokens in localStorage. Disable actions while mutating; retry with same idempotency key; refresh on stale version. Show loading/error/empty states and demo label on every offer/decision/loan screen.

## 14. Security, privacy and threat model

| Threat | Required mitigation / verification |
|---|---|
| Account takeover | Argon2id password hash (benchmark parameters), min 12 characters, generic login errors, login throttling, session rotation on login |
| IDOR / cross-user reads | Owner-scoped joins on every endpoint and job; integration tests with two users |
| CSRF / session theft | 256-bit random opaque token, store SHA-256 token hash, HttpOnly Secure SameSite=Lax cookies in HTTPS; CSRF token checked on mutations; Origin allowlist |
| SQL injection / XSS | Parameterized SQLAlchemy queries; React escaping; no raw HTML from model; CSP, nosniff, frame restrictions |
| Upload abuse | Limits on request bytes, page/pixel counts, allowed file signatures, isolated OCR, private bucket, cleanup |
| Prompt injection | Untrusted-content delimiters, schema validation, read-only allowlisted tools, authoritative templated decisions |
| Consent race | Recheck grant under same transaction as result persistence; block immediately after revocation |
| Duplicate money-like events | Idempotency records plus unique application loan constraint, atomic transition |
| Secret exposure | Environment injection; no real credentials in fixtures or client bundle; CI secret scanning |
| Resource exhaustion | Rate/size/token limits, bounded jobs/retries, concurrency caps, query pagination |

Session expiry proposal: 24 hours absolute, revoke at logout; store session token only in secure cookie. Local HTTP permits Secure=false only under explicit localhost development configuration. CSRF token generated independently, returned through authenticated `/auth/me`, compared by hash; login/register protected by Origin checking. Restrict CORS to configured origin if needed; no wildcard with credentials. Example limits (tune after testing): login 5 attempts/min/account and IP, chat 10/min/user, uploads 5/min/user, general 60/min/user. In MVP single API instance in-memory throttling acceptable only for demo; production needs shared limits and robust abuse controls. Never log cookies, request bodies, documents or provider prompts.

### 14.1 Data handling and retention

Data categories: account credentials (hashed password), synthetic transactions, sample documents, derived features, chat (redacted), session metadata, audit metadata. Show explicit notice before ingestion. Delete uploaded data and derived transaction/document/forecast data within proposed seven-day demo retention window or earlier on request; cancel processing, purge raw objects and derived records, clear sensitive caches/idempotency payloads, reconcile storage. Revoke related access immediately. Keep minimal synthetic loan records only as required to display demo state until reset; revoke consented processing and restrict retained records. Proposed non-content audit retention 30 days; document rationale and delete afterward. Account reset/delete must handle FK ordering and accepted-offer references in transaction; do not silently retain identifiable content. Any real-data retention policy requires separate approval. Backups for demo use synthetic data only; production encryption at rest, key management and backup deletion semantics are out of scope. Do not claim regulatory certification.

## 15. Deployment, configuration and operations

### 15.1 Local service topology

| Compose service | Container purpose | Network exposure |
|---|---|---|
| web | Next.js production build | localhost:3000 or HTTPS reverse proxy |
| api | Uvicorn/FastAPI | internal port 8000; optional localhost-only dev mapping |
| worker | Python job runner | internal only |
| db | PostgreSQL | internal 5432, named volume |
| storage | MinIO | internal 9000, named volume; console not public |
| migrate | one-shot Alembic upgrade | internal |
| storage-init | create private bucket, scoped credentials | internal |

Startup sequence: database/storage healthy → migration and bucket initialization succeed → API/worker/web start. API readiness verifies DB and required storage; external LLM failure degrades to fallback rather than stopping API. Use non-root app containers, health checks, CPU/memory limits for OCR and named volumes. Frontend production reverse proxy forwards cookies/CSRF; no API secrets in NEXT_PUBLIC variables. Use HTTPS for remote demo; do not expose DB/MinIO directly. Proposed deployment is local Docker Compose; no cloud vendor committed. On release build immutable images, run migration once, deploy API/worker/web, smoke test; roll back compatible image versions if needed. Never use destructive migrations as routine rollback.

### 15.2 `.env.example` contract

```dotenv
APP_ENV=development
DEMO_MODE=true
APP_ORIGIN=http://localhost:3000
DATABASE_URL=postgresql+psycopg://loansaathi:CHANGE_ME@db:5432/loansaathi
SESSION_SECRET=CHANGE_ME_RANDOM
SESSION_TTL_SECONDS=86400
COOKIE_SECURE=false
LLM_PROVIDER=fixture
LLM_API_KEY=
LLM_MODEL=
LLM_TIMEOUT_SECONDS=8
OCR_PROVIDER=tesseract
STORAGE_ENDPOINT=http://storage:9000
STORAGE_BUCKET=loansaathi-private
STORAGE_ACCESS_KEY=CHANGE_ME
STORAGE_SECRET_KEY=CHANGE_ME
UPLOAD_MAX_BYTES=10485760
DEMO_RETENTION_DAYS=7
AUDIT_RETENTION_DAYS=30
LOG_LEVEL=INFO
INTERNAL_API_URL=http://api:8000
```

Placeholders must be replaced locally; production rejects defaults, insecure cookies and debug logging. Use `.env` ignored by Git. Database/storage bootstrap credentials separately injected by Compose. Fixture mode clearly labeled; provider keys optional in fixture mode. `SESSION_SECRET` used for server signing where needed, never substitute for random session token. Validate config at process startup.

### 15.3 Developer commands (target README contract)

```bash
cp .env.example .env
# edit local secrets and provider settings
docker compose build
docker compose up -d db storage
docker compose run --rm storage-init
docker compose run --rm migrate
docker compose up -d api worker web
# once fixture seeding command has been implemented:
docker compose exec api python -m app.seed_demo
# run tests via dedicated test database and service configuration
```

These are target commands to implement, not an existing repository. README must document prerequisites, configuration, reset, health endpoints, troubleshooting and fixture credentials generation. Do not reset volumes outside explicit disposable demo reset command. CI: backend lint/types/unit, migration + integration against PostgreSQL, frontend lint/types/unit/build, Playwright with fixture services, dependency and secret scan. No live provider secrets required for CI.

## 16. Observability, resilience and performance

Structured JSON logs: timestamp, severity, service, request ID, route template, status, latency, anonymized event type; no PII or financial payloads. Propagate request ID to job metadata where appropriate. Audit events for consent grant/revoke, imports, readiness rule version/input hash, OCR review, offer calculation version, mock submission/result, acceptance, simulated disbursal, forecast run, cleanup. Allowlist audit keys, immutable in normal application role; restrict access. Audit is not a raw request log.

Metrics: request count/error/latency, DB query duration, OCR queue age/job failures, LLM latency/fallback/validation rate, readiness insufficient-data rate, state conflict rate, duplicate prevention, cleanup failures. Proposed local targets inherited from PRD: ordinary p95 API <500 ms excluding OCR/AI, AI response <10 s, OCR sample <20 s. Measure with documented machine, dataset and sample count; no performance claim until tested. Provider timeouts and bounded retries only for transient errors; never retry unprotected state mutations. Worker lease recovery; retry UI polls with jitter/backoff; show degraded status. Index query plans for per-application date and state lists. No production SLA or concurrency guarantee.

## 17. Verification and test plan

| ID | PRD trace | Required test / acceptance |
|---|---|---|
| T01 | FR01 | Register/login/logout/resume; cross-user child IDs return 404 |
| T02 | FR02 | English/Hindi structured intake; unconfirmed proposal does not persist; malformed LLM JSON falls back |
| T03 | FR03 | Declined/expired/revoked scope blocks analysis; revoke during worker run prevents result commit |
| T04 | FR04 | Valid CSV, duplicate replay, conflicting IDs, malformed date/amount, oversized file, missing header |
| T05 | FR05 | Coverage/CV/positive ratios at thresholds; insufficient history, unknown category, zero inflow; reproducible score |
| T06 | FR06 | Valid samples, corrupt PDF, wrong magic bytes, oversized image, OCR timeout, manual correction, no auto-verification |
| T07 | FR07 | Zero/nonzero rate; round-half-up; final reconciliation; separate/deducted fee; net disbursal positive; terms expiry |
| T08 | FR08 | All three mock outcomes; reason fidelity; injection cannot fabricate approval; mismatched offer rejected |
| T09 | FR09 | Two parallel disbursal requests create exactly one loan/schedule; replay same key; different payload 409 |
| T10 | FR10 | Missing balance, shortfall, no shortfall, calendar month-end, no double-counted EMI, consent revoked |
| T11 | FR11 | Audit event atomic with successful transition; no raw sensitive fields; cleanup and audit retention |
| T12 | FR12 (P1) | Voice transcript review and Marathi switching if implemented; otherwise mark deferred |

Unit tests use golden expected calculations independently derived from Decimal/reference formulas. Integration uses real PostgreSQL (not SQLite) to exercise locks, checks, FK and JSONB; object storage test container; fake LLM/OCR adapters. E2E Playwright runs synthetic Ramesh happy path, declined path, review-required path and insufficient-data path; assert visible simulation labels. AI evaluation fixture set proposal: 30 bilingual cases covering intake extraction, FAQ grounding, unsupported questions, safety/injection and reason fidelity. Track exact field match, reason fidelity, valid source IDs and unsafe-approval count; zero autonomous approvals required; report measured results, not invented scores. Accessibility check keyboard flow, contrast, mobile 360px/desktop. Test data cleanup and failed-job retry. Manual smoke test before judging.

## 18. Delivery phases and team interfaces

| Sprint window (proposed) | Backend/data | Frontend | AI/OCR/QA |
|---|---|---|---|
| 0–6 h | DB migration, auth, app model | Light theme shell, login, dashboard | Fixture corpus, CSV and sample docs, CI |
| 6–18 h | Intake/consent/import/readiness | Chat, consent, cash-flow charts | Structured AI adapter, scoring tests |
| 18–30 h | Offers, workflow, mock lender | Documents, comparison, decision screens | OCR worker, extraction tests, E2E |
| 30–40 h | Simulated loan/schedule/forecast | Repayment dashboard | Explanation templates, failure cases |
| 40–48 h | Integration, cleanup, hardening | UX/accessibility polish | Regression, demo rehearsal |

Suggested ownership (not agreed assignments): Raj Kharwar — backend/AI orchestration and lending logic; Sainath Jawawdar — frontend/UX; Aniket Bagul — OCR/data integrations and QA. Contract-first: publish OpenAPI and shared fixture JSON before UI integration; mock frontend against stable response shapes. PRs require review, tests, migration notes if applicable. Freeze P1 before cutting P0; if live AI fails, use clearly labeled fixture fallback rather than omit end-to-end flow.

## 19. Definition of done and release gates

- Fresh clone can build and start on documented local environment; migrations and seeding reproducible.
- FR01–FR11 pass end-to-end; all money and status values sourced from deterministic services and mock lender.
- No cross-user access, unauthorized processing, duplicate loans or LLM-led approvals in tests.
- All screens use consistent light theme and visibly disclose synthetic/mock status.
- API docs, ERD, fixture data, runbook, demo script and known limitations delivered; no committed secrets.
- Performance and AI evaluation measured honestly; any failed test or unsupported feature documented before demo.
- Production gate explicitly separate: authorized partner APIs, validated underwriting, security/privacy review, financial disclosures, operational monitoring, incident response and legal review. This document is not production authorization.

## 20. Demo fixtures and presentation sequence

Seed fictional merchant Ramesh, four months of synthetic categorized transactions, two fictional document types, two or more mock offer snapshots and deterministic decision scenarios. Include an upcoming projected EMI shortfall without manufacturing real evidence. Demo: Hindi chat → confirm ₹150,000 inventory need → scoped consent → import → readiness features → OCR correction → compare calculated offers → mock decision → simulated disbursal → forecast warning. Optional second path shows decline or insufficient data. Keep offline fixture adapter and seeded scenario ready for network outage; label fixture-generated content.

## 21. Open decisions, risks and assumptions

| Open item | Default / action |
|---|---|
| Hackathon time and hosting | 48-hour plan and Docker local demo are proposals; confirm actual constraints. |
| AI provider/model | Fixture-first; select permitted live provider and test Hindi quality, latency and privacy before enablement. |
| OCR | Tesseract local; validate installed language packs and sample documents. |
| Database migration | Reference DDL above is a design, not executed SQL; validate against PostgreSQL and refine migrations. |
| Readiness/forecast thresholds | PRD illustrative rules; additional coverage/unknown-volume limits proposed here; validate with team. |
| Retention/consent | Seven-day data and 30-day metadata policy proposed; confirm before demo; no real identity documents. |
| API refinements | Explicit offer/forecast POST, read routes, sessions/jobs and 404 for foreign resources added to resolve implementation gaps; align PRD before coding. |
| Budget / production integration | No confirmed API credentials, cloud spend or regulated lending partner. |
| Security | Demo controls are not production certification; malware scanning and production key/backup management remain unresolved. |
| P1 scope | Voice, Marathi, notifications and extra formats deferred unless time permits. |

**Source:** supplied `prd.md` v1.0, sections 1–21. This TRD preserves its scope and functional requirements while adding proposed implementation choices. No external research or implementation verification was performed. Review and approve ADRs and open decisions before treating this as a frozen contract.
