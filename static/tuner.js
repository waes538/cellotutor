/* Chromatic Instrument Tuner & Reference Tone Generator for cellotutor.
   Ported from musicxmlbygoogle/components/InstrumentTuner.tsx with:
   - Bounds-checked autoCorrelate() (never returns NaN)
   - Live concertA getter/ref (no stale closure when switching 432/440/442 Hz)
   - Cello, Violin, Viola, Guitar, and Chromatic presets
   UMD/ESM compatible: works via <script src="/static/tuner.js"> (window.Tuner)
   and via Node import() in node --test. */
(function (root, factory) {
  if (typeof exports === "object" && typeof module === "object") {
    factory(exports);
  } else {
    var api = {};
    factory(api);
    root.Tuner = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (exports) {
  "use strict";

  var NOTE_STRINGS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

  var PRESETS = [
    {
      id: "cello",
      name: "Cello",
      strings: [
        { note: "C2", midi: 36 },
        { note: "G2", midi: 43 },
        { note: "D3", midi: 50 },
        { note: "A3", midi: 57 },
      ],
    },
    {
      id: "violin",
      name: "Violin",
      strings: [
        { note: "G3", midi: 55 },
        { note: "D4", midi: 62 },
        { note: "A4", midi: 69 },
        { note: "E5", midi: 76 },
      ],
    },
    {
      id: "viola",
      name: "Viola",
      strings: [
        { note: "C3", midi: 48 },
        { note: "G3", midi: 55 },
        { note: "D4", midi: 62 },
        { note: "A4", midi: 69 },
      ],
    },
    {
      id: "guitar",
      name: "Guitar",
      strings: [
        { note: "E2", midi: 40 },
        { note: "A2", midi: 45 },
        { note: "D3", midi: 50 },
        { note: "G3", midi: 55 },
        { note: "B3", midi: 59 },
        { note: "E4", midi: 64 },
      ],
    },
    {
      id: "chromatic",
      name: "Chromatic",
      strings: [],
    },
  ];

  function midiToFreq(midi, concertA) {
    var refA = Number(concertA);
    if (!Number.isFinite(refA) || refA <= 0) refA = 440;
    return refA * Math.pow(2, (midi - 69) / 12);
  }

  function presetById(id) {
    for (var i = 0; i < PRESETS.length; i++) {
      if (PRESETS[i].id === id) return PRESETS[i];
    }
    return PRESETS[0];
  }

  function presetStrings(presetId, concertA) {
    var preset = presetById(presetId);
    var refA = Number(concertA);
    if (!Number.isFinite(refA) || refA <= 0) refA = 440;
    var out = [];
    for (var i = 0; i < preset.strings.length; i++) {
      var s = preset.strings[i];
      var exact = midiToFreq(s.midi, refA);
      out.push({
        note: s.note,
        midi: s.midi,
        freq: Math.round(exact * 100) / 100,
        exactFreq: exact,
      });
    }
    return out;
  }

  function autoCorrelate(buf, sampleRate, onSignalLevel) {
    if (!buf || typeof buf.length !== "number" || buf.length < 4) {
      if (typeof onSignalLevel === "function") onSignalLevel(0);
      return -1;
    }
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
      if (typeof onSignalLevel === "function") onSignalLevel(0);
      return -1;
    }

    var SIZE = buf.length;
    var sumOfSquares = 0;
    for (var i = 0; i < SIZE; i++) {
      var val = buf[i];
      if (!Number.isFinite(val)) return -1;
      sumOfSquares += val * val;
    }

    var rms = Math.sqrt(sumOfSquares / SIZE);
    if (!Number.isFinite(rms)) {
      if (typeof onSignalLevel === "function") onSignalLevel(0);
      return -1;
    }

    if (typeof onSignalLevel === "function") {
      onSignalLevel(Math.min(100, Math.round(rms * 400)));
    }

    if (rms < 0.012) {
      return -1;
    }

    var r1 = 0;
    var r2 = SIZE - 1;
    var thres = 0.2;
    var half = Math.floor(SIZE / 2);
    for (var j = 0; j < half; j++) {
      if (Math.abs(buf[j]) < thres) {
        r1 = j;
        break;
      }
    }
    for (var k = 1; k < half; k++) {
      if (Math.abs(buf[SIZE - k]) < thres) {
        r2 = SIZE - k;
        break;
      }
    }

    if (r2 - r1 < 4) {
      return -1;
    }

    var trimmed = buf.slice(r1, r2);
    var len = trimmed.length;
    if (len < 4) return -1;

    var c = new Float64Array(len);
    for (var lag = 0; lag < len; lag++) {
      var acc = 0;
      for (var n = 0; n < len - lag; n++) {
        acc += trimmed[n] * trimmed[n + lag];
      }
      c[lag] = acc;
    }

    var d = 0;
    while (d + 1 < len && c[d] > c[d + 1]) {
      d++;
    }
    if (d >= len - 2) return -1;

    var maxval = -1;
    var maxpos = -1;
    for (var pos = d; pos < len; pos++) {
      if (c[pos] > maxval) {
        maxval = c[pos];
        maxpos = pos;
      }
    }

    if (maxpos <= 0 || maxpos >= len - 1 || maxval <= 0) {
      return -1;
    }

    var x1 = c[maxpos - 1];
    var x2 = c[maxpos];
    var x3 = c[maxpos + 1];
    var a = (x1 + x3 - 2 * x2) / 2;
    var b = (x3 - x1) / 2;
    var T0 = maxpos;
    if (a !== 0 && Number.isFinite(a) && Number.isFinite(b)) {
      var shift = -b / (2 * a);
      if (Number.isFinite(shift) && Math.abs(shift) <= 1) {
        T0 = maxpos + shift;
      }
    }

    if (!Number.isFinite(T0) || T0 <= 0) return -1;
    var freq = sampleRate / T0;
    return Number.isFinite(freq) && freq > 0 ? freq : -1;
  }

  function analyzeFrequency(freq, concertA) {
    var refA = Number(concertA);
    if (!Number.isFinite(refA) || refA <= 0) refA = 440;
    if (!Number.isFinite(freq) || freq < 30 || freq > 2500) return null;

    var midiNum = 12 * (Math.log(freq / refA) / Math.LN2) + 69;
    var roundedMidi = Math.round(midiNum);
    var noteIndex = ((roundedMidi % 12) + 12) % 12;
    var noteName = NOTE_STRINGS[noteIndex];
    var octave = Math.floor(roundedMidi / 12) - 1;
    var targetFreq = refA * Math.pow(2, (roundedMidi - 69) / 12);
    var centsOffset = Math.round(1200 * (Math.log(freq / targetFreq) / Math.LN2));
    var clampedCents = Math.max(-50, Math.min(50, centsOffset));

    return {
      frequency: Math.round(freq * 10) / 10,
      targetFrequency: Math.round(targetFreq * 10) / 10,
      note: noteName,
      octave: octave,
      midi: roundedMidi,
      cents: clampedCents,
      inTune: Math.abs(clampedCents) <= 3,
    };
  }

  function createTuner(els) {
    var concertA = 440;
    var activePreset = (els.presetSelect && els.presetSelect.value) || "cello";
    var isListening = false;
    var isPlayingTone = false;
    var activeToneNote = null;
    var activeToneMidi = null;
    var lastRawFreq = null;

    var audioCtx = null;
    var analyser = null;
    var mediaSource = null;
    var mediaStream = null;
    var micToken = 0;
    var rafId = null;
    var toneOsc = null;
    var toneGain = null;

    function getConcertA() {
      return concertA;
    }

    function ensureAudioContext() {
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!audioCtx) audioCtx = new AudioCtx();
      if (audioCtx.state === "suspended" && audioCtx.resume) {
        audioCtx.resume().catch(function () {});
      }
      return audioCtx;
    }

    function renderReadout(info) {
      if (!info) {
        if (els.note) els.note.textContent = "—";
        if (els.cents) els.cents.textContent = "0¢";
        if (els.freq) els.freq.textContent = "—";
        if (els.target) els.target.textContent = "—";
        if (els.needle) els.needle.style.left = "50%";
        if (els.status) els.status.textContent = isListening ? "Listening…" : "Mic off";
        if (els.note) els.note.dataset.state = "";
        return;
      }
      if (els.note) {
        els.note.textContent = info.note + info.octave;
        els.note.dataset.state = info.inTune ? "in-tune" : (info.cents < 0 ? "flat" : "sharp");
      }
      if (els.cents) {
        els.cents.textContent = (info.cents > 0 ? "+" : "") + info.cents + "¢";
      }
      if (els.freq) els.freq.textContent = info.frequency + " Hz";
      if (els.target) els.target.textContent = info.targetFrequency + " Hz";
      if (els.needle) {
        var pct = 50 + (info.cents / 50) * 45;
        els.needle.style.left = pct + "%";
      }
      if (els.status) {
        if (info.inTune) els.status.textContent = "In tune";
        else if (info.cents < 0) els.status.textContent = "Tune up (" + info.cents + "¢ flat)";
        else els.status.textContent = "Tune down (+" + info.cents + "¢ sharp)";
      }
    }

    function renderStrings() {
      if (!els.stringsBox) return;
      els.stringsBox.replaceChildren();
      var strings = presetStrings(activePreset, getConcertA());
      for (var i = 0; i < strings.length; i++) {
        (function (str) {
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "tuner-string-btn";
          btn.dataset.note = str.note;
          btn.dataset.midi = String(str.midi);
          btn.dataset.freq = String(str.freq);
          if (isPlayingTone && activeToneNote === str.note) {
            btn.classList.add("active");
          }
          btn.textContent = str.note + " (" + str.freq + " Hz)";
          btn.addEventListener("click", function () {
            if (isPlayingTone && activeToneNote === str.note) {
              stopTone();
            } else {
              playTone(str.exactFreq, str.note, str.midi);
            }
          });
          els.stringsBox.appendChild(btn);
        })(strings[i]);
      }
      if (els.toneA4Btn) {
        els.toneA4Btn.textContent = isPlayingTone && activeToneNote === "A4"
          ? "Stop A4 (" + getConcertA() + " Hz)"
          : "Play A4 (" + getConcertA() + " Hz)";
      }
    }

    function stopTone() {
      if (toneOsc && toneGain && audioCtx) {
        try {
          var now = audioCtx.currentTime;
          toneGain.gain.cancelScheduledValues(now);
          toneGain.gain.setValueAtTime(Math.max(0.0001, toneGain.gain.value), now);
          toneGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
          toneOsc.stop(now + 0.06);
        } catch (_e) { /* already stopped */ }
      }
      toneOsc = null;
      toneGain = null;
      isPlayingTone = false;
      activeToneNote = null;
      activeToneMidi = null;
      renderStrings();
    }

    function playTone(freq, label, midi) {
      var ctx = ensureAudioContext();
      if (!ctx) return;
      stopTone();
      try {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        var now = ctx.currentTime;
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.22, now + 0.05);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        toneOsc = osc;
        toneGain = gain;
        isPlayingTone = true;
        activeToneNote = label || "Tone";
        activeToneMidi = typeof midi === "number" ? midi : null;
        renderStrings();
      } catch (_e) {
        isPlayingTone = false;
      }
    }

    function updatePitch() {
      if (!isListening || !analyser || !audioCtx) return;
      var buffer = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(buffer);
      var detected = autoCorrelate(buffer, audioCtx.sampleRate, function (lvl) {
        if (els.signal) els.signal.textContent = lvl + "%";
      });
      if (detected > 0) {
        lastRawFreq = detected;
        // Read live concertA through getter so 432/440/442 changes apply immediately.
        var info = analyzeFrequency(detected, getConcertA());
        if (info) renderReadout(info);
      }
      rafId = window.requestAnimationFrame(updatePitch);
    }

    function stopMic() {
      micToken += 1;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (mediaSource) {
        try { mediaSource.disconnect(); } catch (_e) { /* already disconnected */ }
        mediaSource = null;
      }
      if (mediaStream) {
        var tracks = mediaStream.getTracks();
        for (var i = 0; i < tracks.length; i++) tracks[i].stop();
        mediaStream = null;
      }
      analyser = null;
      isListening = false;
      if (els.micBtn) els.micBtn.textContent = "Start mic";
      if (els.signal) els.signal.textContent = "0%";
      if (els.status) els.status.textContent = "Mic off";
    }

    async function startMic() {
      var token = ++micToken;
      if (els.error) {
        els.error.hidden = true;
        els.error.textContent = "";
      }
      var ctx = ensureAudioContext();
      if (!ctx || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (els.error) {
          els.error.textContent = "Microphone pitch detection is unavailable in this browser. Use the reference tones below.";
          els.error.hidden = false;
        }
        return;
      }
      try {
        var stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            autoGainControl: false,
            noiseSuppression: false,
          },
        });
        if (token !== micToken) {
          var staleTracks = stream.getTracks();
          for (var i = 0; i < staleTracks.length; i++) staleTracks[i].stop();
          return;
        }
        mediaStream = stream;
        mediaSource = ctx.createMediaStreamSource(stream);
        analyser = ctx.createAnalyser();
        analyser.fftSize = 4096;
        mediaSource.connect(analyser);
        isListening = true;
        if (els.micBtn) els.micBtn.textContent = "Stop mic";
        if (els.status) els.status.textContent = "Listening…";
        rafId = window.requestAnimationFrame(updatePitch);
      } catch (err) {
        if (token !== micToken) return;
        stopMic();
        if (els.error) {
          els.error.textContent = err && err.name === "NotAllowedError"
            ? "Microphone permission was denied. You can still use the reference tones below."
            : "Could not access microphone: " + ((err && err.message) || "Unknown error");
          els.error.hidden = false;
        }
      }
    }

    function setConcertA(hz) {
      var num = Number(hz);
      if (!Number.isFinite(num) || num < 300 || num > 600) return;
      concertA = num;
      if (els.a4Select && String(els.a4Select.value) !== String(num)) {
        els.a4Select.value = String(num);
      }
      if (lastRawFreq !== null) {
        var info = analyzeFrequency(lastRawFreq, getConcertA());
        if (info) renderReadout(info);
      }
      if (isPlayingTone && activeToneMidi !== null) {
        playTone(midiToFreq(activeToneMidi, getConcertA()), activeToneNote, activeToneMidi);
      } else {
        renderStrings();
      }
    }

    function setPreset(id) {
      activePreset = presetById(id).id;
      renderStrings();
    }

    if (els.micBtn) {
      els.micBtn.addEventListener("click", function () {
        if (isListening) stopMic();
        else startMic();
      });
    }
    if (els.presetSelect) {
      els.presetSelect.addEventListener("change", function () {
        setPreset(els.presetSelect.value);
      });
    }
    if (els.a4Select) {
      els.a4Select.addEventListener("change", function () {
        setConcertA(els.a4Select.value);
      });
    }
    if (els.toneA4Btn) {
      els.toneA4Btn.addEventListener("click", function () {
        if (isPlayingTone && activeToneNote === "A4") stopTone();
        else playTone(getConcertA(), "A4", 69);
      });
    }
    if (els.panel) {
      els.panel.addEventListener("toggle", function () {
        if (!els.panel.open) {
          stopMic();
          stopTone();
        }
      });
    }

    renderReadout(null);
    renderStrings();

    return {
      getConcertA: getConcertA,
      setConcertA: setConcertA,
      setPreset: setPreset,
      startMic: startMic,
      stopMic: stopMic,
      playTone: playTone,
      stopTone: stopTone,
      destroy: function () {
        stopMic();
        stopTone();
      },
    };
  }

  exports.PRESETS = PRESETS;
  exports.midiToFreq = midiToFreq;
  exports.presetStrings = presetStrings;
  exports.autoCorrelate = autoCorrelate;
  exports.analyzeFrequency = analyzeFrequency;
  exports.createTuner = createTuner;
});
