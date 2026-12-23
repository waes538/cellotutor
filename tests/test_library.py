import io

import pytest

import app as app_module
import library
from conftest import FAKE_AUDIVERIS, SAMPLE_MUSICXML

TINY = b"""<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <work><work-title>Stored Title</work-title></work>
  <part-list>
    <score-part id="P1">
      <part-name>Piano</part-name>
      <score-instrument id="P1-I1"><instrument-name>Piano</instrument-name></score-instrument>
    </score-part>
    <score-part id="P2">
      <part-name>Violoncello</part-name>
      <part-abbreviation>Vc.</part-abbreviation>
    </score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>1</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>
      <note><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>
      <note><pitch><step>G</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>
      <note><pitch><step>C</step><octave>5</octave></pitch><duration>1</duration><type>quarter</type></note>
    </measure>
  </part>
  <part id="P2">
    <measure number="1">
      <attributes><divisions>1</divisions>
        <clef><sign>F</sign><line>4</line></clef>
      </attributes>
      <note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration><type>whole</type></note>
    </measure>
  </part>
</score-partwise>
"""

UNTITLED = b"""<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list>
    <score-part id="P1"><part-name>Cello</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>1</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>F</sign><line>4</line></clef>
      </attributes>
      <note><pitch><step>G</step><octave>2</octave></pitch><duration>4</duration><type>whole</type></note>
    </measure>
  </part>
</score-partwise>
"""


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setenv("AUDIVERIS_CMD", " ".join(FAKE_AUDIVERIS))
    monkeypatch.setenv("OMR_TIMEOUT_S", "30")
    monkeypatch.delenv("WEBMSCORE_CMD", raising=False)
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    return app_module.app.test_client()


def _piece(client, name="piece.musicxml", data=TINY, **form):
    body = {"file": (io.BytesIO(data), name), **form}
    return client.post("/api/pieces", data=body, content_type="multipart/form-data")


def _convert(client, name="piece.musicxml", data=TINY, **form):
    body = {"file": (io.BytesIO(data), name), **form}
    return client.post("/convert", data=body, content_type="multipart/form-data")


def test_cello_names():
    assert library.is_cello("Violoncellos")
    assert library.is_cello("Cello")
    assert library.is_cello("Vc.")
    assert library.is_cello("violoncello I")
    assert not library.is_cello("Violin")
    assert not library.is_cello("Viola")
    assert not library.is_cello("Piccolo")
    assert not library.is_cello("Voice")


def test_add_lists_opens_and_deletes(client, tmp_path):
    created = _piece(client, title="Evening Song")
    assert created.status_code == 201, created.get_json()
    meta = created.get_json()
    assert meta["title"] == "Evening Song"
    assert meta["practice_bpm"] == 40
    cello = next(p for p in meta["parts"] if p["cello"])
    assert cello["name"] == "Violoncello" and cello["id"] == "P2"
    assert meta["cello_part_id"] == "P2"
    assert len(meta["movements"]) == 1
    musicxml = meta["movements"][0]["files"]["musicxml"]

    listed = client.get("/api/pieces").get_json()
    assert [p["id"] for p in listed] == [meta["id"]]
    assert client.get("/api/pieces/" + meta["id"]).get_json()["title"] == "Evening Song"

    downloaded = client.get("/api/pieces/%s/files/%s" % (meta["id"], musicxml))
    assert downloaded.status_code == 200
    assert b"score-partwise" in downloaded.data
    assert b'sound tempo="40"' in downloaded.data or b"sound tempo='40'" in downloaded.data

    folder = tmp_path / "pieces" / meta["id"]
    assert (folder / "meta.json").is_file()
    assert (folder / musicxml).is_file()

    # A new client, same DATA_DIR: the piece is still there after a restart.
    again = app_module.app.test_client()
    assert [p["id"] for p in again.get("/api/pieces").get_json()] == [meta["id"]]

    assert client.delete("/api/pieces/" + meta["id"]).status_code == 204
    assert client.get("/api/pieces/" + meta["id"]).status_code == 404
    assert client.get("/api/pieces").get_json() == []
    assert not folder.exists()


def test_title_comes_from_the_score_then_the_filename(client):
    from_score = _piece(client).get_json()
    assert from_score["title"] == "Stored Title"
    from_name = _piece(client, "Evening Song.musicxml", UNTITLED).get_json()
    assert from_name["title"] == "Evening Song"
    assert from_name["parts"][0]["cello"] is True
    listed = client.get("/api/pieces").get_json()
    assert [p["id"] for p in listed] == [from_name["id"], from_score["id"]]


