/* Synthesised instrument timbres for cellotutor.
   Ported from musicxmlbygoogle/lib/instruments.ts and audioEngine.ts.
   UMD/ESM compatible: works via <script src="/static/instruments.js"> (window.Instruments)
   and via Node import() in node --test. */
(function (root, factory) {
  if (typeof exports === "object" && typeof module === "object") {
    factory(exports);
  } else {
    var api = {};
    factory(api);
    root.Instruments = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (exports) {
  "use strict";

  var INSTRUMENTS = [
    {
      id: "cello",
      label: "Cello",
      hint: "Low bowed voice with a gentle vibrato",
      harmonics: [
        { ratio: 1, gain: 0.4, type: "sawtooth" },
        { ratio: 2, gain: 0.22, type: "sine" },
        { ratio: 3, gain: 0.14, type: "sine" },
        { ratio: 4, gain: 0.08, type: "sine" },
      ],
      attack: 0.09,
      sustain: 0.72,
      release: 0.35,
      vibrato: { rateHz: 4.8, depthCents: 6 },
    },
    {
      id: "piano",
      label: "Piano",
      hint: "Struck, bright attack with a quick decay",
      harmonics: [
        { ratio: 1, gain: 0.6, type: "triangle" },
        { ratio: 2, gain: 0.25, type: "sine" },
        { ratio: 3, gain: 0.1, type: "sine" },
        { ratio: 4, gain: 0.05, type: "sine" },
      ],
      attack: 0.005,
      sustain: 0.35,
      release: 0.15,
    },
    {
      id: "strings",
      label: "Strings",
      hint: "Bowed ensemble: slow swell, warm body",
      harmonics: [
        { ratio: 1, gain: 0.36, type: "sawtooth" },
        { ratio: 2, gain: 0.18, type: "sine" },
        { ratio: 3, gain: 0.12, type: "sine" },
        { ratio: 4, gain: 0.08, type: "sine" },
        { ratio: 5, gain: 0.05, type: "sine" },
      ],
      attack: 0.11,
      sustain: 0.8,
      release: 0.4,
      vibrato: { rateHz: 5.2, depthCents: 8 },
    },
    {
      id: "flute",
      label: "Flute",
      hint: "Breathy, almost pure tone",
      harmonics: [
        { ratio: 1, gain: 0.7, type: "sine" },
        { ratio: 2, gain: 0.08, type: "sine" },
        { ratio: 3, gain: 0.04, type: "sine" },
      ],
      attack: 0.06,
      sustain: 0.85,
      release: 0.25,
      vibrato: { rateHz: 5.6, depthCents: 12 },
    },
    {
      id: "guitar",
      label: "Guitar",
      hint: "Plucked, short decay",
      harmonics: [
        { ratio: 1, gain: 0.55, type: "triangle" },
        { ratio: 2, gain: 0.3, type: "sine" },
        { ratio: 3, gain: 0.15, type: "sine" },
        { ratio: 4, gain: 0.07, type: "sine" },
        { ratio: 5, gain: 0.03, type: "sine" },
      ],
      attack: 0.003,
      sustain: 0.18,
      release: 0.12,
    },
  ];

  var BY_ID = {};
  for (var i = 0; i < INSTRUMENTS.length; i++) {
    BY_ID[INSTRUMENTS[i].id] = INSTRUMENTS[i];
  }

  function voiceFor(id) {
    if (typeof id === "string" && Object.prototype.hasOwnProperty.call(BY_ID, id)) {
      return BY_ID[id];
    }
    return BY_ID.cello;
  }

  function toneOptionsFor(voiceOrId) {
    var voice = typeof voiceOrId === "object" && voiceOrId && voiceOrId.harmonics
      ? voiceOrId
      : voiceFor(voiceOrId);
    var fundamental = voice.harmonics[0] || { type: "triangle" };
    return {
      oscillator: { type: fundamental.type },
      envelope: {
        attack: voice.attack,
        decay: 0.15,
        sustain: voice.sustain,
        release: voice.release,
      },
    };
  }

  function playVoiceNote(rawCtx, destNode, voiceOrId, freq, startTime, durationSeconds, velocity) {
    if (!rawCtx || !destNode || !Number.isFinite(freq) || freq <= 0) {
      return { endTime: 0, stop: function () {} };
    }
    var voice = typeof voiceOrId === "object" && voiceOrId && voiceOrId.harmonics
      ? voiceOrId
      : voiceFor(voiceOrId);
    var vel = Number.isFinite(Number(velocity)) ? Math.max(0.01, Math.min(1, Number(velocity))) : 0.8;
    var dur = Number.isFinite(Number(durationSeconds)) ? Math.max(0.05, Number(durationSeconds)) : 0.5;
    var t0 = Math.max(rawCtx.currentTime || 0, Number.isFinite(Number(startTime)) ? Number(startTime) : 0);

    var noteGain = rawCtx.createGain();
    noteGain.gain.setValueAtTime(1, t0);

    var filter = rawCtx.createBiquadFilter();
    filter.type = "lowpass";
    var baseCutoff = Math.min(10000, freq * 5);
    filter.frequency.setValueAtTime(baseCutoff, t0);
    filter.frequency.exponentialRampToValueAtTime(Math.max(200, freq * 1.5), t0 + dur + voice.release);
    filter.Q.value = 1.2;

    noteGain.connect(filter);
    filter.connect(destNode);

    var attackEnd = t0 + Math.min(voice.attack, Math.max(0.015, dur * 0.45));
    var sustainEnd = Math.max(attackEnd + 0.01, t0 + dur);
    var releaseEnd = sustainEnd + voice.release;
    var oscs = [];

    for (var i = 0; i < voice.harmonics.length; i++) {
      var h = voice.harmonics[i];
      var osc = rawCtx.createOscillator();
      var oscGain = rawCtx.createGain();
      osc.type = h.type;
      osc.frequency.setValueAtTime(freq * h.ratio, t0);

      var peak = Math.max(0.0002, h.gain * vel * 0.45);
      oscGain.gain.setValueAtTime(0.0001, t0);
      oscGain.gain.exponentialRampToValueAtTime(peak, attackEnd);
      oscGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak * voice.sustain), sustainEnd);
      oscGain.gain.exponentialRampToValueAtTime(0.0001, releaseEnd);

      osc.connect(oscGain);
      oscGain.connect(noteGain);
      osc.start(t0);
      osc.stop(releaseEnd + 0.03);
      oscs.push(osc);
    }

    if (voice.vibrato && oscs.length) {
      var lfo = rawCtx.createOscillator();
      var lfoGain = rawCtx.createGain();
      lfo.frequency.setValueAtTime(voice.vibrato.rateHz, t0);
      lfoGain.gain.setValueAtTime(freq * (Math.pow(2, voice.vibrato.depthCents / 1200) - 1), t0);
      lfo.connect(lfoGain);
      for (var k = 0; k < oscs.length; k++) {
        lfoGain.connect(oscs[k].frequency);
      }
      lfo.start(t0);
      lfo.stop(releaseEnd + 0.03);
      oscs.push(lfo);
    }

    var stopped = false;
    function stopNow() {
      if (stopped) return;
      stopped = true;
      try {
        var now = rawCtx.currentTime || 0;
        noteGain.gain.cancelScheduledValues(now);
        noteGain.gain.setValueAtTime(Math.max(0.0001, noteGain.gain.value || 1), now);
        noteGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
        for (var j = 0; j < oscs.length; j++) {
          try {
            oscs[j].stop(now + 0.05);
          } catch (_e) { /* already stopped */ }
        }
      } catch (_e) { /* context closed */ }
    }

    return { endTime: releaseEnd + 0.05, stop: stopNow };
  }

  exports.INSTRUMENTS = INSTRUMENTS;
  exports.voiceFor = voiceFor;
  exports.toneOptionsFor = toneOptionsFor;
  exports.playVoiceNote = playVoiceNote;
});
