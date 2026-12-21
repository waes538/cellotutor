import io
import shutil
import threading
import time
import urllib.request
import zipfile
import xml.etree.ElementTree as ET

import pytest
from werkzeug.serving import make_server

import app as app_module
from conftest import EXAMPLES, FAKE_AUDIVERIS, SAMPLE_MUSICXML, SAMPLE_MXL, WEBMSCORE_HELPER

SAMPLE_MSCZ = EXAMPLES / "GeneralUser Orchestral Example.mscz"
HAVE_WEBMSCORE = (shutil.which("node") is not None
                  and (WEBMSCORE_HELPER.parent / "node_modules" / "webmscore").is_dir())
needs_webmscore = pytest.mark.skipif(not HAVE_WEBMSCORE, reason="needs node and `npm ci` in mscz/")


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setenv("AUDIVERIS_CMD", " ".join(FAKE_AUDIVERIS))
    monkeypatch.setenv("OMR_TIMEOUT_S", "30")
    monkeypatch.delenv("WEBMSCORE_CMD", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    return app_module.app.test_client()


@pytest.fixture
def webmscore(monkeypatch):
    monkeypatch.setenv("WEBMSCORE_CMD", "node %s" % WEBMSCORE_HELPER)


def _post(client, name="score.pdf", data=b"%PDF-1.4 fake", **form):
    body = {"file": (io.BytesIO(data), name), **form}
    return client.post("/convert", data=body, content_type="multipart/form-data")


def _zip(response):
    assert response.status_code == 200, response.get_data(as_text=True)
    return zipfile.ZipFile(io.BytesIO(response.data))


def _sound_tempi(xml):
    return [s.get("tempo") for s in ET.fromstring(xml).iter("sound") if s.get("tempo")]


def test_index_and_healthz(client, monkeypatch):
    page = client.get("/").data
    assert b"Library" in page and b"Add a piece" in page and b"Practise" in page
    assert b"Tempo and export options" in page
    assert b"cdn.jsdelivr.net" not in page
    assert b"/static/vendor/opensheetmusicdisplay.min.js" in page
    assert b"/static/vendor/Tone.js" in page
    for asset in (
        "/static/vendor/opensheetmusicdisplay.min.js",
        "/static/vendor/Tone.js",
        "/static/timeline.js",
        "/static/transpose.js",
        "/static/instruments.js",
        "/static/tuner.js",
        "/static/drill.js",
        "/static/practise.js",
        "/static/app.js",
    ):
        assert client.get(asset).status_code == 200, asset
    body = client.get("/healthz").get_json()
    assert body == {"status": "ok", "audiveris": True, "webmscore": False, "gemini": False}

    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    assert client.get("/healthz").get_json()["gemini"] is True


# --- format=all (default) ---------------------------------------------------

def test_all_is_the_default_and_says_when_webmscore_is_missing(client):
    z = _zip(_post(client))
    assert sorted(z.namelist()) == ["READ-ME.txt", "score.musicxml"]
    readme = z.read("READ-ME.txt").decode()
    assert "WEBMSCORE_CMD is not set" in readme and "optical music recognition" in readme


@needs_webmscore
def test_all_formats_from_a_pdf(client, webmscore):
    z = _zip(_post(client))
    assert sorted(z.namelist()) == ["READ-ME.txt", "score.mid", "score.mscz",
                                    "score.musicxml", "score.pdf"]
    assert z.read("score.pdf")[:4] == b"%PDF" and z.read("score.mid")[:4] == b"MThd"
    assert _sound_tempi(z.read("score.musicxml")) == ["40"]   # unmarked -> practice 40
    assert "Problems" not in z.read("READ-ME.txt").decode()


@needs_webmscore
def test_all_formats_from_a_musescore_file(client, webmscore):
    z = _zip(_post(client, "My Song.mscz", SAMPLE_MSCZ.read_bytes()))
    assert sorted(z.namelist()) == ["My_Song.mid", "My_Song.mscz", "My_Song.musicxml",
                                    "My_Song.pdf", "READ-ME.txt"]
    assert "optical music recognition" not in z.read("READ-ME.txt").decode()


@needs_webmscore
def test_musescore_file_with_tempo_untouched_converts_from_the_original(client, webmscore):
    z = _zip(_post(client, "song.mscz", SAMPLE_MSCZ.read_bytes(), slow_by="0", default_tempo=""))
    assert _sound_tempi(z.read("song.musicxml")) == []
    assert "song.mscz" in z.namelist() and "song.pdf" in z.namelist()


def test_musescore_file_needs_webmscore(client):
    r = _post(client, "song.mscz", SAMPLE_MSCZ.read_bytes())
    assert r.status_code == 503 and "MuseScore" in r.get_json()["error"]


# --- musicxml / mxl ---------------------------------------------------------

def test_musicxml_is_uncompressed_and_gets_the_practice_tempo(client):
    r = _post(client, format="musicxml")
    assert r.status_code == 200 and r.headers["Content-Disposition"].endswith("score.musicxml")
    assert _sound_tempi(r.data) == ["40"]


def test_mxl_is_a_valid_container(client):
    r = _post(client, format="mxl")
    assert r.headers["Content-Disposition"].endswith("score.mxl")
    z = zipfile.ZipFile(io.BytesIO(r.data))
    root_file = ET.fromstring(z.read("META-INF/container.xml")).find(".//rootfile").get("full-path")
    assert ET.fromstring(z.read(root_file)).tag == "score-partwise"


def test_mxl_escapes_xml_special_chars_in_container():
    import app as app_mod
    blob = app_mod._mxl('Bach & "Sons".musicxml', b"<score-partwise/>")
    z = zipfile.ZipFile(io.BytesIO(blob))
    root_file = ET.fromstring(z.read("META-INF/container.xml")).find(".//rootfile").get("full-path")
    assert root_file == 'Bach & "Sons".musicxml'
    assert z.read(root_file) == b"<score-partwise/>"


def test_multiple_movements_come_back_as_zip(client):
    names = _zip(_post(client, "two-movements.pdf", format="musicxml")).namelist()
    assert names == ["two-movements.mvt1.musicxml", "two-movements.mvt2.musicxml"]


@pytest.mark.parametrize("sample", [SAMPLE_MUSICXML, SAMPLE_MXL])
def test_musicxml_upload_skips_audiveris(client, monkeypatch, sample):
    monkeypatch.setenv("AUDIVERIS_CMD", "/nonexistent/Audiveris")
    r = _post(client, "piece" + sample.suffix, sample.read_bytes(), format="musicxml",
              slow_by="0", default_tempo="")
    assert r.status_code == 200 and ET.fromstring(r.data).tag == "score-partwise"
    assert "X-Excluded-Sheets" not in r.headers


# --- format=violy -----------------------------------------------------------

def test_violy_zip_without_mscz(client):
    z = _zip(_post(client, format="violy", title="Sample Piece", composer="A. Composer"))
    parts = [n for n in z.namelist() if n.endswith(".musicxml")]
    assert len(parts) == 20 and parts[0] == "Sample_Piece-01-Piccolo.musicxml"
    readme = z.read("READ-ME-violy.txt").decode()
    assert "'Sample Piece'" in readme and "Violy's lists" in readme
    assert "No .mscz files were made" in readme and "WEBMSCORE_CMD is not set" in readme
    assert ET.fromstring(z.read(parts[0])).find("part").get("id") == "P1"


def test_violy_from_a_musicxml_upload(client):
    z = _zip(_post(client, "piece.musicxml", SAMPLE_MUSICXML.read_bytes(), format="violy", mscz="0"))
    assert len([n for n in z.namelist() if n.endswith(".musicxml")]) == 20


def test_violy_with_movements_uses_folders(client):
    names = _zip(_post(client, "two-movements.pdf", format="violy", mscz="0")).namelist()
    assert "movement-1/Untitled-01-Piccolo.musicxml" in names
    assert "movement-2/Untitled-20-Contrabasses.musicxml" in names


@needs_webmscore
def test_violy_zip_with_mscz(client, webmscore):
    z = _zip(_post(client, format="violy"))
    mscz = sorted(n for n in z.namelist() if n.endswith(".mscz"))
    assert len(mscz) == 20 and mscz[0] == "Untitled-01-Piccolo.mscz"
    inner = zipfile.ZipFile(io.BytesIO(z.read(mscz[0])))
    assert any(n.endswith(".mscx") for n in inner.namelist())
    assert "Violy accepts them" in z.read("READ-ME-violy.txt").decode()


def test_violy_defaults_to_40_bpm_for_an_unmarked_score(client):
    z = _zip(_post(client, format="violy", mscz="0"))
    assert _sound_tempi(z.read("Untitled-19-Violoncellos.musicxml")) == ["40"]
    assert "minus 20 BPM, or 40 BPM if the score has none" in z.read("READ-ME-violy.txt").decode()


def test_violy_forced_tempo(client):
    z = _zip(_post(client, format="violy", mscz="0", tempo="66"))
    assert _sound_tempi(z.read("Untitled-19-Violoncellos.musicxml")) == ["66"]
    assert "forced to 66 BPM" in z.read("READ-ME-violy.txt").decode()


def test_violy_empty_default_tempo_leaves_unmarked_score_alone(client):
    z = _zip(_post(client, format="violy", mscz="0", default_tempo=""))
    assert _sound_tempi(z.read("Untitled-19-Violoncellos.musicxml")) == []


# --- reporting and errors ---------------------------------------------------

@pytest.mark.parametrize("fmt", ["all", "violy"])
def test_excluded_pages_are_reported(client, fmt):
    r = _post(client, "broken-page.pdf", format=fmt, mscz="0")
    assert r.headers["X-Excluded-Sheets"] == "2"
    readme = next(n for n in _zip(r).namelist() if n.startswith("READ-ME"))
    assert "page(s) 2" in _zip(r).read(readme).decode()


@pytest.mark.parametrize("kwargs, status, fragment", [
    ({"name": "score.docx"}, 400, "Unsupported file type"),
    ({"format": "midi"}, 400, "format must be"),
    ({"name": "rhythm.pdf"}, 422, "rhythm analysis"),
    ({"name": "bad.mxl", "data": b"not a zip"}, 422, "Could not read"),
])
def test_errors(client, kwargs, status, fragment):
    r = _post(client, **kwargs)
    assert r.status_code == status and fragment in r.get_json()["error"]


@pytest.mark.parametrize("field", ["tempo", "slow_by", "default_tempo"])
@pytest.mark.parametrize("value", ["fast", "-5", "999"])
def test_bad_tempo(client, field, value):
    r = _post(client, **{field: value})
    assert r.status_code == 400 and field in r.get_json()["error"]


def test_missing_file(client):
    r = client.post("/convert", data={}, content_type="multipart/form-data")
    assert r.status_code == 400


def test_convert_all_preserves_title_in_library(client):
    r = _post(client, "score.pdf", b"%PDF-1.4 fake", title="Bach Suite No. 1")
    assert r.status_code == 200
    pieces = client.get("/api/pieces").get_json()
    assert len(pieces) == 1
    assert pieces[0]["title"] == "Bach Suite No. 1"


def test_healthz_and_library_stay_responsive_during_omr(monkeypatch, tmp_path):
    monkeypatch.setenv("AUDIVERIS_CMD", " ".join(FAKE_AUDIVERIS))
    monkeypatch.setenv("OMR_TIMEOUT_S", "1.5")
    monkeypatch.delenv("WEBMSCORE_CMD", raising=False)
    monkeypatch.setenv("DATA_DIR", str(tmp_path))

    server = make_server("127.0.0.1", 0, app_module.app, threaded=True)
    port = server.server_port
    srv_thread = threading.Thread(target=server.serve_forever, daemon=True)
    srv_thread.start()

    omr_done = threading.Event()
    omr_statuses = []

    def post_slow_omr():
        boundary = "----CellotutorBoundary"
        body = (
            f"--{boundary}\r\n"
            'Content-Disposition: form-data; name="file"; filename="hang.pdf"\r\n'
            "Content-Type: application/pdf\r\n\r\n"
        ).encode() + b"%PDF-1.4 fake\r\n" + f"--{boundary}--\r\n".encode()
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/convert",
            data=body,
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                omr_statuses.append(resp.status)
        except urllib.error.HTTPError as exc:
            omr_statuses.append(exc.code)
        finally:
            omr_done.set()

    try:
        worker = threading.Thread(target=post_slow_omr, daemon=True)
        worker.start()
        time.sleep(0.25)

        t0 = time.monotonic()
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/healthz", timeout=2) as r:
            assert r.status == 200
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2) as r:
            assert r.status == 200
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/pieces", timeout=2) as r:
            assert r.status == 200
        elapsed = time.monotonic() - t0
        assert elapsed < 0.8, f"endpoints blocked during OMR ({elapsed:.2f}s)"
        assert omr_done.wait(timeout=10)
        assert omr_statuses == [422]
    finally:
        server.shutdown()