def test_missing_and_unsafe_ids(client):
    created = _piece(client).get_json()
    assert client.get("/api/pieces/not-an-id").status_code == 404
    assert client.get("/api/pieces/" + "ab" * 8).status_code == 404
    assert client.delete("/api/pieces/" + "cd" * 8).status_code == 404
    assert client.get("/api/pieces/%s/files/meta.json" % created["id"]).status_code == 404
    assert client.get("/api/pieces/%s/files/nope.musicxml" % created["id"]).status_code == 404
    missing = client.post("/api/pieces", data={}, content_type="multipart/form-data")
    assert missing.status_code == 400
    rejected = _piece(client, "notes.docx", b"nope")
    assert rejected.status_code == 400
    assert len(client.get("/api/pieces").get_json()) == 1


def test_full_convert_is_saved_and_other_formats_are_not(client):
    saved = _convert(client, "From Convert.musicxml", UNTITLED)
    assert saved.status_code == 200
    pieces = client.get("/api/pieces").get_json()
    assert len(pieces) == 1 and pieces[0]["title"] == "From Convert"
    violy = _convert(client, format="violy", mscz="0")
    assert violy.status_code == 200
    assert len(client.get("/api/pieces").get_json()) == 1
    musicxml_only = _convert(client, "Other.musicxml", UNTITLED, format="musicxml")
    assert musicxml_only.status_code == 200
    assert len(client.get("/api/pieces").get_json()) == 1


def test_a_scan_with_two_movements_is_saved(client):
    created = _piece(client, "two-movements.pdf", b"%PDF-1.4 fake")
    assert created.status_code == 201, created.get_data(as_text=True)
    meta = created.get_json()
    assert len(meta["movements"]) == 2
    # The orchestral sample Audiveris stands in for has a cello part.
    assert any(p["cello"] and "Violoncello" in p["name"] for p in meta["parts"])
    for mov in meta["movements"]:
        got = client.get("/api/pieces/%s/files/%s" % (meta["id"], mov["files"]["musicxml"]))
        assert got.status_code == 200 and b"score-partwise" in got.data


def test_sample_musicxml_marks_the_cello_part(client):
    meta = _piece(client, "orchestra.musicxml", SAMPLE_MUSICXML.read_bytes(),
                  slow_by="0", default_tempo="").get_json()
    assert meta["practice_bpm"] is None
    names = [p["name"] for p in meta["parts"] if p["cello"]]
    assert names == ["Violoncellos"]


def test_meta_json_is_written_atomically_with_no_temp_leftovers(client, tmp_path):
    created = _piece(client, title="Atomic Check")
    assert created.status_code == 201
    meta = created.get_json()
    folder = tmp_path / "pieces" / meta["id"]
    names = {p.name for p in folder.iterdir()}
    assert "meta.json" in names
    assert not any(".tmp" in n for n in names)


def test_convert_remember_uses_custom_title(client):
    resp = _convert(client, "From Convert.musicxml", UNTITLED, title="Custom Remembered Title")
    assert resp.status_code == 200
    pieces = client.get("/api/pieces").get_json()
    assert len(pieces) == 1
    assert pieces[0]["title"] == "Custom Remembered Title"


def test_safe_name_preserves_suffix_and_save_converted_deduplicates(monkeypatch, tmp_path):
    long_a = "a" * 130 + "-1.musicxml"
    long_b = "a" * 130 + "-2.musicxml"
    safe = library._safe_name(long_a)
    assert len(safe) <= 120 and safe.endswith(".musicxml")

    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    meta = library.save_converted("Long", long_a, {long_a: UNTITLED, long_b: UNTITLED})
    stored = [m["files"]["musicxml"] for m in meta["movements"]]
    assert len(stored) == 2 and len(set(stored)) == 2
    assert all(name.endswith(".musicxml") and len(name) <= 120 for name in stored)


def test_list_pieces_skips_symlinks_non_id_dirs_and_non_dicts(monkeypatch, tmp_path):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    pieces = tmp_path / "pieces"
    pieces.mkdir()
    valid = library.save_converted("Valid", "valid.musicxml", {"valid.musicxml": UNTITLED})

    # Non-ID directory
    non_id = pieces / "not-an-id"
    non_id.mkdir()
    (non_id / "meta.json").write_text('{"id": "x"}', encoding="utf-8")

    # Symlink directory with valid ID format
    target = tmp_path / "outside"
    target.mkdir()
    (target / "meta.json").write_text('{"id": "outside"}', encoding="utf-8")
    (pieces / "0123456789abcdef").symlink_to(target)

    # Valid ID directory with non-dict JSON
    bad_json = pieces / "fedcba9876543210"
    bad_json.mkdir()
    (bad_json / "meta.json").write_text("[1, 2, 3]", encoding="utf-8")

    listed = library.list_pieces()
    assert [p["id"] for p in listed] == [valid["id"]]
