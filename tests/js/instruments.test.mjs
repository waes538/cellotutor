import test from "node:test";
import assert from "node:assert/strict";
import { INSTRUMENTS, voiceFor, toneOptionsFor } from "../../static/instruments.js";

test("INSTRUMENTS exposes all 5 harmonic recipes with cello first and default", () => {
  assert.deepEqual(
    INSTRUMENTS.map((v) => v.id),
    ["cello", "piano", "strings", "flute", "guitar"]
  );
  assert.equal(voiceFor("cello").id, "cello");
  assert.equal(voiceFor("unknown").id, "cello");
  assert.equal(voiceFor(null).id, "cello");
  assert.equal(voiceFor("flute").vibrato.rateHz, 5.6);
  assert.equal(voiceFor("piano").vibrato, undefined);
});

test("toneOptionsFor produces valid envelope and oscillator options", () => {
  const opts = toneOptionsFor("cello");
  assert.equal(opts.oscillator.type, "sawtooth");
  assert.equal(opts.envelope.attack, 0.09);
  assert.equal(opts.envelope.sustain, 0.72);
  assert.equal(opts.envelope.release, 0.35);
});
