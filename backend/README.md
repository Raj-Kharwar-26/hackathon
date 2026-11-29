# LoanSaathi real-user backend

## Current working path

The FastAPI service under `app/` supports persistent signup, login, consent, statement upload, background extraction, reviewed transactions, proposed EMI schedules, three cash-flow scenarios, versioned policy findings and application completion. Local development uses SQLite. Compose provides a PostgreSQL configuration. The real API prefix is `/api/real/v1`.

All 30 backend tests passed on Windows with Python 3.12 and SQLite. The end-to-end test covers signup, statement upload, worker extraction, row confirmation, EMI projection, screening and completion for both an imported policy and the built-in platform criteria. The suite also checks consent, ownership, CSRF, stale reports, duplicate submissions, scoring thresholds and ambiguous debit/credit columns.

## Rehearsing with the supplied statement

Upload `samples/kirana-90-days.csv` and confirm coverage from July 1 through September 28, 2026. The file contains 224 transactions and covers two complete calendar months. Readiness therefore returns a null score. A complete September statement with verified coverage through September 30 would satisfy the three-month history requirement. The sample has no balance column. A projection needs a separately confirmed starting balance.

Use `platform-v1` as the policy ID for the supplied cash-flow criteria. Each finding records its observed metric, points, rule code, version and source. The public consent notice includes English and Hindi wording for synthetic or redacted rehearsals. The default grant expires after seven days and the worker prunes audit metadata after 30 days.

## Run the backend locally

From this `backend` directory in PowerShell, using the existing virtual environment:

```powershell
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m app.cli serve
```

The command starts the API and worker together. Open `http://127.0.0.1:8000/docs` for the endpoint schemas, `/health/ready` for database and storage readiness, and `/health/providers` for local AI configuration. For a fresh checkout, create a Python 3.12 virtual environment and install `requirements.lock` first. Run `python -m pytest -q` inside that environment for verification.

## Run the frontend and verify the journey

Start the backend and worker as above. From the sibling `folder1` directory run `npm run dev` and open `http://127.0.0.1:3000/login`. Choose **My account** to register or sign in. Both account modes render the shared dashboard at /dashboard. Use the application button to start or resume screening. **Explore the demo** opens the fictional merchant dashboard. The account screen uses the same-origin real API proxy. The real workspace is served at `/workspace`.

The frontend production build passed. A mobile Edge rehearsal registered a fictional account, signed out, signed back in, reviewed uploaded transactions, forecast EMI, screened against the platform criteria, completed the application, resumed it after reload and entered the demo. The 28-test workflow suite also passed against a disposable PostgreSQL instance. Two additional provider regression cases passed on SQLite. The interactive development server uses SQLite.

With Playwright and Microsoft Edge installed, run `python -m tests.frontend_rehearsal` against the running frontend. Each run creates a new fictional account and sample application. For an isolated backend-only browser test, run `python -m tests.browser_rehearsal`.

## Local models and remaining validation

Install the optional packages from `requirements-ai.txt` and run `python install_models.py` from this directory to download the model artifacts. Tesseract also needs English and Hindi language packs. Start the local Ollama service with the configured model. `/health/providers` checks configuration and runtime reachability. Run `python -m tests.provider_rehearsal` with one of `scan`, `en`, `hi`, `mixed`, `retrieval` or `intake` to exercise the corresponding provider.

The scanned-PDF rehearsal matched both source transactions, including debit/credit direction and balances. Hindi semantic retrieval selected the EMI coverage clause. The smaller Qwen model returned a cited EMI coverage answer and proposed ₹50,000 from a synthetic transcript. Numeric suggestions are checked against quantities in the transcript. Hindi voice testing recovered the shop description but misheard the word for loan. Validate additional passbook layouts, human speakers and spoken amounts before a pilot. Verify each transcript and extracted field before confirmation. Voice model cards are stored with the downloaded voices.

## Reviewed bank-policy PDF and real-user offer estimates

Five supplied LoanSaathi Kishore bank reference guides are copied to `backend/data/policy_sources/` and indexed in the local SQLite database as `REFERENCE_GUIDE` records (45 page-cited chunks). The Bank of Baroda and SBI extra copies were byte-identical and omitted. Use `python -m app.cli search-reference "bank statements six months"` from `backend/` to retrieve cited passages. To reindex a guide after moving to a new database, run `python -m app.cli index-reference-pdf path-to-guide.pdf`. This index supports reference retrieval; the guides explicitly say they are public-source summaries, not bank-issued rulebooks, and do not contain complete approval cutoffs. They cannot activate bank-specific decisioning. When no reviewed bank rulebook is installed, the real-user Offers screen uses LoanSaathi's disclosed platform criteria to show planning estimates after document and projection checks.

