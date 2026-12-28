"""Uses the page in Chromium, on a desk and on a phone, and asks axe-core about it.

python bench/check_page.py [axe.min.js] [--pictures]
"""

from __future__ import annotations

import functools
import pathlib
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import Page, expect, sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
CARD = """
  .lead, .ask, #answer, #more, section:not([aria-labelledby=answer]), footer { display: none !important }
  main { max-width: none; padding: 0 60px } h1 { font-size: 92px; max-width: none; margin: 40px 0 0; text-wrap: wrap } section { margin: 0 }
  #wall { grid-template-columns: 1fr 135px 1fr; margin-top: 34px } #wall li { margin-bottom: 10px } #wall b { font-size: 27px } #wall h3 { font-size: 27px }
  #wall span { font-size: 19px } #wall li:nth-child(2):has(+ li) { display: none }
"""
WIDE = """w => [...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().right > w)
  .map(e => e.outerHTML.slice(0, 120)).slice(-3)"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_: object) -> None:
        pass


def use(page: Page, address: str) -> None:
    answer, box = page.locator("#answer"), page.locator("#file")
    page.goto(address)
    expect(answer).to_have_text("3 ports go past the firewall.")
    expect(page.locator("#past .bad")).to_have_count(1)
    expect(page.locator("#behind")).to_contain_text("only the server itself")
    expect(page.locator("#lines ins")).to_have_text('"127.0.0.1:5432:5432"')
    box.fill("services:\n  a:\n    ports: ['127.0.0.1:1:1']")
    expect(answer).to_have_text("Nothing here goes past the firewall.")
    expect(page.locator("#fix")).to_be_hidden()
    box.fill("services:\n  '<img src=x>':\n    ports: [70000]")
    expect(page.locator("#more")).to_contain_text("<img src=x>: “70000” is not a port")
    box.fill("")
    expect(answer).to_have_text("Paste a Compose file.")


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT / "site")))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    address = f"http://127.0.0.1:{server.server_port}/"
    axe = [a for a in sys.argv[1:] if a.endswith(".js")]
    with sync_playwright() as play:
        browser = play.chromium.launch()
        for width, height in ((1280, 900), (390, 844), (320, 640)):
            page = browser.new_context(viewport={"width": width, "height": height}, bypass_csp=bool(axe)).new_page()
            said: list[str] = []
            page.on("console", lambda m, said=said: said.append(m.text))
            page.on("pageerror", lambda e, said=said: said.append(str(e)))
            outside: list[str] = []
            page.on("request", lambda r, o=outside: None if r.url.startswith((address, "data:")) else o.append(r.url))
            use(page, address)
            page.goto("about:blank")
            page.goto(address)
            for text in (None, "services:\n  " + "w" * 90 + ":\n    ports: ['" + "1" * 4 + ":5432', 7]", "a: ["):
                if text:
                    page.fill("#file", text)
                wide = page.evaluate(WIDE, width)
                assert page.evaluate("document.documentElement.scrollWidth") <= width, f"wider than {width}: {wide}"
                if axe:
                    page.evaluate(pathlib.Path(axe[0]).read_text("utf-8"))
                    found = page.evaluate("axe.run().then(r => r.violations.map(v => [v.id, v.nodes[0].html]))")
                    assert not found, found
            assert not said, said
            assert not outside, outside
            print(f"{width} x {height}: fine")
        if "--pictures" in sys.argv:
            card = browser.new_context(viewport={"width": 1200, "height": 630}, bypass_csp=True).new_page()
            card.goto(address)
            card.add_style_tag(content=CARD)
            card.evaluate("document.fonts.ready")
            card.screenshot(path=str(ROOT / "site" / "card.png"))
            demo = browser.new_page(viewport={"width": 1280, "height": 1590})
            demo.goto(address)
            demo.evaluate("document.fonts.ready")
            demo.screenshot(path=str(ROOT / "docs" / "demo.png"))
        browser.close()


if __name__ == "__main__":
    main()
