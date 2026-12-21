import io
import json
import socket
import urllib.error
import urllib.parse

import pytest

import app as app_module
import gemini_omr
from conftest import FAKE_AUDIVERIS, SAMPLE_MUSICXML


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setenv("AUDIVERIS_CMD", " ".join(FAKE_AUDIVERIS))
    monkeypatch.setenv("OMR_TIMEOUT_S", "30")
    monkeypatch.delenv("WEBMSCORE_CMD", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    return app_module.app.test_client()


def test_clean_xml_output_strips_fences_and_chatter():
    raw = (
        "Here is your score:\n```xml\n"
        "<score-partwise version=\"3.1\">"
        "<part-list><score-part id=\"P1\"><part-name>Cello</part-name></score-part></part-list>"
        "<part id=\"P1\"><measure number=\"1\"/></part>"
        "</score-partwise>\n```\nEnjoy!"
    )
    cleaned = gemini_omr.clean_xml_output(raw)
    assert cleaned.startswith("<?xml version=\"1.0\"")
    assert cleaned.endswith("</score-partwise>")
    assert "Here is your score" not in cleaned
    assert "Enjoy" not in cleaned
    validated = gemini_omr.validate_musicxml(cleaned)
    assert b"<score-partwise" in validated


@pytest.mark.parametrize("bad_xml", [
    "",
    "not xml at all",
    "<score-timewise/>",
    "<score-partwise version=\"3.1\"><broken",
    "<score-partwise version=\"3.1\"><part-list/></score-partwise>",
])
def test_validate_musicxml_rejects_invalid_inputs(bad_xml):
    with pytest.raises(gemini_omr.GeminiOmrError) as exc:
        gemini_omr.validate_musicxml(bad_xml)
    assert exc.value.status == 422


def test_endpoint_is_strictly_generativelanguage_https():
    url = gemini_omr._endpoint_url("gemini-2.5-flash")
    parsed = urllib.parse.urlparse(url)
    assert parsed.scheme == "https"
    assert parsed.netloc == "generativelanguage.googleapis.com"


def test_missing_api_key_returns_503_json_on_opt_in(client):
    assert client.get("/healthz").get_json()["gemini"] is False

    for path in ("/convert", "/api/pieces"):
        resp = client.post(
            path,
            data={"file": (io.BytesIO(b"%PDF-1.4 fake"), "score.pdf"), "omr_engine": "gemini"},
            content_type="multipart/form-data",
        )
        assert resp.status_code == 503
        body = resp.get_json()
        assert "GEMINI_API_KEY" in body["error"]
        assert body["kind"] == "gemini-not-configured"


def test_invalid_omr_engine_returns_400(client):
    resp = client.post(
        "/convert",
        data={"file": (io.BytesIO(b"%PDF-1.4 fake"), "score.pdf"), "omr_engine": "unknown"},
        content_type="multipart/form-data",
    )
    assert resp.status_code == 400
    assert "omr_engine" in resp.get_json()["error"]


def test_audiveris_remains_default_even_when_gemini_key_is_set(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "secret-key")
    assert client.get("/healthz").get_json()["gemini"] is True

    # Default upload without omr_engine uses Audiveris (fake_audiveris two-movements -> 2 movements)
    resp = client.post(
        "/api/pieces",
        data={"file": (io.BytesIO(b"%PDF-1.4 fake"), "two-movements.pdf")},
        content_type="multipart/form-data",
    )
    assert resp.status_code == 201
    assert len(resp.get_json()["movements"]) == 2


def test_mocked_gemini_omr_success_saves_piece(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-secret-api-key")
    monkeypatch.setenv("GEMINI_OMR_MODEL", "gemini-2.5-flash")
    captured = {}

    sample_xml = SAMPLE_MUSICXML.read_text(encoding="utf-8")

    class FakeResp:
        def __init__(self, data: bytes):
            self._data = data

        def read(self, n=-1):
            return self._data if n is None or n < 0 else self._data[:n]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def fake_urlopen(req, timeout=None):
        captured["url"] = req.full_url
        captured["headers"] = {k.lower(): v for k, v in req.header_items()}
        captured["timeout"] = timeout
        captured["body"] = json.loads(req.data.decode("utf-8"))
        payload = {
            "candidates": [{
                "content": {
                    "parts": [{"text": "```xml\n" + sample_xml + "\n```"}]
                }
            }]
        }
        return FakeResp(json.dumps(payload).encode("utf-8"))

    monkeypatch.setattr(gemini_omr._NO_REDIRECT_OPENER, "open", fake_urlopen)

    resp = client.post(
        "/api/pieces",
        data={
            "file": (io.BytesIO(b"%PDF-1.4 fake-pdf"), "cello-scan.pdf"),
            "omr_engine": "gemini",
            "title": "Gemini Transcribed Piece",
        },
        content_type="multipart/form-data",
    )
    assert resp.status_code == 201, resp.get_data(as_text=True)
    meta = resp.get_json()
    assert meta["title"] == "Gemini Transcribed Piece"
    assert meta["cello_part_id"] == "P19"

    parsed = urllib.parse.urlparse(captured["url"])
    assert parsed.scheme == "https"
    assert parsed.netloc == "generativelanguage.googleapis.com"
    assert "/models/gemini-2.5-flash:generateContent" in parsed.path
    assert captured["headers"]["x-goog-api-key"] == "test-secret-api-key"
    assert captured["timeout"] == 30.0
    sys_text = captured["body"]["systemInstruction"]["parts"][0]["text"]
    assert "Gemini Transcribed Piece" not in sys_text
    parts = captured["body"]["contents"][0]["parts"]
    assert parts[0]["inlineData"]["mimeType"] == "application/pdf"
    assert '"Gemini Transcribed Piece"' in parts[1]["text"]


def test_mocked_gemini_errors_never_leak_api_key(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "top-secret-key-value")

    def raise_429(req, timeout=None):
        raise urllib.error.HTTPError(
            req.full_url,
            429,
            "Too Many Requests",
            {},
            io.BytesIO(b'{"error": {"message": "RESOURCE_EXHAUSTED"}}'),
        )

    monkeypatch.setattr(gemini_omr._NO_REDIRECT_OPENER, "open", raise_429)
    resp = client.post(
        "/convert",
        data={"file": (io.BytesIO(b"%PDF-1.4 fake"), "scan.pdf"), "omr_engine": "gemini"},
        content_type="multipart/form-data",
    )
    assert resp.status_code == 429
    text = resp.get_data(as_text=True)
    assert "quota" in text.lower()
    assert "top-secret-key-value" not in text

    def raise_timeout(req, timeout=None):
        raise socket.timeout("timed out")

    monkeypatch.setattr(gemini_omr._NO_REDIRECT_OPENER, "open", raise_timeout)
    resp2 = client.post(
        "/convert",
        data={"file": (io.BytesIO(b"%PDF-1.4 fake"), "scan.pdf"), "omr_engine": "gemini"},
        content_type="multipart/form-data",
    )
    assert resp2.status_code == 422
    assert resp2.get_json()["kind"] == "timeout"


def test_model_name_strips_models_prefix(monkeypatch):
    monkeypatch.setenv("GEMINI_OMR_MODEL", "models/gemini-2.5-flash")
    assert gemini_omr.model_name() == "gemini-2.5-flash"
    monkeypatch.delenv("GEMINI_OMR_MODEL", raising=False)
    monkeypatch.setenv("GEMINI_MODEL", "models/gemini-2.5-pro")
    assert gemini_omr.model_name() == "gemini-2.5-pro"


def test_validate_musicxml_strips_xml_namespaces():
    namespaced = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<score-partwise xmlns="http://www.musicxml.org/ns/musicxml" version="3.1">'
        '<part-list><score-part id="P1"><part-name>Cello</part-name></score-part></part-list>'
        '<part id="P1"><measure number="1">'
        '<note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration></note>'
        '</measure></part></score-partwise>'
    )
    out = gemini_omr.validate_musicxml(namespaced)
    assert b'xmlns=' not in out
    import xml.etree.ElementTree as ET
    root = ET.fromstring(out)
    assert root.tag == "score-partwise"
    assert root.find("part").tag == "part"


def test_no_redirect_handler_and_response_size_cap(client, monkeypatch, tmp_path):
    handler = gemini_omr._NoRedirectHandler()
    assert handler.redirect_request(None, None, 302, "Found", {}, "https://evil.invalid/") is None

    monkeypatch.setenv("GEMINI_API_KEY", "secret-key")
    monkeypatch.setattr(gemini_omr, "MAX_RESPONSE_BYTES", 32)

    class HugeResp:
        def read(self, n=-1):
            return b"x" * (64 if n < 0 else n)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr(gemini_omr._NO_REDIRECT_OPENER, "open", lambda req, timeout=None: HugeResp())
    pdf = tmp_path / "scan.pdf"
    pdf.write_bytes(b"%PDF-1.4")
    with pytest.raises(gemini_omr.GeminiOmrError) as exc:
        gemini_omr.convert_score(pdf)
    assert exc.value.status == 502
    assert "limit" in exc.value.message


def test_validate_musicxml_rejects_entity_declaration():
    bad = '<!DOCTYPE score-partwise [<!ENTITY x "boom">]><score-partwise><part id="P1"/></score-partwise>'
    with pytest.raises(gemini_omr.GeminiOmrError) as exc:
        gemini_omr.validate_musicxml(bad)
    assert exc.value.status == 422
    assert "not allowed" in exc.value.message

