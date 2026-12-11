# Notices

This project is licensed under the **GNU Affero General Public License v3.0** (see
[LICENSE](./LICENSE)). It runs as a network service, so AGPL §13 applies: if you let
other people use a modified version over a network, offer them its source. The page
footer links to this repository for that reason.

## Bundled or adapted third-party work

### Audiveris (AGPL-3.0)

The Docker image builds and bundles [Audiveris](https://github.com/Audiveris/audiveris),
the optical music recognition engine, unmodified, from the release tag in the
`AUDIVERIS_VERSION` build argument of the [Dockerfile](./Dockerfile) (currently 5.11.0).
`app.py` runs it as a separate command-line program.

### webmscore (GPL-3.0)

The Docker image installs [webmscore](https://github.com/LibreScore/webmscore) 1.2.1 from
npm (MuseScore compiled to WebAssembly, GPL-3.0 with MuseScore's font exception).
`mscz/convert.cjs` runs it in a separate Node process to read `.mscz` files and write
`.mscz`, MusicXML, MIDI and PDF. GPL-3.0 §13 allows combining GPL-3.0 code with AGPL-3.0 code.

### Tesseract OCR (Apache-2.0)

Audiveris bundles Tesseract to read text in scores. The image adds its English
language data, `eng.traineddata` from the
[tessdata 4.1.0](https://github.com/tesseract-ocr/tessdata/tree/4.1.0) release
(Apache-2.0).

### solfascribe-omr (MIT)

`omr.py` is a Python port of `src/audiveris.ts` from solfascribe-omr: its handling of
multi-movement output, per-sheet salvage and failure classes.

> MIT License
>
> Copyright (c) 2026 James Eissah Aidoo
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

### OpenSheetMusicDisplay 1.9.2 (BSD-3-Clause)

The practise screen bundles `static/vendor/opensheetmusicdisplay.min.js` (version 1.9.2)
so score rendering works completely offline without external CDN requests.

> BSD 3-Clause License
>
> Copyright 2019 PhonicScore
>
> Redistribution and use in source and binary forms, with or without modification, are
> permitted provided that the following conditions are met:
>
> 1. Redistributions of source code must retain the above copyright notice, this list of
> conditions and the following disclaimer.
>
> 2. Redistributions in binary form must reproduce the above copyright notice, this list
> of conditions and the following disclaimer in the documentation and/or other materials
> provided with the distribution.
>
> 3. Neither the name of the copyright holder nor the names of its contributors may be
> used to endorse or promote products derived from this software without specific prior
> written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY
> EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
> MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL
> THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
> SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT
> OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
> HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
> OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
> SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

### Tone.js 15.1.22 (MIT)

The practise screen bundles `static/vendor/Tone.js` (version 15.1.22) for transport
scheduling and offline playback.

> MIT License
>
> Copyright (c) 2014-2024 Yotam Mann
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

### Practice Studio consolidation (`waes538/musicxmlbygoogle`)

`static/transpose.js`, `static/instruments.js`, `static/tuner.js`, `static/drill.js`, and
`gemini_omr.py` consolidate and adapt features originally prototyped in `waes538/musicxmlbygoogle`
into `cellotutor` as dependency-free vanilla JS and Python stdlib modules under AGPL-3.0.

### Sample files in docs/examples

`GeneralUser Orchestral Example` comes from GeneralUser GS and was converted to the
other formats by LibreScore's mscz-api, which this repository started from. They are
used here as test fixtures.
