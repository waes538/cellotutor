import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DOMParser, XMLSerializer } from "./xml_dom_helper.mjs";
import {
  CLEF_LABELS,
  stepToMidi,
  fifthsToKeyName,
  transposeFifths,
  transposePitch,
  transposeMusicXml,
} from "../../static/transpose.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOM_OPTS = { DOMParser, XMLSerializer };

const SIMPLE_SCORE = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list>
    <score-part id="P1"><part-name>Cello</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>0</fifths><mode>major</mode></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>F</sign><line>4</line></clef>
      </attributes>
      <harmony>
        <root><root-step>C</root-step></root>
        <kind>major</kind>
      </harmony>
      <note>
        <pitch><step>C</step><octave>3</octave></pitch>
        <duration>1</duration><type>quarter</type>
      </note>
      <note>
        <pitch><step>F</step><alter>1</alter><octave>3</octave></pitch>
        <duration>1</duration><type>quarter</type>
        <accidental>sharp</accidental>
      </note>
      <note>
        <pitch><step>B</step><alter>-1</alter><octave>2</octave></pitch>
        <duration>1</duration><type>quarter</type>
        <accidental>flat</accidental>
      </note>
      <note><rest/><duration>1</duration><type>quarter</type></note>
    </measure>
  </part>
</score-partwise>`;

const GRAND_STAFF_SCORE = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>0</fifths></key>
        <staves>2</staves>
        <clef number="1"><sign>G</sign><line>2</line></clef>
        <clef number="2"><sign>F</sign><line>4</line></clef>
      </attributes>
      <note><pitch><step>E</step><octave>5</octave></pitch><duration>4</duration><staff>1</staff></note>
      <note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration><staff>2</staff></note>
    </measure>
  </part>
</score-partwise>`;

test("stepToMidi, fifthsToKeyName, and transposeFifths behave accurately", () => {
  assert.equal(stepToMidi("C", 0, 4), 60);
  assert.equal(stepToMidi("A", 0, 4), 69);
  assert.equal(stepToMidi("F", 1, 3), 54);
  assert.equal(fifthsToKeyName(2, "major"), "D Major");
  assert.equal(fifthsToKeyName(-3, "minor"), "C Minor");
  assert.equal(transposeFifths(0, 2), 2);
  assert.equal(transposeFifths(0, -3), 3);
  assert.equal(transposeFifths(0, 3), -3);
  assert.equal(transposeFifths(-3, 2), -1);
  assert.equal(CLEF_LABELS.tenor, "tenor clef");
});

test("0 semitones with original clef returns original XML untouched", () => {
  const res = transposeMusicXml(SIMPLE_SCORE, 0, "original", DOM_OPTS);
  assert.equal(res.transposed, false);
  assert.equal(res.musicXml, SIMPLE_SCORE);
  assert.equal(res.fifths, 0);
  assert.equal(res.keyName, "C Major");
});

test("transposing +2 updates key signature, note pitches, harmony, and strips stale <accidental>", () => {
  const res = transposeMusicXml(SIMPLE_SCORE, 2, "original", DOM_OPTS);
  assert.equal(res.transposed, true);
  assert.equal(res.fifths, 2);
  assert.equal(res.keyName, "D Major");

  const doc = new DOMParser().parseFromString(res.musicXml, "text/xml");
  assert.equal(doc.querySelector("key > fifths").textContent, "2");
  assert.equal(doc.querySelector("harmony > root > root-step").textContent, "D");

  const notes = doc.querySelectorAll("note");
  // C3 + 2 = D3
  assert.equal(notes[0].querySelector("pitch > step").textContent, "D");
  assert.equal(notes[0].querySelector("pitch > octave").textContent, "3");
  assert.equal(notes[0].querySelector("pitch > alter"), null);

  // F#3 + 2 = G#3 (alter=1, old <accidental>sharp</accidental> MUST be removed)
  assert.equal(notes[1].querySelector("pitch > step").textContent, "G");
  assert.equal(notes[1].querySelector("pitch > alter").textContent, "1");
  assert.equal(notes[1].querySelector("accidental"), null);

  // Bb2 + 2 = C3 (alter removed, old <accidental>flat</accidental> MUST be removed)
  assert.equal(notes[2].querySelector("pitch > step").textContent, "C");
  assert.equal(notes[2].querySelector("pitch > octave").textContent, "3");
  assert.equal(notes[2].querySelector("pitch > alter"), null);
  assert.equal(notes[2].querySelector("accidental"), null);
});

