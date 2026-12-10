# cellotutor

A small self-hosted app for practising cello from the score. Add a **PDF or photo**
(read by [Audiveris](https://github.com/Audiveris/audiveris) 5.11.0), a **MuseScore**
file or a **MusicXML** file. It is saved on the server, at a slower **practice tempo**,
and opens on a **Practise** screen: the notation, playback, and a cursor that moves
with the sound. The cello part is drawn in red.

There is still an export for **Violy Creator Studio** (one file per part). It is
optional, under the tempo options on Add a piece. The app plays the piece itself.

## The three screens

* **Library** — every saved piece, with the date. Open it, download MusicXML / MIDI / PDF, or delete it. The list is still there after a restart.
* **Add a piece** — choose a file and, if you want, a title. Tempo choices, the optional Gemini OMR selector, and the Violy download sit under **Tempo and export options**.
* **Practise** — the score in the browser. Pick the **Movement** (when a score has more than one), **Part** (a cello is selected when the part name looks like one), and **Voice** (synthesised `cello`, `piano`, `strings`, `flute`, or `guitar`, defaulting to `cello`). **Play**, **Pause**, **Stop**. **Transpose** (`-12..+12` semitones) and **Clef** (`original`, `bass`, `tenor`, `alto`, `treble`) non-destructively re-notate OSMD rendering, Tone.js playback, Note Drill, and **Download transposed**. **Start at bar**, **Loop those bars**, a **count-in**, **Mute other parts**, and **Zoom − / +** for a music stand. Expand **Chromatic Tuner & Reference Tone** (autocorrelation pitch detection with live Concert A4 `432`/`440`/`442 Hz` switching, Cello/Violin/Viola/Guitar/Chromatic presets, and reference tone playback) or **Note-by-Note Drill** (Web MIDI + on-screen pitch buttons following the active transposed part). Space bar plays and pauses when you are not typing in a field.

The page is meant for a tablet on a stand: large buttons, and the score stays on a light background.

[OpenSheetMusicDisplay](https://github.com/opensheetmusicdisplay/opensheetmusicdisplay) 1.9.2
(draws the score and the cursor) and [Tone.js](https://github.com/Tonejs/Tone.js) 15.1.22
(the sound) are vendored locally in `static/vendor/`, so the app works offline with zero
CDN dependencies. See [NOTICE.md](./NOTICE.md).

## Getting started

### A. On your computer (Docker Compose)

Needs [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker
Engine) running. Pieces are stored in a named volume, `cellotutor-data`, mounted at
`/data` in the container. `docker compose down` stops the app and leaves the volume.
`docker compose down -v` deletes the library too.

From a copy of this repository:

```bash
git clone https://github.com/waes538/cellotutor.git
cd cellotutor
docker compose up -d --build     # first build is 10-15 minutes
```

Then open <http://localhost:8080>. Later:

```bash
docker compose up -d             # start again
docker compose logs -f app       # Audiveris output while a scan is read
docker compose down              # stop, keep the library
```

`docker compose pull && docker compose up -d` uses the image published from `main`
(`ghcr.io/waes538/cellotutor:latest`) instead of building. That image only has this
library once this version has been merged and the *Publish image* workflow has run.
Until then, build locally with `--build`.

The published image is built for Intel/AMD and for ARM (Apple silicon). Docker picks
the right one. Reading a scan needs about **3–4 GB of memory**; Compose sets a 5 GB
limit.

One container, without Compose (the volume is what makes the library survive):

```bash
docker run --rm -p 8080:8080 -v cellotutor-data:/data ghcr.io/waes538/cellotutor:latest
```

### B. Without Docker

Enough to add a MusicXML file and practise it. Photos and PDFs need Audiveris, which
is in the Docker image (a full Java install). MuseScore / MIDI / PDF output needs the
optional Node step below; without it the piece is still saved and still plays, from
the MusicXML.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
mkdir -p data
DATA_DIR="$PWD/data" python app.py
```

Open <http://localhost:8080>. Stop with Ctrl+C. Pieces stay in `./data`.

Optional, so Add a piece can also write `.mscz`, `.mid` and `.pdf`, and so a
`.mscz` upload can be read:

```bash
npm ci --prefix mscz
export WEBMSCORE_CMD="node $PWD/mscz/convert.cjs"
DATA_DIR="$PWD/data" python app.py
```

`DATA_DIR` defaults to `/data`, which is right for the container and usually not
writable on a Mac. Set it, as above, when you run from a virtualenv.

### C. GitHub Codespaces

1. On the repository page, **Code > Codespaces > Create codespace on main**.
2. Wait until it is up (it pulls the image, or builds it, 10–15 minutes, if the pull fails).
3. Open the **Ports** tab and open **cellotutor (8080)**. Leave the port private.
4. Stop the codespace when you are done. The library lives in the Compose volume of that codespace.

A 2-core machine is enough. Audiveris wants the memory that machine has (8 GB). Personal accounts have a monthly Codespaces allowance; delete codespaces you no longer need.

### D. Other hosts

Anything that runs a Docker image works. Give it about **3–4 GB** for Audiveris, and
mount a persistent disk on `/data` (`DATA_DIR=/data`) or the library disappears when
the container does. The app has no login: anyone who can reach it can use it and can
read the saved pieces. Keep a hosted copy private, or put it behind the host's own
sign-in.

Google Cloud Run example (the disk is ephemeral unless you add a volume):

```bash
gcloud run deploy cellotutor --image ghcr.io/waes538/cellotutor:latest \
  --region europe-west2 --memory 4Gi --cpu 2 --timeout 900 --concurrency 1
```

Concurrency 1 matches the single worker: one score is converted at a time.

## Using it

1. **Add a piece.** Leave the tempo options closed to keep the defaults: the first marked tempo minus 20 BPM (never below 20), or 40 BPM when the score has no tempo. A label is written above that first marking.
2. The app opens **Practise**. Press **Play**. You should hear the notes and see a blue bar move across all the staves. The red notes are the cello part; change **Part** if it picked the wrong one.
3. Drag **Tempo** to go slower or faster. It keeps later tempo changes in the score in proportion.
4. **Library** lists the piece. Restart the container (or `python app.py`) and it is still there.
5. Compare a scan with the PDF download before trusting it. Optical recognition makes mistakes. When something had to be fixed, skipped, or could not be written, Practise shows **Conversion notes**.

## Endpoints

| Route | What it does |
| ----- | ------------ |
| `GET /` | The app |
| `GET /healthz` | `{"status": "ok", "audiveris": true, "webmscore": true, "gemini": false}` |
| `GET /api/pieces` | Saved pieces, newest first |
| `POST /api/pieces` | Convert and save. Same fields as `/convert` except `format` is ignored: the full set is saved (MusicXML, and MIDI / PDF / MuseScore when webmscore is available) |
| `GET /api/pieces/<id>` | One piece (title, date, parts, files) |
| `DELETE /api/pieces/<id>` | Delete it |
| `GET /api/pieces/<id>/files/<name>` | Download one saved file |
| `POST /convert` | Download the conversion. `format=all` (the default) is also saved. `musicxml`, `mxl` and `violy` are downloads only |

`POST /convert` and `POST /api/pieces` fields:

| Field | Values |
| ----- | ------ |
| `file` | PDF, PNG, JPG or TIFF (read by Audiveris or optional Gemini); `.mscz`/`.mscx`; `.musicxml`/`.xml`/`.mxl` (default limit 40 MB) |
| `omr_engine` | `audiveris` (default) or `gemini` (opt-in multimodal OMR when `GEMINI_API_KEY` is set; returns HTTP 503 if unset) |
| `format` | `/convert` only. `all` (default): zip of `.mscz`, `.musicxml`, `.mid`, `.pdf` · `musicxml` · `mxl` · `violy` |
| `title` | Optional library title. For `violy`, also written into every part |
| `slow_by` | Play the first marked tempo this many BPM slower (default `20`) |
| `default_tempo` | Tempo when the score has none (default `40`) |
| `tempo` | Optional: force the first tempo to this BPM (wins over both above) |
| `composer` | `violy` only, optional |
| `mscz` | `violy` only: `1` (default) also writes a `.mscz` per part, `0` skips it |

* `all` and `violy` always return a zip with a READ-ME. `musicxml` and `mxl` return one file, or a zip when the score has several movements.
* The `.pdf` is engraved by MuseScore from what was read. For a scan, compare it with the original.
* Audiveris sometimes reads a short divisi passage as a separate part. The app merges that back into the real part and lists the bars in the READ-ME (and under **Conversion notes**). Audiveris's log is printed in the server output (`docker compose logs -f app`).
* If Audiveris can't read some pages, it retries without them. The missing page numbers are in the `X-Excluded-Sheets` header and the READ-ME.
* Failures return JSON `{"error", "kind", "log_tail"}` with HTTP 422 (or HTTP 503 when `omr_engine=gemini` is requested without `GEMINI_API_KEY`). `kind` is one of `rhythm-analysis-abort`, `unreadable-input`, `timeout`, `omr-failed`, `gemini-not-configured`, `unsupported-score` or `violy-split-failed`. A library folder that can't be written returns HTTP 500.

```bash
curl -F file=@score.musicxml -F title='Evening song' http://localhost:8080/api/pieces
curl -F file=@score.pdf -OJ http://localhost:8080/convert
curl -F file=@song.mscz -F format=violy -F tempo=60 -OJ http://localhost:8080/convert
```

Each piece is a directory `$DATA_DIR/pieces/<id>/` with `meta.json` and the files. Do not edit those by hand while the app is writing one.

## Practice tempo

The first tempo is stored slower than written, because the Practise slider (and many other practice apps) is happier speeding a piece up than starting at concert tempo:

* The **first tempo** is the marked tempo **minus 20 BPM** (never below 20), or **40 BPM** if the score has none. "Force a tempo" sets an exact number.
* **Every original marking stays**, and later tempo changes are left as written. A label goes above the first marking.
* Tempos are quarter-note BPM, as MusicXML counts them (a dotted quarter = 60 in 6/8 is 90 quarter beats).
* On Add a piece, **Keep the score's own tempo** (or `slow_by=0` and an empty `default_tempo`) leaves it.

The Practise tempo slider starts at that saved tempo. Moving it scales the whole piece, including later changes, and the cursor uses the same clock as the sound.

A MuseScore file with no visible tempo marking counts as unmarked, even if MuseScore would play it at a hidden default.

## Violy Creator Studio export

Optional. **Download Violy export** on Add a piece (or `POST /convert` with `format=violy`) returns a zip for [creator.violy.app](https://creator.violy.app). It is not added to the library. The requirements below were found by testing (October 2026), not from Violy's documentation:

* **One MusicXML per part**, split with `violy_export.py`.
* **The part id must be `P1`.** Any other id crashes Violy's renderer.
* **Real notes.** A part with no measures is refused.
* **Uncompressed** `.musicxml`, not `.mxl`.
* **Title and composer** are written into the files. You still have to **pick them from Violy's lists** in the form.
* **A `.mscz` per part** is included, written by [webmscore](https://github.com/LibreScore/webmscore). Violy accepts them (tested October 2026).
* **Tempo** is copied into every part, because MuseScore and Audiveris only mark the top one, and Violy will not play slower than the file.
* A part with three staves does not render in Violy. A two-staff piano part is shown on one staff.

The splitter also runs on its own (standard library only):

```bash
python violy_export.py score.musicxml outdir --title "My Piece" --composer "Someone" --slow-by 20 --unmarked-tempo 40
```

Check the notation before uploading. In Violy's form, attach a MusicXML and click *Preview*.

## Configuration

| Variable | Default | Meaning |
| -------- | ------- | ------- |
| `DATA_DIR` | `/data` | Library root. Compose mounts a volume here. Use a writable directory outside Docker |
| `PORT` | `8080` | |
| `AUDIVERIS_CMD` | `/opt/audiveris/bin/Audiveris` | |
| `OMR_TIMEOUT_S` | `800` | Seconds before an Audiveris or Gemini OMR run is killed |
| `MAX_UPLOAD_MB` | `40` | |
| `WEBMSCORE_CMD` | `node /opt/mscz/convert.cjs` in the image | Unset means no `.mscz`, MIDI or PDF output and no `.mscz` input. Practise still works from MusicXML |
| `GEMINI_API_KEY` | unset | Optional Google AI Studio / Gemini API key enabling `omr_engine=gemini` |
| `GEMINI_OMR_MODEL` | `gemini-2.5-flash` | Gemini model used when `omr_engine=gemini` is requested |

## Development

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
npm ci --prefix mscz            # optional: enables the webmscore tests
python -m pytest -v tests       # Python + Playwright E2E (if playwright is installed)
node --test tests/js/*.test.mjs # JS unit tests (timeline, transpose, instruments, tuner, drill)
```

The tests use a stand-in for Audiveris (`tests/fake_audiveris.py`) and the sample score in
`docs/examples/`, so they need no Java. The **Docker smoke test** in GitHub Actions
builds the real image and converts the sample PDF (with real Audiveris) and the sample
`.mscz`, plus checks `/api/pieces` persistence across container restarts.

| File | Role |
| ---- | ---- |
| `app.py` | Flask app: library, `/convert`, and concurrency guards |
| `library.py` | Saved pieces under `DATA_DIR` (atomic `meta.json` writes) |
| `static/` | Library, Add a piece, Practise (vendored OSMD 1.9.2 + Tone.js 15.1.22, `timeline.js`, `transpose.js`, `instruments.js`, `tuner.js`, `drill.js`) |
| `omr.py` | Runs Audiveris: movements, retry without broken pages, failure kinds |
| `gemini_omr.py` | Optional stdlib-only Gemini multimodal OMR client (`omr_engine=gemini`) |
| `violy_export.py` | Splits a score into Violy-ready single-part files; the practice-tempo rule |
| `score_tools.py`, `mscz/convert.cjs` | `.mscz` / MusicXML / MIDI / PDF via webmscore in Node |

## Licence

AGPL-3.0 (see [LICENSE](./LICENSE)), matching Audiveris. Third-party parts and their
licences are listed in [NOTICE.md](./NOTICE.md). The page footer links here so a
network copy can offer its source (AGPL §13).

`waes538/cellotutor` is the canonical v1 studio repository, consolidating practice tools
(transposition, instrument timbres, chromatic tuner, note-by-note drill, and optional
Gemini OMR) originally prototyped in `waes538/musicxmlbygoogle` into clean vanilla JS
and Python. This repository started as a copy of LibreScore's mscz-api; that code
has been replaced and remains in the git history.
