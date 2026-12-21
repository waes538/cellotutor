import test from "node:test";
import assert from "node:assert/strict";
import {
  noteNameForMidi,
  buildTargets,
  createDrill,
  currentTarget,
  submitPitch,
  accuracyPercent,
  isFinished,
  MidiInputManager,
} from "../../static/drill.js";

const SAMPLE_NOTES = [
  { id: "r1", midiPitch: 60, isRest: true, staff: 1, timeInBeats: 0, measureNumber: 1 },
  { id: "n2", midiPitch: 55, isRest: false, staff: 1, timeInBeats: 1, measureNumber: 1 },
  { id: "n1", midiPitch: 48, isRest: false, staff: 1, timeInBeats: 0, measureNumber: 1 },
  { id: "n3", midiPitch: 36, isRest: false, staff: 2, timeInBeats: 2, measureNumber: 2 },
];

test("noteNameForMidi formats standard MIDI pitches", () => {
  assert.equal(noteNameForMidi(36), "C2");
  assert.equal(noteNameForMidi(43), "G2");
  assert.equal(noteNameForMidi(57), "A3");
  assert.equal(noteNameForMidi(60), "C4");
  assert.equal(noteNameForMidi(66), "F#4");
});

test("createDrill excludes rests, sorts chronologically, and respects staff filter", () => {
  const all = createDrill(SAMPLE_NOTES, "both");
  assert.deepEqual(all.targets.map((t) => t.midiPitch), [48, 55, 36]);
  assert.equal(all.targets[0].noteName, "C3");
  assert.equal(buildTargets(SAMPLE_NOTES, "right").length, 2);
  assert.equal(buildTargets(SAMPLE_NOTES, "left").length, 1);
});

test("submitPitch does not advance on wrong pitch, advances on right pitch, and computes accuracy", () => {
  let state = createDrill(SAMPLE_NOTES, "right");
  assert.equal(accuracyPercent(state), 100);
  assert.equal(isFinished(state), false);
  assert.equal(currentTarget(state).midiPitch, 48);

  // Wrong attempt
  state = submitPitch(state, 50);
  assert.equal(state.index, 0);
  assert.equal(state.attempts, 1);
  assert.equal(state.correct, 0);
  assert.equal(state.lastResult.correct, false);
  assert.equal(state.lastResult.played, 50);
  assert.equal(accuracyPercent(state), 0);

  // Right attempt for first note
  state = submitPitch(state, 48);
  assert.equal(state.index, 1);
  assert.equal(state.attempts, 2);
  assert.equal(state.correct, 1);
  assert.equal(state.lastResult.correct, true);
  assert.equal(accuracyPercent(state), 50);
  assert.equal(currentTarget(state).midiPitch, 55);

  // Right attempt for second note -> finished
  state = submitPitch(state, 55);
  assert.equal(isFinished(state), true);
  assert.equal(currentTarget(state), null);
  assert.equal(accuracyPercent(state), 67);

  // Submitting after finish is a no-op
  const after = submitPitch(state, 60);
  assert.deepEqual(after, state);
});

test("MidiInputManager decodes NoteOn and NoteOff MIDI messages safely in Node", () => {
  const received = [];
  const mgr = new MidiInputManager((ev) => received.push(ev));
  mgr.handleMidiMessage({ data: new Uint8Array([0x90, 48, 100]) });
  mgr.handleMidiMessage({ data: new Uint8Array([0x90, 48, 0]) });
  mgr.handleMidiMessage({ data: new Uint8Array([0x80, 55, 64]) });

  assert.equal(received.length, 3);
  assert.equal(received[0].pitch, 48);
  assert.equal(received[0].isNoteOn, true);
  assert.equal(received[1].isNoteOn, false);
  assert.equal(received[2].pitch, 55);
  assert.equal(received[2].isNoteOn, false);
  assert.equal(mgr.getActiveDevice(), null);
  mgr.destroy();
});

test("buildTargets excludes staff 3+ from right, left, and both, keeping it only in all", () => {
  const notes = [
    { id: "s1", midiPitch: 60, isRest: false, staff: 1, timeInBeats: 0, measureNumber: 1 },
    { id: "s2", midiPitch: 48, isRest: false, staff: 2, timeInBeats: 1, measureNumber: 1 },
    { id: "s3", midiPitch: 36, isRest: false, staff: 3, timeInBeats: 2, measureNumber: 1 },
  ];
  assert.deepEqual(buildTargets(notes, "right").map((t) => t.id), ["s1"]);
  assert.deepEqual(buildTargets(notes, "left").map((t) => t.id), ["s2"]);
  assert.deepEqual(buildTargets(notes, "both").map((t) => t.id), ["s1", "s2"]);
  assert.deepEqual(buildTargets(notes, "all").map((t) => t.id), ["s1", "s2", "s3"]);
});

test("MidiInputManager guards init against destroy race and clears stale input handlers", async () => {
  const origNavigator = globalThis.navigator;
  let resolveAccess;
  const input1 = { name: "Keys 1", onmidimessage: null };
  const input2 = { name: "Keys 2", onmidimessage: null };
  const access = {
    onstatechange: null,
    inputs: new Map([["1", input1]]),
  };

  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      requestMIDIAccess: () => new Promise((resolve) => { resolveAccess = resolve; }),
    },
  });

  try {
    // Race: destroy() called before requestMIDIAccess resolves
    const mgrRace = new MidiInputManager(() => {});
    mgrRace.destroy();
    resolveAccess(access);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(input1.onmidimessage, null);
    assert.equal(access.onstatechange, null);

    // Setup + reconnect clears stale input1 handler
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { requestMIDIAccess: async () => access },
    });
    const mgrLive = new MidiInputManager(() => {});
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(typeof input1.onmidimessage, "function");
    access.inputs = new Map([["2", input2]]);
    mgrLive.setupInputs();
    assert.equal(input1.onmidimessage, null);
    assert.equal(typeof input2.onmidimessage, "function");
    mgrLive.destroy();
    assert.equal(input2.onmidimessage, null);
  } finally {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: origNavigator });
  }
});