test("transposing +1 strips stale <accidental> when F# becomes G natural", () => {
  const res = transposeMusicXml(SIMPLE_SCORE, 1, "original", DOM_OPTS);
  const doc = new DOMParser().parseFromString(res.musicXml, "text/xml");
  const fSharpNote = doc.querySelectorAll("note")[1];
  assert.equal(fSharpNote.querySelector("pitch > step").textContent, "G");
  assert.equal(fSharpNote.querySelector("pitch > alter"), null);
  assert.equal(fSharpNote.querySelector("accidental"), null);
});

test("semitones clamp to [-12, +12]", () => {
  const up = transposeMusicXml(SIMPLE_SCORE, 24, "original", DOM_OPTS);
  const docUp = new DOMParser().parseFromString(up.musicXml, "text/xml");
  // C3 + 12 = C4
  assert.equal(docUp.querySelectorAll("note")[0].querySelector("pitch > octave").textContent, "4");

  const down = transposeMusicXml(SIMPLE_SCORE, -20, "original", DOM_OPTS);
  const docDown = new DOMParser().parseFromString(down.musicXml, "text/xml");
  // C3 - 12 = C2
  assert.equal(docDown.querySelectorAll("note")[0].querySelector("pitch > octave").textContent, "2");
});

test("clef override re-notates single-staff and grand-staff scores appropriately", () => {
  // Single-staff score: tenor clef with 0 semitones keeps pitches and changes clef to C/4
  const tenor = transposeMusicXml(SIMPLE_SCORE, 0, "tenor", DOM_OPTS);
  assert.equal(tenor.transposed, true);
  const docTenor = new DOMParser().parseFromString(tenor.musicXml, "text/xml");
  assert.equal(docTenor.querySelector("clef > sign").textContent, "C");
  assert.equal(docTenor.querySelector("clef > line").textContent, "4");
  // Existing accidental preserved when semitones === 0
  assert.equal(docTenor.querySelectorAll("note")[1].querySelector("accidental").textContent, "sharp");

  // Grand-staff score: choosing alto clef targets the nearer stave (staff 2 around C3) and keeps staff 1 in treble
  const grandAlto = transposeMusicXml(GRAND_STAFF_SCORE, 0, "alto", DOM_OPTS);
  const docGrand = new DOMParser().parseFromString(grandAlto.musicXml, "text/xml");
  const clefs = docGrand.querySelectorAll("clef");
  assert.equal(clefs[0].querySelector("sign").textContent, "G");
  assert.equal(clefs[1].querySelector("sign").textContent, "C");
  assert.equal(clefs[1].querySelector("line").textContent, "3");
});

test("invalid XML throws an error", () => {
  assert.throws(() => transposeMusicXml("<score-partwise><broken>", 2, "original", DOM_OPTS), /not valid MusicXML/);
});

test("transposes orchestral sample score cleanly while preserving percussion clefs", () => {
  const samplePath = path.resolve(__dirname, "../../docs/examples/GeneralUser_Orchestral_Example_FULLSCORE.musicxml");
  const xml = fs.readFileSync(samplePath, "utf8");
  const res = transposeMusicXml(xml, 2, "tenor", DOM_OPTS);
  assert.equal(res.transposed, true);
  assert.equal(res.fifths, -1); // Eb (-3) + 2 -> F (-1)
  assert.equal(res.keyName, "F Major");

  const doc = new DOMParser().parseFromString(res.musicXml, "text/xml");
  const parts = doc.querySelectorAll("part");
  assert.equal(parts.length, 20);
  // P19 Violoncellos shifted from -3 to -1 and F/4 to C/4
  const cello = parts[18];
  assert.equal(cello.querySelector("key > fifths").textContent, "-1");
  assert.equal(cello.querySelector("clef > sign").textContent, "C");
  assert.equal(cello.querySelector("clef > line").textContent, "4");
  // P11 Snare Drum remains percussion clef
  const snare = parts[10];
  assert.equal(snare.querySelector("clef > sign").textContent, "percussion");
});

