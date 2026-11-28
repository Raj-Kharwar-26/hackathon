"""Run with python -m tests.browser_rehearsal from backend, with Playwright and Edge installed."""
import os
import socket
import tempfile
import threading
import time
from pathlib import Path
from uuid import uuid4

import uvicorn
from playwright.sync_api import sync_playwright, expect

from .helpers import intake, periods, statement


def exercise(page, origin):
    page.set_default_timeout(60000)
    page.goto(origin)
    page.get_by_text("Create an account", exact=True).click()
    page.get_by_label("Email", exact=True).fill(f"test-{uuid4().hex}@example.com")
    page.get_by_label("Password").fill("synthetic-rehearsal-pass")
    page.get_by_label("Your name").fill("Synthetic merchant")
    page.get_by_role("button", name="Create account", exact=True).click()
    exercise_application(page)


def exercise_application(page):
    page.get_by_text("Start application", exact=True).click()
    for key, value in intake().items():
        control = page.locator(f"#intake [name={key}]")
        if key == "fee_mode":
            control.select_option(value)
        else:
            control.fill(str(value / 100 if key.endswith("_paise") else value))
    page.get_by_text("Confirm loan details", exact=True).click()
    expect(page.locator("#status")).to_have_text("Loan details confirmed.")
    page.get_by_text("Data consent", exact=True).click()
    for check in page.locator("#scopes input").all():
        check.check()
    page.get_by_text("Grant selected permissions").click()
    expect(page.locator("#status")).to_have_text("Consent saved.")
    page.get_by_text("Statements and transaction review", exact=True).click()
    page.locator("#upload input").set_input_files(dict(name="test.csv", mimeType="text/csv", buffer=statement()))
    page.get_by_text("Upload statement", exact=True).click()
    page.get_by_text("Statement 1 · needs review").click()
    page.get_by_text("Confirm reviewed rows").click()
    expect(page.locator("#status")).to_contain_text("Rows confirmed")
    start, end = periods()
    page.get_by_label("Statement period starts").fill(start.isoformat())
    page.get_by_label("Statement period ends").fill(end.isoformat())
    page.locator("#coverage [type=checkbox]").check()
    page.get_by_text("Confirm transaction history").click()
    expect(page.locator("#status")).to_have_text("Transaction history confirmed.")
    page.get_by_text("Cash flow and EMI projection", exact=True).click()
    page.get_by_label("Confirmed balance").fill("10000")
    page.locator("#projection [type=checkbox]").check()
    page.get_by_text("Calculate EMI projection").click()
    expect(page.locator("#forecast")).to_contain_text("expected")
    page.get_by_text("Screening and completion", exact=True).click()
    page.get_by_text("Screen application", exact=True).click()
    page.get_by_text("Confirm and complete application", exact=True).click()
    expect(page.locator("#stage")).to_contain_text("application completed")
    page.reload()
    page.get_by_role("button", name="Inventory purchase · application completed").click()
    expect(page.locator("#stage")).to_contain_text("application completed")
    print("Browser signup, upload, review, projection, screening, completion and resume passed.")


def main():
    # Import app modules only after selecting isolated storage and a database.
    with tempfile.TemporaryDirectory() as temp, socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        origin = f"http://127.0.0.1:{sock.getsockname()[1]}"
        os.environ.update(DATABASE_URL="sqlite:///" + (Path(temp) / "check.db").as_posix(),
                          STORAGE_DIR=temp, ALLOWED_ORIGINS=f'["{origin}"]')
        from app.db import Base, engine
        from app.main import app
        from app.worker import process_one
        Base.metadata.create_all(engine)
        server = uvicorn.Server(uvicorn.Config(app, access_log=False, log_level="warning"))
        server_thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        stop = threading.Event()
        def worker():
            while not stop.wait(.25):
                process_one()
        worker_thread = threading.Thread(target=worker, daemon=True)
        server_thread.start()
        worker_thread.start()
        try:
            with sync_playwright() as driver:
                browser = driver.chromium.launch(channel="msedge")
                page = browser.new_page()
                page.on("pageerror", lambda error: print("Browser error:", error))
                try:
                    exercise(page, origin)
                except Exception:
                    print("Last status:", page.locator("#status").text_content())
                    raise
                finally:
                    browser.close()
        finally:
            stop.set()
            server.should_exit = True
            worker_thread.join()
            server_thread.join()
            engine.dispose()


if __name__ == "__main__":
    main()
