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

## Hosted Hugging Face cash-flow explanations

The Cash flow page can request an English or Hindi explanation after the user confirms external processing. The backend sends calculated monthly aggregates, EMI metrics, data-quality findings and platform criteria to the Hugging Face Inference Providers router. It does not send source documents, names, transaction descriptions or individual transaction rows. Arithmetic and eligibility rules remain in the backend; the model only explains the supplied evidence.

Set the server-only `HF_TOKEN` in `backend/.env` with Hugging Face **Inference Providers** permission and available provider credits. Keep it out of frontend variables, source control and chat. `HF_MODEL` defaults to `moonshotai/Kimi-K3:deepinfra`; Kimi K3 always performs reasoning, so the backend requests low reasoning effort and allows up to 4,096 generated tokens for the reasoning plus short explanation. Hugging Face lists this model with several providers; you can change the `:deepinfra` suffix if your account uses another available provider. Provider pricing and availability can change. Restart the backend after changing `.env`. Without the token, normal calculations still work and the AI panel explains that hosted AI is not configured.

## Inputs needed from the project owner

1. Identify the first passbook or statement format. Provide synthetic or properly redacted samples that retain column alignment, plus the expected transaction rows. Include a multi-page or blurry example if available.
2. Choose the first product and provide a source policy with its version, effective dates and clauses. The supplied platform criteria are available for rehearsals. A lender-specific policy still needs reviewed source material.
3. Before a real-user pilot, agree on consent wording and retention for documents, derived results and recordings. Review the proposed explanations for Hindi clarity.

Engineering can proceed with synthetic fixtures while these inputs are prepared. A Hugging Face token is needed only for hosted cash-flow explanations; local document processing and deterministic cash-flow calculations do not use it.