test("transposing a keyless score inserts <key><fifths> and preserves XML namespaces", () => {
  const keylessXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise xmlns="http://www.musicxml.org/ns/musicxml" version="3.1">
  <part-list><score-part id="P1"><part-name>Cello</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>F</sign><line>4</line></clef>
      </attributes>
      <note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration></note>
    </measure>
  </part>
</score-partwise>`;

  const res = transposeMusicXml(keylessXml, 2, "original", DOM_OPTS);
  assert.equal(res.transposed, true);
  assert.equal(res.fifths, 2);
  assert.equal(res.keyName, "D Major");

  const doc = new DOMParser().parseFromString(res.musicXml, "text/xml");
  const keyEl = doc.querySelector("attributes > key");
  assert.ok(keyEl);
  assert.equal(keyEl.namespaceURI, "http://www.musicxml.org/ns/musicxml");
  assert.equal(keyEl.querySelector("fifths").textContent, "2");
  assert.equal(keyEl.querySelector("fifths").namespaceURI, "http://www.musicxml.org/ns/musicxml");
  assert.equal(doc.querySelector("note > pitch > step").textContent, "D");

  // C# (alter=1) created element also inherits namespaceURI
  const upOne = transposeMusicXml(keylessXml, 1, "original", DOM_OPTS);
  const docOne = new DOMParser().parseFromString(upOne.musicXml, "text/xml");
  const alterEl = docOne.querySelector("note > pitch > alter");
  assert.ok(alterEl);
  assert.equal(alterEl.namespaceURI, "http://www.musicxml.org/ns/musicxml");
});

test("invalid non-finite <alter> and <key-alter> are not masked as 0", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Cello</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><key-step>F</key-step><key-alter>bad</key-alter></key>
        <clef><sign>F</sign><line>4</line></clef>
      </attributes>
      <note><pitch><step>C</step><alter>abc</alter><octave>3</octave></pitch><duration>4</duration></note>
      <note><pitch><step>D</step><octave>3</octave></pitch><duration>4</duration></note>
    </measure>
  </part>
</score-partwise>`;
  const res = transposeMusicXml(xml, 2, "original", DOM_OPTS);
  const doc = new DOMParser().parseFromString(res.musicXml, "text/xml");
  assert.equal(doc.querySelector("key > key-step").textContent, "F");
  assert.equal(doc.querySelector("key > key-alter").textContent, "bad");
  const notes = doc.querySelectorAll("note");
  assert.equal(notes[0].querySelector("pitch > step").textContent, "C");
  assert.equal(notes[0].querySelector("pitch > alter").textContent, "abc");
  assert.equal(notes[1].querySelector("pitch > step").textContent, "E");
});

test("transposes <cancel> fifths alongside <fifths> and keeps key-step parts from getting synthetic fifths", () => {
  const cancelXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Cello</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><cancel>-1</cancel><fifths>0</fifths></key>
        <clef><sign>F</sign><line>4</line></clef>
      </attributes>
      <note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration></note>
    </measure>
  </part>
</score-partwise>`;
  const res = transposeMusicXml(cancelXml, 2, "original", DOM_OPTS);
  const doc = new DOMParser().parseFromString(res.musicXml, "text/xml");
  assert.equal(doc.querySelector("key > cancel").textContent, "1");
  assert.equal(doc.querySelector("key > fifths").textContent, "2");

  const keyStepXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Cello</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><key-step>F</key-step><key-alter>1</key-alter></key>
        <clef><sign>F</sign><line>4</line></clef>
      </attributes>
      <note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration></note>
    </measure>
  </part>
</score-partwise>`;
  const ksRes = transposeMusicXml(keyStepXml, 2, "original", DOM_OPTS);
  const ksDoc = new DOMParser().parseFromString(ksRes.musicXml, "text/xml");
  assert.equal(ksDoc.querySelector("key > fifths"), null);
  assert.equal(ksDoc.querySelector("key > key-step").textContent, "G");
});

test("stripNoteAccidentals uses localName when nodeName is prefixed", () => {
  const doc = new DOMParser().parseFromString(SIMPLE_SCORE, "text/xml");
  const note = doc.querySelectorAll("note")[1];
  const acc = note.querySelector("accidental");
  // Simulate a prefixed DOM element where nodeName includes a namespace prefix.
  Object.defineProperty(note, "nodeName", { value: "mx:note", configurable: true });
  Object.defineProperty(note, "localName", { value: "note", configurable: true });
  Object.defineProperty(acc, "nodeName", { value: "mx:accidental", configurable: true });
  Object.defineProperty(acc, "localName", { value: "accidental", configurable: true });
  const xml = new XMLSerializer().serializeToString(doc);
  assert.ok(xml.includes("accidental"));
  // Call transposePitch directly via the exported helper.
  const pitch = note.querySelector("pitch");
  transposePitch(pitch, { step: "step", alter: "alter", octave: "octave" }, 2, 2);
  assert.equal(note.querySelector("accidental"), null);
});

