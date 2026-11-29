import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from .db import SessionLocal
from .policies import import_policy
from .providers import availability, model_python


def main():
    parser = argparse.ArgumentParser(description="LoanSaathi local backend operations")
    sub = parser.add_subparsers(dest="command", required=True)
    policy = sub.add_parser("import-policy", help="Import a human-reviewed policy/rule JSON; no merchant API can activate rules.")
    policy.add_argument("path")
    policy.add_argument("--embed", action="store_true")
    sub.add_parser("providers")
    sub.add_parser("serve", help="Run API and one local worker; stop both with Ctrl+C.")
    args = parser.parse_args()
    if args.command == "import-policy":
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
