# LoanSaathi: real-user backend implementation plan

Date: 28 November 2026
Status: local implementation available. See the backend README for verified browser and database tests and remaining pilot checks.
Project folder: `D:\new-paytm-hackathon\folder1`

## 1. Confirmed scope and boundaries

The user has requested a fully working real-user journey in addition to the existing demo, not a replacement of the demo.

Confirmed choices:

- Use local/open-source models only. No paid OCR, speech, or LLM APIs.
- Complete the real-user journey through document processing, cash-flow screening, EMI projections, policy explanation and a completed application.
- No authorized lender API is currently part of this scope. Real users must not receive fabricated bank approval, rejection, offers or disbursal records.
- Preserve the existing demo account, synthetic transactions, intake, mock offers, simulated decisions, repayment journey, bilingual controls, light/dark themes and screens.
- Add real signup/login and a separate real-user workspace. Changes to existing code should be confined to necessary entry points and shared infrastructure, with regression verification.
- Additional product improvements require user approval before implementation. They are listed separately below.
- Hindi and English are the working languages, based on the conversation. Evaluate mixed Hindi/English speech explicitly.

This file records a plan, not a claim that the implementation, provider integration or deployment is finished.

## 2. Current implementation and what must change

Existing frontend: Next.js, React, TypeScript and Tailwind with custom CSS, Recharts and a temporary Next.js demo API.

The current demo stores sessions and applications in server memory. OCR is a sample/manual review flow, assistant messages are templates, and offers and decisions are synthetic. Those features stay operational in demo mode.

The real-user implementation needs durable user accounts and sessions, owner-scoped storage, real file processing, voice transcription, AI-assisted extraction and explanation, policy retrieval, deterministic calculations and an auditable application lifecycle.

Do not connect real users to `demo-store.ts`, seed Ramesh's data into their workspace, or silently substitute mock results when a local model is unavailable.

## 3. Two separate product paths

### Demo path

Keep `Explore the demo` and the current synthetic end-to-end journey. Continue to display demo labels. Existing fixtures, defaults and simulated decisions remain specific to that path.

### Real-user path

Add clearly separate signup/login actions. A new real account starts with an empty workspace and its own application. Never display Ramesh's identity, synthetic cash flow or demo outcomes in this workspace.

Initial real-user lifecycle:

`DRAFT -> INTAKE_CONFIRMED -> CONSENTED -> PROCESSING_DOCUMENTS -> NEEDS_REVIEW -> DATA_CONFIRMED -> SCREENED -> APPLICATION_COMPLETED`

Supporting states include `MORE_INFORMATION_NEEDED`, `PROCESSING_FAILED`, `CANCELLED` and consent revocation. Screening findings are separate from lifecycle state.

Real screening outcomes:

- Meets the checked preliminary criteria.
- Does not meet a specified checked criterion.
- More information needed.
- Manual review required.

Application completion means a confirmed, saved application and screening report. It does not mean lender submission, bank approval or money movement.

## 4. Proposed technical layout

Keep the current frontend in place. Add new modules beside it rather than moving or rewriting demo files.

```text
folder1/
  IMPLEMENTATION_PLAN.md
  app/                         # Existing Next.js app; add real auth and workspace routes
  components/                  # Existing demo components retained
    real/                      # New real-user components
  lib/
    real/                      # Real API client, contracts and session helpers
  backend/
    app/
      api/                     # Auth, applications, documents, voice, screening, policies
      core/                    # Configuration, sessions, permissions and error handling
      models/                  # Persistent records
      services/                # Workflow, calculations, extraction, RAG and explanations
      adapters/                # Local OCR, Whisper and local LLM integrations
      workers/                 # Background processing and cleanup
    migrations/
    tests/
    requirements.lock          # Generate after selecting and testing versions
    .env.example               # Configuration placeholders; no real secrets
  tests/                       # Frontend and cross-service regression checks
  docs/
    setup.md
    api.md
    model-setup.md
    acceptance-results.md
  docker-compose.yml
```

Backend: FastAPI + Pydantic + SQLAlchemy/Alembic + PostgreSQL, following the existing TRD. Use a same-origin Next.js proxy for the real API so browser cookies and CSRF behavior are consistent.

Keep real endpoints distinct, for example `/api/real/v1`, while preserving the current demo endpoints. Sessions must use distinct names and distinct stores. Every document, application, job and report is accessed through ownership checks.

Use private local document storage for development, outside public frontend directories. Abstract storage so a private object store can be configured later. Record durable background jobs in PostgreSQL; use worker leases, bounded retries and explicit failure states.

## 5. Local model strategy

Choose exact versions and model sizes after checking the development machine's CPU, memory and GPU. Record downloads, model licenses, disk usage and reproducible setup commands. Open-source does not mean every model or voice has the same license.

