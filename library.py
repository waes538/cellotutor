"""
library.py - the saved pieces on disk.

Each piece is a directory under ``$DATA_DIR/pieces/<id>/`` (DATA_DIR defaults to
/data) with a meta.json and the MusicXML, MIDI, PDF and MuseScore files from the
conversion. The directory is the whole of the library: it survives a restart when
DATA_DIR is a mounted volume.
"""
import json
import os
import re
import secrets
import shutil
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

from violy_export import reject_unsafe_xml, strip_xml_namespaces

_ID = re.compile(r"^[a-f0-9]{16}$")
_CELLO = re.compile(r"violoncell|\bcello|\bcelli\b|\bvc\b", re.IGNORECASE)
_FILE_SUFFIXES = {".musicxml", ".mid", ".pdf", ".mscz", ".txt"}


class NotFound(Exception):
    """No such piece, or a file that is not one of its saved scores."""


def data_root() -> Path:
    return Path(os.environ.get("DATA_DIR", "/data"))


def is_cello(name: str) -> bool:
    """True when a part name, abbreviation or instrument name is a cello."""
    return bool(_CELLO.search(name or ""))


def _pieces_root() -> Path:
    path = data_root() / "pieces"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _piece_dir(piece_id: str) -> Path:
    if not _ID.fullmatch(piece_id or ""):
        raise NotFound(piece_id)
    return data_root() / "pieces" / piece_id


def _parse(xml: bytes):
    """MusicXML as an element tree with namespaces removed, for reading only."""
    reject_unsafe_xml(xml)
    root = ET.fromstring(xml)
    strip_xml_namespaces(root)
    return root


def _child_text(elem, tag: str) -> str:
    if elem is None:
        return ""
    for child in elem:
        if child.tag == tag and (child.text or "").strip():
            return child.text.strip()
    return ""


def parts_from_xml(xml: bytes):
    """[{id, name, cello}] in score order. ``cello`` is the part to emphasise."""
    root = _parse(xml)
    part_list = next((c for c in root if c.tag == "part-list"), None)
    parts = []
    if part_list is None:
        return parts
    for sp in part_list:
        if sp.tag != "score-part":
            continue
        name = _child_text(sp, "part-name")
        abbr = _child_text(sp, "part-abbreviation")
        instrument = ""
        for child in sp:
            if child.tag == "score-instrument":
                instrument = _child_text(child, "instrument-name")
                break
        label = name or instrument or (sp.get("id") or "Part")
        parts.append({
            "id": sp.get("id") or "",
            "name": label,
            "cello": is_cello(" ".join([name, abbr, instrument])),
        })
    return parts


def title_from_xml(xml: bytes) -> str:
    root = _parse(xml)
    work = next((c for c in root if c.tag == "work"), None)
    for text in (_child_text(work, "work-title"), _child_text(root, "movement-title")):
        if text:
            return text[:140]
    return ""


def first_tempo(xml: bytes):
    """The first finite MusicXML sound tempo, in quarter-note BPM, or None."""
    import math
    for el in _parse(xml).iter("sound"):
        raw = el.get("tempo")
        if not raw:
            continue
        try:
            val = float(raw)
        except ValueError:
            continue
        if math.isfinite(val):
            return val
    return None


def notice_from_readme(text: str) -> str:
    """The warnings worth showing: missed pages, conversion problems, tidy notes."""
    heads = ("WARNING", "Problems:", "Fixed after reading")
    out = []
    on = False
    for line in text.splitlines():
        if any(line.startswith(head) for head in heads):
            on = True
            out.append(line)
            continue
        if on and (line.startswith("* ") or line.startswith("  ")):
            out.append(line)
        else:
            on = False
    return "\n".join(out).strip()


def _safe_name(name: str) -> str:
    base = Path(name).name
    base = re.sub(r"[^A-Za-z0-9._ -]+", "_", base).strip("._ ")
    if not base:
        return "file"
    if len(base) <= 120:
        return base
    suffix = Path(base).suffix
    if suffix and len(suffix) < 120:
        limit = 120 - len(suffix)
        stem = Path(base).stem[:limit].rstrip("._ ") or "file"
        return stem[:limit] + suffix
    return base[:120]


def _safe_names(names) -> dict:
    used = set()
    mapping = {}
    for name in names:
        safe = _safe_name(name)
        if safe in used:
            suffix = Path(safe).suffix
            if not (suffix and len(suffix) < 120):
                suffix = ""
            stem = safe[:len(safe) - len(suffix)] if suffix else safe
            counter = 2
            while True:
                tag = "-%d" % counter
                limit = max(1, 120 - len(suffix) - len(tag))
                candidate = ((stem[:limit].rstrip("._ ") or "file")[:limit] + tag + suffix)[:120]
                if candidate not in used:
                    safe = candidate
                    break
                counter += 1
        used.add(safe)
        mapping[name] = safe
    return mapping


