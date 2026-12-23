import os
import shutil

import pytest

import omr
from conftest import FAKE_AUDIVERIS


def _input(tmp_path, name):
    p = tmp_path / name
    p.write_bytes(b"%PDF-1.4 fake")
    return p


def test_single_movement(tmp_path):
    r = omr.convert_score(_input(tmp_path, "score.pdf"), tmp_path / "out", FAKE_AUDIVERIS, 30)
    assert r.ok and [p.name for p in r.movements] == ["score.mxl"]
    assert r.excluded_sheets == []


def test_every_movement_is_returned_in_order(tmp_path):
    r = omr.convert_score(_input(tmp_path, "two-movements.pdf"), tmp_path / "out", FAKE_AUDIVERIS, 30)
    assert [p.name for p in r.movements] == ["two-movements.mvt1.mxl", "two-movements.mvt2.mxl"]


def test_broken_page_is_salvaged(tmp_path):
    r = omr.convert_score(_input(tmp_path, "broken-page.pdf"), tmp_path / "out", FAKE_AUDIVERIS, 30)
    assert r.ok and r.excluded_sheets == [2]


def test_rhythm_abort_is_classified(tmp_path):
    r = omr.convert_score(_input(tmp_path, "rhythm.pdf"), tmp_path / "out", FAKE_AUDIVERIS, 30)
    assert not r.ok and r.failure.kind == "rhythm-analysis-abort"
    assert "no correct rhythm" in r.log_tail


def test_timeout_kills_the_run(tmp_path):
    r = omr.convert_score(_input(tmp_path, "hang.pdf"), tmp_path / "out", FAKE_AUDIVERIS, 1)
    assert not r.ok and r.failure.kind == "timeout"


def test_missing_binary(tmp_path):
    r = omr.convert_score(_input(tmp_path, "score.pdf"), tmp_path / "out", ["/nonexistent/Audiveris"], 5)
    assert not r.ok and "spawn error" in r.log_tail


@pytest.mark.parametrize("log, expected", [
    ("WARN Sheet Bue_m'ani#2 flagged as invalid.", [2]),
    ("WARN [Book#3] Error processing stub", [3]),
    ("INFO Sheet #4 processed without error", []),
    ("INFO all good", []),
])
def test_broken_sheets_of(log, expected):
    assert omr.broken_sheets_of(log) == expected


def test_total_sheets_of():
    assert omr.total_sheets_of("Book X with 12 sheets") == 12
    assert omr.total_sheets_of("Stub#1 ... Stub#7 ... image #3") == 7
    assert omr.total_sheets_of("nothing here") is None


def test_salvage_retry_uses_remaining_deadline_and_skips_when_exhausted(tmp_path, monkeypatch):
    calls = []
    now = [100.0]
    monkeypatch.setattr(omr.time, "monotonic", lambda: now[0])

    def fake_run_once(input_path, output_dir, command, timeout_s, sheets=None):
        calls.append((timeout_s, sheets))
        if sheets is None:
            now[0] += 12.0  # pass 1 consumed 12s of 30s -> 18s remaining
            return "Book with 3 sheets\nWARN Sheet A#2 flagged as invalid.", False, []
        return "ok", False, [output_dir / "salvaged.mxl"]

    monkeypatch.setattr(omr, "_run_once", fake_run_once)
    res = omr.convert_score(_input(tmp_path, "score.pdf"), tmp_path / "out", FAKE_AUDIVERIS, 30.0)
    assert res.ok and res.excluded_sheets == [2]
    assert calls == [(30.0, None), (18.0, [1, 3])]

    calls.clear()
    now[0] = 200.0

    def slow_pass_one(input_path, output_dir, command, timeout_s, sheets=None):
        calls.append((timeout_s, sheets))
        now[0] += 25.0  # only 5s remaining < MIN_RETRY_TIMEOUT_S
        return "Book with 3 sheets\nWARN Sheet A#2 flagged as invalid.", False, []

    monkeypatch.setattr(omr, "_run_once", slow_pass_one)
    res2 = omr.convert_score(_input(tmp_path, "score.pdf"), tmp_path / "out2", FAKE_AUDIVERIS, 30.0)
    assert not res2.ok
    assert calls == [(30.0, None)]


def test_collect_movements_ignores_symlinks_and_checks_relative_meta_inf(tmp_path):
    # Ancestor named META-INF must not suppress real outputs under directory.
    out = tmp_path / "META-INF" / "out"
    (out / "META-INF").mkdir(parents=True)
    real = out / "score.mxl"
    real.write_bytes(b"real")
    (out / "META-INF" / "container.xml").write_bytes(b"<container/>")
    outside = tmp_path / "outside.mxl"
    outside.write_bytes(b"outside")
    (out / "link.mxl").symlink_to(outside)

    assert omr.collect_movements(out) == [real]


def test_convert_score_filters_out_of_range_broken_sheets(tmp_path, monkeypatch):
    calls = []

    def fake_run_once(input_path, output_dir, command, timeout_s, sheets=None):
        calls.append(sheets)
        if sheets is None:
            return "Book with 3 sheets\nWARN Sheet A#99 flagged as invalid.\nWARN Sheet A#0 flagged as invalid.", False, []
        return "unexpected retry", False, [output_dir / "score.mxl"]

    monkeypatch.setattr(omr, "_run_once", fake_run_once)
    res = omr.convert_score(_input(tmp_path, "score.pdf"), tmp_path / "out", FAKE_AUDIVERIS, 30.0)
    assert not res.ok
    assert calls == [None]