| Capability | Proposed implementation | Required behavior |
|---|---|---|
| Digital PDF reading | Local PDF text and layout extraction | Preserve page and table provenance; no OCR when a usable text layer exists |
| Scanned PDF/image OCR | Local OCR engine, evaluated on Hindi/English; Tesseract language packs are the baseline candidate | Confidence, page references and review for uncertain rows |
| Voice input | Local Whisper-compatible inference, preferably faster-whisper after compatibility verification | Hindi/English transcription; explicit transcript and field confirmation |
| Spoken responses | Separate local TTS adapter; select an engine/voice with evaluated Hindi and English support | Clearly identify synthetic speech; missing TTS must not block text workflows |
| Structured extraction and explanations | Local instruction model through a local inference runtime | Validate output schemas; expose availability errors; never fabricate calculations or policy |
| Policy embeddings | Local multilingual embedding model | Hindi questions can retrieve applicable policy evidence |
| Policy index | PostgreSQL/pgvector or a local index with deterministic metadata filters | Versioned, scoped policy retrieval with source references |

Whisper performs speech-to-text, not text-to-speech. A separate TTS model is required.

No customer documents or audio are sent to a cloud AI provider. Model acquisition may require an initial network download; runtime processing should be local. Disable provider telemetry where supported and document any remaining external connections.

## 6. Document and transaction pipeline

1. Authenticate the user and verify active consent for the requested processing.
2. Accept PDFs/images with documented limits; check extensions, MIME/signatures, page count, decoded image limits, corruption and encryption.
3. Store files privately with generated object names, content hashes and owner/application references.
4. Detect overlapping/duplicate uploads and incomplete statement coverage.
5. Extract embedded text or render scanned pages safely for OCR in a bounded worker.
6. Recover transaction tables, including rows continuing between pages. Distinguish credit/debit columns and date conventions explicitly.
7. Normalize transaction records while retaining original descriptions and source page/row evidence.
8. Reconcile available running balances: previous balance + credit - debit = next balance. Permit an unavailable opening balance to remain unknown; never invent it.
9. Show low-confidence entries, reconciliation errors and missing pages for user review.
10. Store confirmed corrections separately from immutable source evidence.
11. Analyze only a clearly identified, confirmed transaction dataset.

Required transaction fields: original description, transaction date, credit/debit amount in integer paise, running balance when available, category suggestion, confidence, source document/page and confirmation state.

OCR confidence is not document authenticity. Passbook photographs alone do not establish ownership, authenticity or a complete financial picture. Unknown transactions and off-account income/expenses remain explicit data gaps.

Initial supported document scope: passbook/bank-statement PDFs and images. POS history remains unconfirmed in the conversation and is not silently added to scope.

## 7. Voice-assisted intake and corrections

`Record -> local transcription -> transcript review -> structured field proposal -> user confirmation -> persistence`

- Support Hindi, English and evaluation cases with mixed speech.
- Ask focused questions for amount, purpose, tenure, business details, existing EMIs and expected expenses/collections.
- Normalize spoken amounts such as "डेढ़ लाख" into a proposed value, displaying ₹1,50,000 for confirmation.
- Clearly highlight names, amounts and dates for review.
- Require confirmation before committing any proposed field or document correction.
- Preserve original uploaded evidence. A spoken correction creates a reviewed value with provenance; it never overwrites the source file.
- Provide text input at every step and clear retry behavior for permission denial, silence, noise or transcription failure.
- Apply maximum audio duration/size and a disclosed retention policy.

## 8. Cash-flow analysis and EMI projection

AI suggests transaction categories and asks about ambiguous entries. Deterministic backend services calculate all money values and projections using integer paise/Decimal arithmetic.

Separate business sales from transfers, loans, reversals, refunds and other credits. Separate operating expenses from debt repayments to avoid double counting. Ask about relevant expenses and obligations that do not appear in the uploaded account.

Calculate monthly operating inflows/outflows, net surplus, inflow variability, existing commitments and proposed EMI coverage. Show completeness, time coverage, freshness and unresolved categories with each result.

Forecast from a user-confirmed as-of balance:

`closing balance = opening balance + expected inflows - expenses - existing repayments - proposed EMI`

Show available funds immediately before each EMI, potential shortfall, post-payment balance and buffer. Handle known due dates, month-end dates, negative balances and seasonal/irregular activity explicitly.

Provide expected, lower-sales and delayed-collection scenarios with visible, editable assumptions. User-confirmed cash commitments take precedence over guessed recurring patterns. Do not silently carry the demo's fixed November 2026 dates into real applications.

Missing starting balance, incomplete history or materially unreconciled records produces "more information needed", not an invented score or automatic rejection. Report scenarios as estimates, never as guaranteed repayment or calibrated default probabilities.