def test_convert_unsupported_score_returns_422(client):
    r = _post(client, "timewise.musicxml", b"<score-timewise/>", format="musicxml")
    assert r.status_code == 422
    assert r.get_json()["kind"] == "unsupported-score"


def test_rejected_upload_extension_does_not_save_to_disk(monkeypatch, tmp_path):
    class FakeUpload:
        filename = "bad.docx"

        def save(self, _path):
            raise AssertionError("save() must not be called for rejected extensions")

    with app_module.app.test_request_context("/convert", method="POST", data={}):
        with pytest.raises(app_module.ConvertError) as exc:
            app_module._read_upload(FakeUpload(), tmp_path)
    assert exc.value.status == 400


def test_log_sanitizes_control_chars_and_deduplicates_movement_names(client, monkeypatch, tmp_path, capsys):
    def fake_convert(data_path, out_dir, cmd, timeout_s):
        d1 = out_dir / "a"
        d2 = out_dir / "b"
        d1.mkdir(parents=True)
        d2.mkdir(parents=True)
        xml = b'<score-partwise version="3.1"><part id="P1"><measure number="1"/></part></score-partwise>'
        m1 = d1 / "score.mxl"
        m2 = d2 / "score.mxl"
        m1.write_bytes(xml)
        m2.write_bytes(xml)
        return app_module.omr.OmrResult(movements=[m1, m2], log_tail="ok")

    class FakeUpload:
        filename = "bad\r\nforged.pdf"

        def save(self, path):
            path.write_bytes(b"%PDF-1.4")

    monkeypatch.setattr(app_module.omr, "convert_score", fake_convert)
    with app_module.app.test_request_context("/convert", method="POST", data={}):
        movements, _res, _orig = app_module._read_upload(FakeUpload(), tmp_path)
    assert [name for name, _xml in movements] == ["score.musicxml", "score-2.musicxml"]
    err = capsys.readouterr().err
    assert "bad forged.pdf" in err
    assert "bad\r\nforged.pdf" not in err

    r = _post(client, "multi.pdf", b"%PDF-1.4", format="musicxml", slow_by="0", default_tempo="")
    assert _zip(r).namelist() == ["score.musicxml", "score-2.musicxml"]


def test_non_finite_tempo_and_unsafe_xml_return_422(client):
    inf_xml = (
        b'<score-partwise version="3.1"><part id="P1"><measure number="1">'
        b'<direction><sound tempo="inf"/></direction></measure></part></score-partwise>'
    )
    r = _post(client, "inf.musicxml", inf_xml, format="musicxml", slow_by="20")
    assert r.status_code == 422

    entity_xml = b'<!DOCTYPE score-partwise [<!ENTITY x "boom">]><score-partwise/>'
    r2 = _post(client, "xxe.musicxml", entity_xml, format="musicxml")
    assert r2.status_code == 422
    assert r2.get_json()["kind"] == "unreadable-input"


def test_overflow_error_mapped_to_422(client, monkeypatch):
    def boom(*_args, **_kwargs):
        raise OverflowError("tempo overflow")

    monkeypatch.setattr(app_module, "set_score_tempo", boom)
    r = _post(client, "piece.musicxml", SAMPLE_MUSICXML.read_bytes(), format="musicxml")
    assert r.status_code == 422
    assert r.get_json()["kind"] == "unsupported-score"

