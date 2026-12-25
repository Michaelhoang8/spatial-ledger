"""Lets the bugs loose on a desktop and a phone. FILM=file.webp also saves a short film of it."""

import io
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

PAGE = (Path(__file__).parent / "index.html").resolve().as_uri()


def main():
    film = os.environ.get("FILM")
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for width, height in ((1280, 940), (390, 844)):
            page = browser.new_page(viewport={"width": width, "height": height}, accept_downloads=True, reduced_motion="reduce")
            errors, frames = [], []
            page.on("pageerror", lambda e, errors=errors: errors.append(str(e)))
            page.goto(PAGE)
            page.evaluate("document.fonts.ready")

            def shot(ms, page=page, frames=frames, on=film and width == 1280):
                if on:
                    frames.append((page.screenshot(), ms))

            shot(2000)
            for k, start in ((0, "[80, 100]"), (2, "[60, 60]")):
                page.locator(".poster").nth(k).click()
                page.evaluate("scrollTo(0, document.querySelector('#show').offsetTop + 40)")
                if film and width == 1280:
                    page.evaluate(f"origin = {start}; reach = far() + 6; document.querySelector('#lost').textContent = 'trees attacked so far'")
                    for i in range(1, 15):
                        page.evaluate(f"frame(reach * {i} / 15)")
                        shot(170)
                    page.evaluate("loose()")
                    shot(1800)
                expect(page.locator("#lost")).to_contain_text("52%" if k else "15%")
            page.locator("#map").click(position={"x": 120, "y": 200})
            for section in (1, 2):
                page.evaluate(f"scrollTo(0, document.querySelectorAll('section')[{section}].offsetTop + 40)")
                shot(2200)
            page.locator("#place").select_option(label="Beltline")
            page.locator("#trees").fill("500")
            assert "Beltline" in page.locator("#why").inner_text()
            page.evaluate("scrollTo(0, document.querySelectorAll('section')[3].offsetTop + 40)")
            shot(2400)
            with page.expect_download() as event:
                page.locator("#save").click()
            rows = Path(event.value.path()).read_text(encoding="utf-8-sig").splitlines()[1:]
            assert sum(int(r.rsplit(",", 1)[1]) for r in rows) == 500
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
            assert not errors, errors
            if frames:
                from PIL import Image

                pictures = [Image.open(io.BytesIO(f)).convert("RGB").resize((960, 705), Image.LANCZOS) for f, _ in frames]
                pictures[0].save(film, save_all=True, append_images=pictures[1:], duration=[ms for _, ms in frames], loop=0, quality=66, method=6)
            page.close()
        browser.close()
    print("bug page works on a desktop and a phone")


if __name__ == "__main__":
    main()