## 9. Policy RAG and rule evaluation

RAG supports evidence lookup and explanations. It is not the mechanism for deciding which mandatory rules to evaluate.

Policy records need bank/product, source, effective dates, version, jurisdiction if applicable, document hash and review status. Policies must be trusted inputs; user-uploaded financial documents cannot become executable policy instructions.

Use local extraction/chunking/embeddings, preserving source page/section references. Filter retrieval by selected product and active policy version before similarity search. Return citations for policy-based statements; if evidence is absent or conflicting, say so and request review.

Maintain a complete structured rule set with explicit operators, inputs, missing-data behavior, source clauses and reviewed activation. Evaluate all applicable mandatory rules deterministically. AI may propose a rule draft but cannot activate it or modify a threshold during an application.

Until actual bank policies are supplied and verified, use only clearly labeled platform/demo criteria. Do not call invented thresholds "bank rules". Store observed values, rule version, outcome and source references with every finding.

## 10. AI guidance at every stage

The assistant receives controlled context: current step, confirmed user inputs, calculation outputs, applicable policy evidence, known issues and allowed next actions.

Every explanation should answer:

1. What happened?
2. What evidence or rule explains it?
3. What does it mean for the user?
4. What can the user do next?

Use reviewed bilingual templates for critical statuses, combined with grounded explanations when the local LLM is available. No hidden model fallback pretending to be live AI.

Distinguish upload failure, missing information, screening concern, application completion and actual lender decisions. Real-user mode has no real lender decisions in this release. Preserve approval/decline explanations in the existing demo as explicitly simulated.

AI must not initiate application submission, consent changes or other consequential transitions without explicit user confirmation. Numerical claims must come from calculated results, not newly generated arithmetic.

## 11. Persistence and access controls

Persistent records: users, sessions, applications, consent grants, documents, extraction jobs, extracted fields, confirmed corrections, transaction import batches, transactions, intake proposals, cash-flow assessments, projection scenarios, policies, rule versions, screening reports and content-minimized audit events.

- Hash passwords with a suitable password-hashing algorithm; never store plaintext credentials.
- Opaque, expiring server sessions in HttpOnly cookies, CSRF protection and verified origins.
- Separate demo/real cookies and stores; no financial or authentication state in localStorage.
- Enforce ownership on every object and downloadable file, including background-job results.
- Rate-limit authentication, upload and inference actions; bounded worker resources and job queues.
- Private document access, safe file processing, no sensitive payloads in logs.
- Model unavailability must expose an actionable status, not manufacture OCR, analysis or decisions.
- Consent revocation immediately blocks new processing and cancels/rechecks in-flight jobs; delete scoped data through a verifiable cleanup workflow.
- Define retention and deletion behavior before accepting real participant data. Production hosting and real external lending require a separate readiness review.

## 12. Implementation phases and acceptance gates

### Phase A — Preserve the demo and define contracts

- Inventory demo routes and fixtures; capture baseline smoke tests.
- Specify real API response shapes, error contracts and lifecycle transitions.
- Confirm real/demo isolation in route, cookie and data-model design.

Acceptance: existing demo journey remains accessible and the real path cannot read or mutate demo state.

### Phase B — Signup/login and persistent backend

- Set up backend, database migrations, configuration, real auth and ownership checks.
- Add signup/login entry points without removing `Explore the demo`.
- Add an empty real-user application workspace and resumable intake.

Acceptance: two real users cannot access each other's data; sessions survive frontend refresh; application data survives service restart; demo still works.

### Phase C — Consent, uploads and real local OCR

- Private uploads and processing jobs.
- Digital PDF extraction, scanned OCR, normalized rows and reconciliation.
- Source-linked review/correction UI and extraction retry handling.

Acceptance: representative English/Hindi samples extract actual fields; corrupt/missing/uncertain content is reported; confirmed results are persisted; revocation blocks processing.

### Phase D — Whisper voice intake and local spoken guidance

- Microphone flow, local speech transcription and structured proposals.
- Review/confirm before saving; Hindi/English explanations.
- Integrate and evaluate the separate local TTS engine.

Acceptance: spoken amounts, dates and names are reviewed; speech failures preserve typed input; audio processing remains local.

### Phase E — Cash flow and due-date projections

- Confirmed transaction categorization and transparent financial calculations.
- Existing obligations, planned expenses/collections and proposed EMI schedule.
- Expected/lower-sales/delayed-collection projections with source/assumption details.

Acceptance: independently checked calculation fixtures pass; missing data blocks definitive results; dates and existing EMIs are counted correctly.

### Phase F — Policy ingestion, RAG and screening

- Local multilingual policy retrieval, metadata filtering and citations.
- Reviewed structured rules and deterministic evaluation.
- Grounded bilingual explanations of pass/fail/missing/review findings.

