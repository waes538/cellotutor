import json
import subprocess
from pathlib import Path

import score_tools


def test_convert_ignores_unknown_written_kind(monkeypatch):
    def fake_run(cmd, capture_output, timeout, check):
        jobs = json.loads(Path(cmd[1]).read_text(encoding="utf-8"))
        src = jobs[0]["input"]
        out_path = Path(jobs[0]["outputs"]["musicxml"])
        out_path.write_bytes(b"<score-partwise/>")
        stdout = json.dumps({"input": src, "written": ["musicxml", "bogus"], "errors": {}}).encode()
        return subprocess.CompletedProcess(cmd, 0, stdout=stdout, stderr=b"")

    monkeypatch.setenv("WEBMSCORE_CMD", "fake-webmscore")
    monkeypatch.setattr(score_tools.subprocess, "run", fake_run)

    out, errors = score_tools.convert({"Song.mscz": (b"data", "mscz")}, ["musicxml"])
    assert out == {"Song.musicxml": b"<score-partwise/>"}
    assert errors == []
