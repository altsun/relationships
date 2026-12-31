"""Drive the real ContactForm with synthetic tags in a browser with no network."""

import os
import sys

from playwright.sync_api import expect, sync_playwright


def remove(browser, bundle, index, key, expected, *, edit=False):
    page = browser.new_page()
    page.route("**/*", lambda route: route.abort())
    page.set_content('<div id="root"></div>')
    page.add_script_tag(path=bundle)
    section = page.locator("section").filter(has=page.get_by_role("heading", name="Sở thích"))
    buttons = section.get_by_role("button")
    field = section.get_by_role("textbox")
    page.evaluate("document.addEventListener('submit', () => window.submitted = true, true)")

    def check(tags):
        expect(buttons).to_have_count(len(tags))
        expect(section.locator("span")).to_have_text([tag + "×" for tag in tags])
        for i, tag in enumerate(tags):
            expect(buttons.nth(i)).to_have_accessible_name("Xóa sở thích: " + tag)
            expect(buttons.nth(i)).to_have_attribute("type", "button")
        assert not page.evaluate("window.submitted"), "Unexpected form submission"

    check(["Đọc sách", "Cà phê", "Vẽ"])
    field.focus()
    for _ in range(3 - index):
        page.keyboard.press("Shift+Tab")
    expect(buttons.nth(index)).to_be_focused()
    page.keyboard.press(key)
    check(expected)

    if edit:
        field.fill("  Nhạc  ")
        field.press("Enter")
        check(["Đọc sách", "Vẽ", "Nhạc"])
        field.fill("Vẽ")
        field.press(",")
        expect(field).to_have_value("")
        check(["Đọc sách", "Vẽ", "Nhạc"])
        field.press("Backspace")
        check(["Đọc sách", "Vẽ"])
        field.fill("Bơi")
        field.press("Tab")
        check(["Đọc sách", "Vẽ", "Bơi"])
    page.close()


with sync_playwright() as driver:
    browser = driver.chromium.launch(executable_path=os.environ.get("CHROME"))
    original, mutant = sys.argv[1:]
    remove(browser, original, 0, "Space", ["Cà phê", "Vẽ"])
    remove(browser, original, 1, "Enter", ["Đọc sách", "Vẽ"], edit=True)
    remove(browser, original, 2, "Space", ["Đọc sách", "Cà phê"])
    # With the callback wired to index zero, Enter on the middle tag removes the first.
    remove(browser, mutant, 1, "Enter", ["Cà phê", "Vẽ"])
    browser.close()
    print("Passed: keyboard removal, editing, no submit, and wrong-index control")