Acceptance: unsupported policy claims are not generated; all mandatory rules execute; missing inputs return unknown/review; demo rules are visibly distinguished from bank policy.

### Phase G — Completed application and end-to-end verification

- Confirmed application summary with document status, financial assumptions, findings and citations.
- Explicit final confirmation and durable completed status.
- Regression test both demo and real-user paths, error paths and access isolation.
- Document setup, model downloads, supported formats, measured limits and unfinished integration boundaries.

Acceptance: a clean local setup completes a real document-based application without mock substitution; existing demo scenarios still work; no screen implies actual lender approval or disbursal.

## 13. Required testing

- Authentication: signup, login, logout, session expiry, CSRF, cross-user access and restart persistence.
- Upload/OCR: text PDFs, scans, Hindi/English, rotated pages, duplicates, missing pages, invalid files and review corrections.
- Voice: numeric normalization, mixed-language speech, noisy/silent clips, incorrect transcripts, cancellation and confirmation.
- Calculations: EMI reconciliation, transfers excluded from income, existing debt not counted twice, month-end dates, missing balance and shortfall scenarios.
- RAG/rules: exact product/version scope, expired/conflicting policies, missing clauses, all required rules, document prompt injection and source attribution.
- Lifecycle: invalid transitions, idempotent completion, retry behavior, revocation during work and deletion cleanup.
- Frontend: light/dark themes, mobile layout, keyboard access, visible errors, Hindi/English flows and unchanged demo entry.

Record actual results and tested sample formats in `docs/acceptance-results.md`. Do not label an untested integration fully functional.

## 14. Additional improvements requiring approval

These are suggestions only and are not part of the committed implementation scope:

- Separate staff/admin review dashboard with reviewer assignments.
- SMS, WhatsApp or email reminders and notifications.
- POS/UPI/account-aggregator integrations.
- Third-party identity or document-authenticity verification.
- Multi-bank comparison and authorized lender API integration.
- Marathi or other additional languages.
- Downloadable application PDF/report, beyond the on-screen completed application.
- Public/cloud hosting, remote access, or storage of real participant data outside the local environment.

Ask for approval of a specific improvement before implementing it. Do not bundle these into the base build implicitly.

## 15. Remaining implementation inputs

- Development machine hardware and acceptable model download/storage requirements: inspect before selecting model sizes.
- Exact passbook/statement formats to support and representative redacted or synthetic samples for testing.
- Actual bank/product policy documents, if bank-specific screening is expected; otherwise explicitly labeled platform criteria.
- Approved thresholds for platform screening: do not invent authoritative lending criteria.
- Local runtime/model selection and compatible package versions: validate during setup.
- Retention choices for real uploaded files and voice clips before real-data use.

## 16. Progress tracking

- [x] Inspect current app and identify demo boundaries.
- [x] Confirm local/open-source-only processing.
- [x] Confirm real-user completion stops at screening and application completion.
- [x] Save this implementation plan in the requested folder.
- [ ] Phase A: baseline preservation and API contracts.
- [x] Phase B: persistent auth and real workspace.
- [ ] Phase C: consent, uploads and OCR.
- [ ] Phase D: bilingual voice input/output.
- [x] Phase E: cash-flow and EMI projections.
- [x] Phase F: platform policy retrieval, cited answers and screening. Lender-specific validation awaits reviewed source material.
- [x] Phase G: completed application, browser and backend regression tests, and local setup documentation.

## AI integration roadmap

| Priority | Feature | Scope and acceptance |
|---|---|---|
| 1 | Statement quality and extraction | Detect insufficient resolution, blur and glare on eligible uploads. Prompt for a retake and preserve the source page for review. Measure field accuracy on labeled synthetic or redacted passbooks before adopting a vision model. |
| 2 | Voice-assisted intake | Build on local Whisper, reviewed field suggestions and Piper. Benchmark Hindi, English and Hinglish recordings separately. Ask the merchant to confirm amounts, tenure and obligations. |
| 3 | Loan scenario comparison | Use the existing EMI and cash-flow calculators to compare amount, term and due date. Show monthly EMI, total cost, forecast shortfall and the specific platform rule that changes. |
| 4 | Policy matching | Use retrieval to find reviewed clauses and deterministic checks to evaluate them. Add lender-specific matching once authorized, versioned lender rules are available. Show a source and effective dates for each finding. |
| 5 | Transaction review and repayment simulation | Start with explainable duplicate and transfer flags that preserve the original record. Simulate payment schedules using historical cash flow. Keep payment execution outside the screening workflow. |

Measure completion rate, extraction accuracy, correction rate and the frequency of forecast shortfalls. Approval probabilities require lender decision data and calibration. Alternative credit scoring requires representative labeled data and partner validation.
