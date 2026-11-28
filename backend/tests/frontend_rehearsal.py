"""Exercise a running Next frontend on loopback with a new, fictional account."""
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from .browser_rehearsal import exercise_application


def main():
    expect.set_options(timeout=30000)
    origin = "http://127.0.0.1:3000"
    email = f"rehearsal-{uuid4().hex}@example.com"
    password = uuid4().hex
    with sync_playwright() as driver:
        browser = driver.chromium.launch(channel="msedge")
        page = browser.new_page(viewport={"width": 390, "height": 844})
        page.set_default_timeout(90000)
        page.goto(origin + "/login")
        page.get_by_role("button", name="My account").click()
        page.get_by_role("button", name="Switch to dark theme").click()
        expect(page.locator("html")).to_have_attribute("data-theme", "dark")
        page.get_by_role("button", name="Create an account").click()
        page.get_by_label("Full name").fill("Synthetic rehearsal")
        page.get_by_label("Email address").fill(email)
        page.get_by_label("Password", exact=True).fill(password)
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
        page.get_by_role("button", name="Create account", exact=True).click()
        page.wait_for_url("**/dashboard")
        expect(page.get_by_role("heading", name="Namaste, Synthetic rehearsal")).to_be_visible()
        expect(page.locator(".hero-panel")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), page.evaluate(
            "() => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 20).map(e => [e.tagName, e.className, e.getBoundingClientRect().right])"
        )
        expect(page.get_by_text("LoanSaathi Partner Bank")).to_have_count(0)
        page.locator(".topbar").get_by_role("button", name="Sign out", exact=True).click()
        expect(page.get_by_role("button", name="Sign in", exact=True)).to_be_visible()
        page.get_by_label("Email address").fill(email)
        page.get_by_label("Password", exact=True).fill(password)
        page.get_by_role("button", name="Sign in", exact=True).click()
        page.wait_for_url("**/dashboard")
        page.reload()
        sections = {
            "My application": "Loan details",
            "Cash flow": "Cash flow and EMI projection",
            "Documents": "Statements and transaction review",
            "Loan offers": "Screening and completion",
            "Repayments": "Cash flow and EMI projection",
            "Talk to Saathi": "Application guidance",
        }
        for label, section in sections.items():
            page.get_by_role("button", name="Open navigation").click(timeout=15000)
            page.locator(".sidebar").get_by_role("button", name=label, exact=True).click()
            expect(page.locator(".real-application-screen")).to_have_attribute("title", label)
            frame = page.frame_locator(".real-application-screen")
            if label == "My application":
                frame.get_by_role("button", name="Start application").click()
            expect(frame.get_by_text(section, exact=True)).to_be_visible()
        page.goto(origin + "/workspace")
        exercise_application(page)
        page.goto(origin + "/login")
        page.get_by_role("button", name="Explore the demo", exact=True).click()
        page.wait_for_url("**/dashboard")
        expect(page.get_by_role("heading", name="Namaste, Ramesh")).to_be_visible()
        expect(page.locator(".hero-panel")).to_be_visible()
        print("Frontend signup, sign-out, login, application completion, resume and demo entry passed.")
        browser.close()


if __name__ == "__main__":
    main()
