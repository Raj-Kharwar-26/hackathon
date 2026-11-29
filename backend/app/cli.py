import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path
from .db import SessionLocal
from .policies import import_policy, retrieve
from .providers import availability, model_python


def policy_pages(path):
    import pdfplumber
    from .errors import DomainError
    pdf_path = Path(path)
    if not pdf_path.is_file() or pdf_path.suffix.lower() != ".pdf" or pdf_path.stat().st_size > 10 * 1024 * 1024:
        raise DomainError("INVALID_POLICY_PDF", "Choose a policy PDF below 10 MiB.")
    with pdfplumber.open(pdf_path) as pdf:
        if not 1 <= len(pdf.pages) <= 200:
            raise DomainError("POLICY_PAGE_LIMIT", "Use a PDF with 1 to 200 pages.")
        pages = [(page.extract_text() or "").strip() for page in pdf.pages]
    if any(not page for page in pages):
        raise DomainError("POLICY_TEXT_MISSING", "Every policy page needs selectable text for cited rules.")
    return pages


def index_reference_pdf(db, path):
    from sqlalchemy import select
    from .models import Policy, PolicyChunk
    pdf_path = Path(path)
    pages = policy_pages(pdf_path)
    digest = hashlib.sha256(pdf_path.read_bytes()).hexdigest()
    existing = db.scalar(select(Policy).where(Policy.document_hash == digest))
    if existing:
        return existing, False
    product = pdf_path.stem.removeprefix("loansaathi_").removesuffix("_kishore_policy_guide").replace("_", " ")
    policy = Policy(product=product, version="reference-" + digest[:16], source=str(pdf_path.resolve()),
                    label=product.title() + " Kishore reference guide", kind="REFERENCE_GUIDE",
                    valid_from="2026-11-29", valid_until="2099-12-31", document_hash=digest,
                    reviewed=False, rules=[])
    db.add(policy)
    db.flush()
    for page_number, page in enumerate(pages, 1):
        for start in range(0, len(page), 1000):
            db.add(PolicyChunk(policy_id=policy.id, page=page_number, text=page[start:start + 1200]))
    db.flush()
    return policy, True


def main():
    parser = argparse.ArgumentParser(description="LoanSaathi local backend operations")
    sub = parser.add_subparsers(dest="command", required=True)
    policy = sub.add_parser("import-policy", help="Import a human-reviewed policy/rule JSON; no merchant API can activate rules.")
    policy.add_argument("path")
    policy.add_argument("--embed", action="store_true")
    policy_pdf = sub.add_parser("import-policy-pdf", help="Import a bank policy PDF with reviewed rule metadata JSON.")
    policy_pdf.add_argument("pdf")
    policy_pdf.add_argument("rules_json")
    policy_pdf.add_argument("--embed", action="store_true")
    reference = sub.add_parser("index-reference-pdf", help="Index a public-source guide for citation retrieval without activating lending rules.")
    reference.add_argument("paths", nargs="+")
    search_reference = sub.add_parser("search-reference", help="Retrieve cited passages from indexed public-source guides.")
    search_reference.add_argument("query")
    sub.add_parser("providers")
    sub.add_parser("serve", help="Run API and one local worker; stop both with Ctrl+C.")
    args = parser.parse_args()
    if args.command == "search-reference":
        from sqlalchemy import select
        from .models import Policy
        with SessionLocal() as db:
            guides = db.scalars(select(Policy).where(Policy.kind == "REFERENCE_GUIDE")).all()
            results = []
            for guide in guides:
                results.extend(retrieve(db, guide, args.query, semantic=False)["citations"])
            print(json.dumps(sorted(results, key=lambda item: item["similarity"], reverse=True)[:8], ensure_ascii=False, indent=2))
    elif args.command == "index-reference-pdf":
        with SessionLocal() as db:
            for path in args.paths:
                result, created = index_reference_pdf(db, path)
                print(json.dumps({"policy_id": result.id, "source": result.source,
                                  "kind": result.kind, "indexed": created}))
            db.commit()
    elif args.command == "import-policy-pdf":
        pdf_path = Path(args.pdf)
        pages = policy_pages(pdf_path)
        data = json.loads(Path(args.rules_json).read_text(encoding="utf-8"))
        data["pages"] = pages
        data["kind"] = "BANK_POLICY"
        data["source"] = pdf_path.name
        with SessionLocal() as db:
            result = import_policy(db, data, embed=args.embed)
            db.commit()
            print(json.dumps({"policy_id": result.id, "kind": result.kind, "version": result.version}))
    elif args.command == "import-policy":
        with SessionLocal() as db:
            result = import_policy(db, json.loads(Path(args.path).read_text(encoding="utf-8")), embed=args.embed)
            db.commit()
            print(json.dumps({"policy_id": result.id, "kind": result.kind, "version": result.version}))
    elif args.command == "providers":
        print(json.dumps(availability(), indent=2))
    elif args.command == "serve":
        import uvicorn
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        backend_dir = Path(__file__).resolve().parent.parent
        worker = subprocess.Popen([str(model_python()), "-m", "app.worker"], cwd=backend_dir, creationflags=flags)
        try:
            uvicorn.run("app.main:app", host="127.0.0.1", port=8000, access_log=False)
        finally:
            worker.terminate()
            try:
                worker.wait(timeout=10)
            except subprocess.TimeoutExpired:
                worker.kill()


if __name__ == "__main__":
    main()
