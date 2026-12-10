"""End-to-end browser verification using Playwright against live Flask + fake_audiveris.py."""
import os
import threading
import xml.etree.ElementTree as ET

import pytest
from werkzeug.serving import make_server

import app as app_module
from conftest import FAKE_AUDIVERIS, SAMPLE_MUSICXML

sync_playwright = pytest.importorskip("playwright.sync_api").sync_playwright


def _launch_browser(p):
    chrome = "/usr/bin/google-chrome"
    kwargs = {
        "headless": True,
        "args": ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
    }
    if os.path.exists(chrome):
        kwargs["executable_path"] = chrome
    return p.chromium.launch(**kwargs)


def _start_server():
    server = make_server("127.0.0.1", 0, app_module.app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


def test_e2e_full_practice_workflow(monkeypatch, tmp_path):
    monkeypatch.setenv("AUDIVERIS_CMD", " ".join(FAKE_AUDIVERIS))
    monkeypatch.setenv("OMR_TIMEOUT_S", "30")
    monkeypatch.delenv("WEBMSCORE_CMD", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setenv("DATA_DIR", str(tmp_path))

    server = _start_server()
    base_url = f"http://127.0.0.1:{server.server_port}"

    page_errors = []
    console_errors = []
    external_requests = []

    try:
        with sync_playwright() as p:
            browser = _launch_browser(p)
            context = browser.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
            page = context.new_page()
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on(
                "console",
                lambda msg: console_errors.append(msg.text)
                if msg.type == "error" and "favicon" not in msg.text
                else None,
            )
            page.on(
                "request",
                lambda req: external_requests.append(req.url)
                if req.url.startswith("http") and not req.url.startswith(base_url)
                else None,
            )
            page.on("dialog", lambda dialog: dialog.accept())

            # 1. Open app & verify empty library and offline assets
            page.goto(base_url + "/")
            assert page.locator("#library-empty").is_visible()

            # 2. Upload GeneralUser_Orchestral_Example_FULLSCORE.musicxml
            page.click("#nav-add")
            page.set_input_files("#file", str(SAMPLE_MUSICXML))
            page.fill('input[name="title"]', "Orchestral Sample")
            page.click("#add-go")

            page.wait_for_url("**/#practise/*", timeout=15000)
            page.wait_for_selector("#score svg", timeout=15000)
            assert page.locator("#piece-title").text_content() == "Orchestral Sample"
            page.wait_for_function(
                "() => document.getElementById('play-status').textContent === 'Ready'",
                timeout=15000,
            )

            # 3. Verify Violoncellos auto-selected, voice defaults to cello, and SVG red coloring
            assert page.locator("#part").input_value() == "18"
            assert page.locator("#voice").input_value() == "cello"
            assert page.locator("#movement-wrap").is_hidden()

            cello_red_count = page.evaluate(
                "() => document.querySelectorAll(\"#score svg [fill='#9a3412'], #score svg [stroke='#9a3412']\").length"
            )
            assert cello_red_count > 20, f"expected red cello SVG elements, got {cello_red_count}"

            # 4. Switch #part to Flute (1) and confirm SVG coloring updates
            cello_fills = page.evaluate(
                "() => Array.from(document.querySelectorAll(\"#score svg [fill='#9a3412']\")).map(e => e.getAttribute('d') || e.outerHTML).slice(0, 10)"
            )
            page.select_option("#part", "1")
            assert "Flute" in page.locator("#part-hint").text_content()
            flute_red_count = page.evaluate(
                "() => document.querySelectorAll(\"#score svg [fill='#9a3412'], #score svg [stroke='#9a3412']\").length"
            )
            flute_fills = page.evaluate(
                "() => Array.from(document.querySelectorAll(\"#score svg [fill='#9a3412']\")).map(e => e.getAttribute('d') || e.outerHTML).slice(0, 10)"
            )
            assert flute_red_count > 0
            assert flute_fills != cello_fills

            # Switch back to Violoncellos
            page.select_option("#part", "18")
            assert "Violoncellos" in page.locator("#part-hint").text_content()

            # 5. Transpose +2 and switch clef to tenor + verify download-transposed
            page.select_option("#transpose", "2")
            page.wait_for_function(
                "() => document.getElementById('play-status').textContent === 'Ready'",
                timeout=15000,
            )
            page.select_option("#clef", "tenor")
            page.wait_for_function(
                "() => document.getElementById('play-status').textContent === 'Ready'",
                timeout=15000,
            )
            assert "F Major" in page.locator("#transpose-key").text_content()
            assert page.locator("#part").input_value() == "18"
            assert (
                page.evaluate(
                    "() => document.querySelectorAll(\"#score svg [fill='#9a3412']\").length"
                )
                > 20
            )

            with page.expect_download() as dl_info:
                page.click("#download-transposed")
            download = dl_info.value
            dl_path = tmp_path / "transposed.musicxml"
            download.save_as(str(dl_path))
            dl_root = ET.fromstring(dl_path.read_bytes())
            cello_part = dl_root.findall("part")[18]
            assert cello_part.findtext(".//key/fifths") == "-1"
            assert cello_part.findtext(".//clef/sign") == "C"
            assert cello_part.findtext(".//clef/line") == "4"

            # 6. Open Note-by-Note Drill & submit wrong then right pitch
            page.click("#drill-panel summary")
            target_midi = page.locator("#drill-target").get_attribute("data-midi")
            assert target_midi is not None
            wrong_midi = str(int(target_midi) + 1)
            page.click(f'#drill-keys button[data-midi="{wrong_midi}"]')
            assert "Try again" in page.locator("#drill-feedback").text_content()
            assert "0 /" in page.locator("#drill-progress").text_content()
            assert "0% accurate" in page.locator("#drill-progress").text_content()

            page.click(f'#drill-keys button[data-midi="{target_midi}"]')
            assert "Correct" in page.locator("#drill-feedback").text_content()
            assert "1 /" in page.locator("#drill-progress").text_content()
            assert "50% accurate" in page.locator("#drill-progress").text_content()

            # 7. Open Chromatic Tuner & switch Concert A4
            page.click("#tuner-panel summary")
            assert "220 Hz" in page.locator('#tuner-strings button[data-note="A3"]').text_content()
            page.select_option("#tuner-a4", "432")
            assert "216 Hz" in page.locator('#tuner-strings button[data-note="A3"]').text_content()
            assert "432 Hz" in page.locator("#tuner-tone-a4").text_content()
            page.click("#tuner-tone-a4")
            page.click("#tuner-tone-a4")
            page.select_option("#tuner-preset", "viola")
            assert page.locator('#tuner-strings button[data-note="C3"]').count() == 1

            # 8. Zoom + Play / Pause / Stop
            page.click("#zoom-in")
            assert page.locator("#play-status").text_content() == "Ready"
            page.click("#zoom-out")
            assert page.locator("#play-status").text_content() == "Ready"

            page.click("#play")
            page.wait_for_function(
                "() => /Count|Bar/.test(document.getElementById('play-status').textContent)",
                timeout=5000,
            )
            page.click("#pause")
            assert page.locator("#play-status").text_content() == "Paused"
            page.click("#stop")
            assert page.locator("#play-status").text_content() == "Stopped"

            # 9. Upload two-movements.pdf (fake Audiveris) & switch movements
            two_mvt_pdf = tmp_path / "two-movements.pdf"
            two_mvt_pdf.write_bytes(b"%PDF-1.4 fake")
            page.click("#nav-add")
            page.set_input_files("#file", str(two_mvt_pdf))
            page.fill('input[name="title"]', "Two Movements")
            page.click("#add-go")

            page.wait_for_url("**/#practise/*", timeout=15000)
            page.wait_for_selector("#score svg", timeout=15000)
            page.wait_for_function(
                "() => document.getElementById('play-status').textContent === 'Ready'",
                timeout=15000,
            )
            assert page.locator("#movement-wrap").is_visible()
            assert page.locator("#movement option").count() == 2

            page.select_option("#movement", "1")
            page.wait_for_function(
                "() => document.getElementById('play-status').textContent === 'Ready' && document.querySelectorAll('#score svg').length >= 1",
                timeout=15000,
            )
            assert page.locator("#score svg").count() >= 1

            # 10. Restart server and verify persistence + Delete piece
            server.shutdown()
            server = _start_server()
            base_url = f"http://127.0.0.1:{server.server_port}"

            page.goto(base_url + "/#library")
            page.wait_for_selector(".piece", timeout=10000)
            titles = page.locator(".piece h2").all_text_contents()
            assert titles == ["Two Movements", "Orchestral Sample"]

            page.locator(".piece", has_text="Two Movements").get_by_role("button", name="Delete").click()
            page.wait_for_function(
                "() => document.querySelectorAll('.piece').length === 1",
                timeout=10000,
            )
            assert page.locator(".piece h2").all_text_contents() == ["Orchestral Sample"]

            browser.close()
    finally:
        server.shutdown()

    assert external_requests == [], f"Unexpected external requests: {external_requests}"
    assert page_errors == [], f"Page errors occurred: {page_errors}"
    assert console_errors == [], f"Console errors occurred: {console_errors}"
