import test from "node:test";
import assert from "node:assert/strict";
import {
  PRESETS,
  midiToFreq,
  presetStrings,
  autoCorrelate,
  analyzeFrequency,
  createTuner,
} from "../../static/tuner.js";

function sineBuffer(freq, sampleRate = 48000, length = 4096, amplitude = 0.5) {
  const buf = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    buf[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return buf;
}

test("autoCorrelate detects pure sine waves accurately across cello and concert ranges", () => {
  for (const targetFreq of [65.41, 98.0, 146.83, 220.0, 440.0]) {
    const buf = sineBuffer(targetFreq, 48000, 4096, 0.5);
    const detected = autoCorrelate(buf, 48000);
    assert.ok(Number.isFinite(detected), `expected finite freq for ${targetFreq}`);
    assert.ok(
      Math.abs(detected - targetFreq) < 0.6,
      `expected ~${targetFreq} Hz, got ${detected} Hz`
    );
  }
});

test("autoCorrelate never returns NaN on edge-case, silent, short, or invalid buffers", () => {
  const cases = [
    [null, 48000],
    [new Float32Array(0), 48000],
    [new Float32Array(2), 48000],
    [new Float32Array(2048), 48000], // silence
    [new Float32Array(2048).fill(0.5), 48000], // DC signal
    [new Float32Array(2048).fill(NaN), 48000],
    [sineBuffer(440), 0],
    [sineBuffer(440), -44100],
    [sineBuffer(440), NaN],
  ];
  for (const [buf, sr] of cases) {
    const out = autoCorrelate(buf, sr);
    assert.equal(Number.isNaN(out), false, "autoCorrelate must never return NaN");
    assert.equal(out, -1);
  }
});

test("presets include Cello, Violin, Viola, Guitar, Chromatic and scale with Concert A4", () => {
  assert.deepEqual(
    PRESETS.map((p) => p.id),
    ["cello", "violin", "viola", "guitar", "chromatic"]
  );
  const cello440 = presetStrings("cello", 440);
  assert.deepEqual(cello440.map((s) => s.note), ["C2", "G2", "D3", "A3"]);
  assert.equal(cello440[3].freq, 220);

  const cello432 = presetStrings("cello", 432);
  assert.equal(cello432[3].freq, 216);

  const cello442 = presetStrings("cello", 442);
  assert.equal(cello442[3].freq, 221);

  assert.equal(midiToFreq(69, 432), 432);
  assert.deepEqual(presetStrings("viola", 440).map((s) => s.note), ["C3", "G3", "D4", "A4"]);
  assert.deepEqual(presetStrings("chromatic", 440), []);
});

test("analyzeFrequency uses live Concert A4 reference accurately", () => {
  const at432 = analyzeFrequency(432, 432);
  assert.equal(at432.note, "A");
  assert.equal(at432.octave, 4);
  assert.equal(at432.cents, 0);
  assert.equal(at432.inTune, true);

  const at440 = analyzeFrequency(432, 440);
  assert.equal(at440.note, "A");
  assert.equal(at440.octave, 4);
  assert.ok(at440.cents < -25);
  assert.equal(at440.inTune, false);

  assert.equal(analyzeFrequency(-1, 440), null);
});

test("createTuner cancels pending startMic cleanly and disconnects source node on stopMic", async () => {
  const origWindow = globalThis.window;
  const origNavigator = globalThis.navigator;
  let resolveMic;
  let stoppedTracks = 0;
  let disconnected = 0;
  let connected = 0;

  const fakeStream = {
    getTracks: () => [{ stop: () => { stoppedTracks += 1; } }],
  };
  const fakeSource = {
    connect: () => { connected += 1; },
    disconnect: () => { disconnected += 1; },
  };
  class FakeAudioContext {
    constructor() { this.state = "running"; this.sampleRate = 48000; }
    createMediaStreamSource() { return fakeSource; }
    createAnalyser() { return { fftSize: 2048, getFloatTimeDomainData: () => {} }; }
  }

  globalThis.window = {
    AudioContext: FakeAudioContext,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: () => new Promise((resolve) => { resolveMic = resolve; }),
      },
    },
  });

  try {
    const tuner = createTuner({});
    // Race: stopMic() called before getUserMedia resolves
    const pending = tuner.startMic();
    tuner.stopMic();
    resolveMic(fakeStream);
    await pending;
    assert.equal(stoppedTracks, 1);
    assert.equal(connected, 0);

    // Normal start then stop disconnects MediaStreamAudioSourceNode and stops tracks
    globalThis.navigator.mediaDevices.getUserMedia = async () => fakeStream;
    await tuner.startMic();
    assert.equal(connected, 1);
    tuner.stopMic();
    assert.equal(disconnected, 1);
    assert.equal(stoppedTracks, 2);
  } finally {
    globalThis.window = origWindow;
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: origNavigator });
  }
});

test("stopTone cancels scheduled gain values and stopMic always resets status to Mic off", async () => {
  const origWindow = globalThis.window;
  const origNavigator = globalThis.navigator;
  let canceledAt = null;
  let rafCb = null;
  const statusEl = { textContent: "" };

  const fakeStream = { getTracks: () => [{ stop: () => {} }] };
  const fakeSource = { connect: () => {}, disconnect: () => {} };
  const fakeGain = {
    gain: {
      value: 0.22,
      cancelScheduledValues: (t) => { canceledAt = t; },
      setValueAtTime: () => {},
      exponentialRampToValueAtTime: () => {},
    },
    connect: () => {},
  };
  const fakeOsc = {
    type: "",
    frequency: { setValueAtTime: () => {} },
    connect: () => {},
    start: () => {},
    stop: () => {},
  };
  class FakeAudioContext {
    constructor() { this.state = "running"; this.sampleRate = 48000; this.currentTime = 1.5; }
    createMediaStreamSource() { return fakeSource; }
    createAnalyser() {
      return {
        fftSize: 4096,
        getFloatTimeDomainData: (buf) => {
          for (let i = 0; i < buf.length; i++) {
            buf[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48000);
          }
        },
      };
    }
    createOscillator() { return fakeOsc; }
    createGain() { return fakeGain; }
  }

  globalThis.window = {
    AudioContext: FakeAudioContext,
    requestAnimationFrame: (cb) => { rafCb = cb; return 1; },
    cancelAnimationFrame: () => {},
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => fakeStream } },
  });

  try {
    const tuner = createTuner({ status: statusEl });
    tuner.playTone(440, "A4", 69);
    tuner.stopTone();
    assert.equal(canceledAt, 1.5);

    await tuner.startMic();
    // Run one detection frame so lastRawFreq is populated before stopMic().
    if (rafCb) rafCb();
    tuner.stopMic();
    assert.equal(statusEl.textContent, "Mic off");
  } finally {
    globalThis.window = origWindow;
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: origNavigator });
  }
});