def _pretty_filename(filename: str) -> str:
    stem = Path(filename or "").stem
    stem = re.sub(r"_+", " ", stem)
    stem = re.sub(r"\s+", " ", stem).strip()
    return stem[:140] or "Untitled"


def _movements(files, stored=None):
    if stored is None:
        stored = _safe_names(files)
    xmls = sorted((n for n in files if Path(n).suffix.lower() == ".musicxml"),
                  key=lambda n: stored[n])
    movements = []
    for name in xmls:
        orig_stem = Path(name).stem
        label_stem = Path(stored[name]).stem
        entry = {"label": label_stem, "files": {"musicxml": stored[name]}}
        for kind, ext in (("midi", ".mid"), ("pdf", ".pdf"), ("mscz", ".mscz")):
            for original, safe in stored.items():
                if Path(original).stem == orig_stem and Path(original).suffix.lower() == ext:
                    entry["files"][kind] = safe
                    break
        movements.append(entry)
    return movements


def save_converted(title: str, source_filename: str, files: dict) -> dict:
    """Write one converted piece (the ``format=all`` file set) and return its meta."""
    xml_names = sorted(n for n in files if Path(n).suffix.lower() == ".musicxml")
    if not xml_names:
        raise ValueError("The conversion produced no MusicXML.")
    first = files[xml_names[0]]
    parts = parts_from_xml(first)
    readme_name = next((n for n in files if Path(n).name.startswith("READ-ME")), None)
    notice = ""
    if readme_name:
        notice = notice_from_readme(files[readme_name].decode("utf-8", "replace"))
    chosen = (title or "").strip() or title_from_xml(first) or _pretty_filename(source_filename)
    stored = _safe_names(files)
    meta = {
        "id": secrets.token_hex(8),
        "title": chosen[:140],
        "created": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
        "source_filename": Path(source_filename or "score").name[:180],
        "practice_bpm": first_tempo(first),
        "parts": parts,
        "cello_part_id": next((p["id"] for p in parts if p["cello"]), None),
        "notice": notice or None,
        "movements": _movements(files, stored=stored),
    }
    dest = _pieces_root() / meta["id"]
    dest.mkdir()
    try:
        for name, blob in files.items():
            (dest / stored[name]).write_bytes(blob)
        meta_text = json.dumps(meta, indent=2, ensure_ascii=False) + "\n"
        tmp_meta = dest / ("meta.json.tmp.%d.%s" % (os.getpid(), secrets.token_hex(4)))
        tmp_meta.write_text(meta_text, encoding="utf-8")
        os.replace(tmp_meta, dest / "meta.json")
    except Exception:
        shutil.rmtree(dest, ignore_errors=True)
        raise
    return meta


def list_pieces():
    """Every saved piece, newest first. A directory without meta.json is ignored."""
    items = []
    root = _pieces_root()
    for child in root.iterdir():
        if child.is_symlink() or not child.is_dir() or not _ID.fullmatch(child.name):
            continue
        meta_path = child / "meta.json"
        if meta_path.is_symlink() or not meta_path.is_file():
            continue
        try:
            data = json.loads(meta_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(data, dict):
            items.append(data)
    items.sort(key=lambda meta: meta.get("created") or "", reverse=True)
    return items


def _checked_piece_dir(piece_id: str) -> Path:
    directory = _piece_dir(piece_id)
    if directory.is_symlink() or not directory.is_dir():
        raise NotFound(piece_id)
    if not directory.resolve().is_relative_to(_pieces_root().resolve()):
        raise NotFound(piece_id)
    return directory


def get_piece(piece_id: str) -> dict:
    directory = _checked_piece_dir(piece_id)
    path = directory / "meta.json"
    if path.is_symlink() or not path.is_file():
        raise NotFound(piece_id)
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        raise NotFound(piece_id) from e


def delete_piece(piece_id: str) -> None:
    path = _checked_piece_dir(piece_id)
    shutil.rmtree(path)


def file_path(piece_id: str, filename: str) -> Path:
    """A saved score file inside the piece directory. Nothing outside it."""
    directory = _checked_piece_dir(piece_id)
    name = Path(filename).name
    if name != filename or Path(name).suffix.lower() not in _FILE_SUFFIXES:
        raise NotFound(filename)
    path = directory / name
    if path.is_symlink() or not path.is_file():
        raise NotFound(filename)
    if not path.resolve().is_relative_to(directory.resolve()):
        raise NotFound(filename)
    return path