The real-user Offers screen uses the same offer-card layout and cost calculator as the demo. It unlocks only after the latest identity and business documents have confirmed, matching merchant and business names, a current EMI projection exists, and either the LoanSaathi platform criteria or a reviewed bank-policy PDF passes its mapped rules. Each displayed estimate is recalculated against the confirmed cash flow, projection, and policy; options that fail are hidden. Selecting one saves an illustrative choice with the application. The estimates are not lender quotes, approval, or a credit decision. Uploaded supporting documents are **not** authenticated by this check; the name comparison uses user-confirmed fields.

An operator imports a policy PDF with a separately reviewed JSON rule map:

```powershell
.\.venv\Scripts\python.exe -m app.cli import-policy-pdf C:\path\bank-policy.pdf C:\path\reviewed-rules.json
```

The JSON needs `product`, `version`, `label`, `valid_from`, `valid_until`, `reviewed: true`, and a nonempty `rules` array. Each rule needs `code`, `field`, `operator`, `threshold`, `page`, `clause`, `explanation_en`, and `explanation_hi`. `clause` must be copied verbatim from the cited PDF page. The importer extracts and indexes selectable text from each page, validates every cited clause, and stores the source page and policy version with findings. Add `--embed` when the optional local embedding model is installed; keyword retrieval works without it. Supported rule fields include cash-flow coverage, history length, complete months, median surplus, inflow variation, positive-month ratio, unknown-transaction ratio, projected shortfall/balance, proof presence, and name agreement. Rules are evaluated deterministically from confirmed data; retrieval supplies citations and does not let an LLM decide eligibility.

No lender-issued policy PDF or authorized lender integration is included in this repository. The five guides support cited reference search; planning estimates remain distinct from lender offers and approval. A scanned policy PDF needs a reviewed text layer before import; the importer does not silently trust OCR of policy clauses.

## Nemotron cash-flow explanations and transaction suggestions

Both optional AI analysis paths use the same configured Nemotron model through the OpenAI-compatible NVIDIA NIM endpoint, or an OpenAI-compatible OmniRoute endpoint. Cash-flow explanations send only calculated monthly aggregates, EMI metrics, data-quality findings and platform criteria; they do not send statement files or transaction rows. Transaction-row suggestions send OCR text from every statement page in batches of up to three pages after a separate, explicit confirmation. OCR text may include names, account identifiers, descriptions and amounts. The PDF itself is not sent. Use synthetic or properly redacted data and only share information you are authorized to disclose. Suggestions are drafts and must be checked against the source before saving. Calculations and screening rules remain deterministic backend operations; Nemotron does not make lending decisions.

Set the server-only `NEMOTRON_API_KEY` in `backend/.env`; do not expose it in frontend variables, source control or chat. Defaults are NVIDIA NIM `https://integrate.api.nvidia.com/v1` and `nvidia/nemotron-3.5-lightning-30b-a3b`. For OmniRoute, set `NEMOTRON_BASE_URL` and `NEMOTRON_MODEL` to its compatible endpoint and model. Restart the backend after editing `.env`. Without a key, local extraction and deterministic calculations remain available, while hosted Nemotron actions report that the provider is not configured.

## Saathi bilingual voice assistant

The real-user My application screen supports typed Nemotron replies plus microphone input and spoken replies in English or Hindi. Speech-to-text uses the installed local faster-whisper model; text-to-speech uses the installed local Piper voices. The audio upload is deleted after transcription. Only the individual typed message or transcript is sent to the configured Nemotron provider, after the user checks the per-chat consent box. No account, statement, transaction or application data is attached to that request. Demo chat remains synthetic and does not call Nemotron.

Set `NEMOTRON_API_KEY` in `backend/.env`. The default OpenAI-compatible endpoint is NVIDIA NIM at `https://integrate.api.nvidia.com/v1`, with model `nvidia/nemotron-3.5-lightning-30b-a3b`. To route through OmniRoute, set `NEMOTRON_BASE_URL` to its OpenAI-compatible `/v1` endpoint and `NEMOTRON_MODEL` to the Nemotron model ID configured there. Keep the API key server-side. `/health/providers` reports whether the Nemotron key is configured and checks local Whisper/Piper availability. Restart the backend after editing `.env`.

## Inputs needed from the project owner

1. Identify the first passbook or statement format. Provide synthetic or properly redacted samples that retain column alignment, plus the expected transaction rows. Include a multi-page or blurry example if available.
2. Choose the first product and provide a source policy with its version, effective dates and clauses. The supplied platform criteria are available for rehearsals. A lender-specific policy still needs reviewed source material.
3. Before a real-user pilot, agree on consent wording and retention for documents, derived results and recordings. Review the proposed explanations for Hindi clarity.

Engineering can proceed with synthetic fixtures while these inputs are prepared. Nemotron is optional; local document processing and deterministic cash-flow calculations do not require its API key.
