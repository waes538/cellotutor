import test from "node:test";
import assert from "node:assert/strict";
import { markedBase, effectiveBpm, firstIndex, lastIndex, buildTimes } from "../../static/timeline.js";

const STEPS = [
  { ts: 0, bpm: 100, measure: 1, notes: [{ len: 0.25 }] },
  { ts: 0.25, bpm: 0, measure: 1, notes: [{ len: 0.25 }] },
  { ts: 0.5, bpm: 0, measure: 2, notes: [{ len: 0.5 }] },
  { ts: 1.0, bpm: 150, measure: 3, notes: [{ len: 0.5 }] },
  { ts: 1.5, bpm: 0, measure: 3, notes: [{ len: 0.5 }] },
];

test("markedBase returns first positive bpm or fallback", () => {
  assert.equal(markedBase(STEPS, 60), 100);
  assert.equal(markedBase([{ ts: 0, bpm: 0 }, { ts: 0.5, bpm: 84 }], 60), 84);
  assert.equal(markedBase([{ ts: 0, bpm: 0 }], 72), 72);
  assert.equal(markedBase([], 55), 55);
});

test("effectiveBpm scales marked tempo changes proportionally", () => {
  assert.equal(effectiveBpm(100, 50, 100), 50);
  assert.equal(effectiveBpm(150, 50, 100), 75);
  assert.equal(effectiveBpm(0, 80, 100), 80);
});

test("firstIndex and lastIndex locate measure boundaries", () => {
  assert.equal(firstIndex(STEPS, 1), 0);
  assert.equal(firstIndex(STEPS, 2), 2);
  assert.equal(firstIndex(STEPS, 3), 3);
  assert.equal(firstIndex(STEPS, 99), 4);
  assert.equal(firstIndex(STEPS, "not-a-bar"), 0);

  assert.equal(lastIndex(STEPS, 1), 1);
  assert.equal(lastIndex(STEPS, 2), 2);
  assert.equal(lastIndex(STEPS, 3), 4);
  assert.equal(lastIndex(STEPS, 0), 0);
  assert.equal(lastIndex(STEPS, "bad"), 4);
});

test("buildTimes computes exact step timestamps and total duration", () => {
  // At slider=100 (matching base=100):
  // step 0 -> 1: dt=0.25 whole @ 100 BPM -> 0.25 * 4 * (60/100) = 0.6s
  // step 1 -> 2: dt=0.25 whole @ 100 BPM -> 0.6s (t=1.2)
  // step 2 -> 3: dt=0.5 whole @ 100 BPM -> 1.2s (t=2.4)
  // step 3 -> 4: dt=0.5 whole @ 150 BPM -> 0.5 * 4 * (60/150) = 0.8s (t=3.2)
  // step 4 -> end (bpm=0 falls back to base=100): 0.5 * 4 * (60/100) = 1.2s (end=4.4)
  const built = buildTimes(STEPS, 100, 60);
  assert.equal(built.base, 100);
  assert.deepEqual(
    built.times.map((x) => Number(x.toFixed(6))),
    [0, 0.6, 1.2, 2.4, 3.2]
  );
  assert.equal(Number(built.end.toFixed(6)), 4.4);

  // When step 4 carries bpm=150 (as OSMD CurrentBpm does), end is 4.0
  const carried = STEPS.map((s, idx) => (idx === 4 ? { ...s, bpm: 150 } : s));
  assert.equal(Number(buildTimes(carried, 100, 60).end.toFixed(6)), 4.0);

  // At half speed (slider=50), every timestamp doubles
  const slow = buildTimes(STEPS, 50, 60);
  assert.equal(Number(slow.end.toFixed(6)), 8.8);
  assert.deepEqual(buildTimes([], 60, 60), { times: [], end: 0, base: 60 });
});

test("markedBase and effectiveBpm ignore non-finite BPM values", () => {
  assert.equal(markedBase([{ ts: 0, bpm: Infinity }, { ts: 0.5, bpm: 92 }], 60), 92);
  assert.equal(markedBase([{ ts: 0, bpm: NaN }, { ts: 0.5, bpm: "bad" }], 70), 70);
  assert.equal(effectiveBpm(Infinity, 80, 100), 80);
  assert.equal(effectiveBpm(120, Infinity, 100), 120);
  assert.equal(effectiveBpm(120, 60, Infinity), 120);
});
