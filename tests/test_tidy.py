"""omr.tidy_score: merging a divisi passage Audiveris read as a separate part, and
showing staves it marked hidden per system."""
import xml.etree.ElementTree as ET

import omr

NOTE = ('<note><pitch><step>%s</step><octave>3</octave></pitch><duration>4</duration>'
        '<voice>%s</voice><type>whole</type>%s</note>')
REST = '<note><rest measure="yes"/><duration>4</duration><voice>1</voice></note>'


def _measure(number, body, hidden=False):
    details = ('<attributes><staff-details print-object="%s"/></attributes>'
               % ("no" if hidden else "yes"))
    return '<measure number="%s">%s%s</measure>' % (number, details, body)


def _score(cello, divisi, cello_numbers=None):
    """cello / divisi: {bar number: body}; bars missing from the dict are rests."""
    numbers = cello_numbers or [str(n) for n in range(1, 9)]
    cello_part = "".join(_measure(n, cello.get(n, REST), hidden=n in divisi)
                         for n in numbers)
    divisi_part = "".join(_measure(str(n), divisi.get(str(n), REST), hidden=str(n) not in divisi)
                          for n in range(1, 9))
    return ('<score-partwise version="4.0"><part-list>'
            '<score-part id="P1"><part-name>Piano</part-name></score-part>'
            '<score-part id="P2"><part-name>Voice</part-name></score-part></part-list>'
            '<part id="P1">%s</part><part id="P2">%s</part></score-partwise>'
            % (divisi_part, cello_part)).encode()


TWO_STAVES = (NOTE % ("E", "1", "<staff>1</staff>") + '<backup><duration>4</duration></backup>'
              + NOTE % ("C", "5", "<staff>2</staff>"))
CELLO = {str(n): NOTE % ("D", "1", "") for n in (1, 2, 3, 4, 7, 8)}


def _parts(xml):
    return ET.fromstring(xml).findall("part")


def test_divisi_part_is_merged_into_the_cello_part_as_two_voices():
    xml, notes = omr.tidy_score(_score(CELLO, {"5": TWO_STAVES, "6": TWO_STAVES}))
    parts = _parts(xml)
    assert [p.get("id") for p in parts] == ["P2"]
    assert [sp.get("id") for sp in ET.fromstring(xml).iter("score-part")] == ["P2"]
    bar5 = parts[0].findall("measure")[4]
    assert [(n.findtext("pitch/step"), n.findtext("voice")) for n in bar5.iter("note")] == [
        ("E", "1"), ("C", "2")]
    assert bar5.find(".//staff") is None and bar5.find(".//rest") is None
    assert omr._pitched_measures(parts[0]) == {str(n) for n in range(1, 9)}
    assert "merged Piano (bars 5, 6) into Voice" in notes[0]


def test_bar_missing_from_the_cello_part_is_inserted_in_order():
    numbers = ["1", "2", "3", "4", "6", "7", "8"]            # Audiveris skipped bar 5
    xml, _ = omr.tidy_score(_score(CELLO, {"5": TWO_STAVES}, cello_numbers=numbers))
    assert [m.get("number") for m in _parts(xml)[0].findall("measure")] == [
        str(n) for n in range(1, 9)]


def test_parts_that_play_together_are_not_merged():
    xml, notes = omr.tidy_score(_score(CELLO, {"1": TWO_STAVES}))   # bar 1 overlaps
    assert len(_parts(xml)) == 2 and not any("merged" in n for n in notes)


def test_a_named_single_staff_instrument_is_not_merged():
    # A full score hiding empty staves: the timpani plays only bars 5-6, but it has
    # a name of its own and one staff, so it is a real instrument.
    timpani = NOTE % ("A", "1", "")
    xml = _score(CELLO, {"5": timpani, "6": timpani}).replace(b">Piano<", b">Timp.<")
    out, notes = omr.tidy_score(xml)
    assert len(_parts(out)) == 2 and not any("merged" in n for n in notes)


def test_a_one_staff_generic_part_is_not_merged():
    one_staff = NOTE % ("A", "1", "")
    out, _ = omr.tidy_score(_score(CELLO, {"5": one_staff, "6": one_staff}))
    assert len(_parts(out)) == 2


def test_a_large_part_is_not_merged():
    duet = {str(n): TWO_STAVES for n in (5, 6, 7)}                  # 3 of 8 bars > 25%
    cello = {str(n): NOTE % ("D", "1", "") for n in (1, 2, 3, 4)}
    xml, _ = omr.tidy_score(_score(cello, duet))
    assert len(_parts(xml)) == 2


def test_hidden_staves_are_shown():
    xml, notes = omr.tidy_score(_score(CELLO, {"1": TWO_STAVES}))
    assert not [sd for sd in ET.fromstring(xml).iter("staff-details")
                if sd.get("print-object") == "no"]
    assert "showed staves Audiveris had hidden in some systems" in notes


def test_clean_score_is_returned_unchanged():
    from conftest import SAMPLE_MUSICXML
    data = SAMPLE_MUSICXML.read_bytes()
    assert omr.tidy_score(data) == (data, [])


def test_missing_part_list_does_not_crash():
    raw = (
        b'<score-partwise version="3.1">'
        b'<part id="P1"><measure number="1">'
        b'<note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration></note>'
        b'</measure></part></score-partwise>'
    )
    cleaned, notes = omr.tidy_score(raw)
    assert cleaned == raw
    assert notes == []


def test_namespaced_musicxml_is_tidied():
    ns_score = _score(CELLO, {"5": TWO_STAVES, "6": TWO_STAVES}).replace(
        b'<score-partwise version="4.0">',
        b'<score-partwise xmlns="http://www.musicxml.org/ns/musicxml" version="4.0">',
    )
    xml, notes = omr.tidy_score(ns_score)
    parts = _parts(xml)
    assert [p.get("id") for p in parts] == ["P2"]
    assert any("merged" in n for n in notes)


def test_tidy_score_rejects_entity_and_unexpected_doctype_but_allows_musicxml_doctype():
    import pytest

    valid_with_doctype = (
        b'<?xml version="1.0" encoding="UTF-8"?>\n'
        b'<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" '
        b'"http://www.musicxml.org/dtds/partwise.dtd">\n'
        b'<score-partwise version="3.1"><part id="P1"><measure number="1"/></part></score-partwise>'
    )
    assert omr.tidy_score(valid_with_doctype) == (valid_with_doctype, [])

    for bad in (
        b'<!DOCTYPE foo [<!ENTITY xxe "boom">]><score-partwise/>',
        b'<!DOCTYPE score-partwise [<!ENTITY xxe "boom">]><score-partwise/>',
        b'<!doctype html><html></html>',
        b'<!DOCTYPE score-partwise [<!ELEMENT score-partwise ANY>]><score-partwise/>',
    ):
        with pytest.raises(ValueError, match="not allowed"):
            omr.tidy_score(bad)

