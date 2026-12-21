/* Note-by-Note Practice Drill state machine and Web MIDI helper for cellotutor.
   Ported from musicxmlbygoogle/lib/drill.ts and musicxmlbygoogle/lib/midiInput.ts.
   UMD/ESM compatible: works via <script src="/static/drill.js"> (window.Drill)
   and via Node import() in node --test. */
(function (root, factory) {
  if (typeof exports === "object" && typeof module === "object") {
    factory(exports);
  } else {
    var api = {};
    factory(api);
    root.Drill = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (exports) {
  "use strict";

  var NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

  function noteNameForMidi(midi) {
    var m = Math.round(Number(midi));
    if (!Number.isFinite(m)) return "";
    return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  }

  function staffsFor(filter) {
    if (filter === "right") return [1];
    if (filter === "left") return [2];
    return [1, 2];
  }

  function buildTargets(notes, filter) {
    if (filter === void 0) filter = "both";
    if (!Array.isArray(notes)) return [];
    var staffs = staffsFor(filter);
    var filtered = [];
    for (var i = 0; i < notes.length; i++) {
      var note = notes[i];
      if (!note || note.isRest) continue;
      var midi = Number(note.midiPitch);
      if (!Number.isFinite(midi)) continue;
      var staff = note.staff != null ? Number(note.staff) : 1;
      if (filter !== "all" && staffs.indexOf(staff) === -1) continue;
      filtered.push({
        raw: note,
        midiPitch: Math.round(midi),
        staff: staff,
        timeInBeats: note.timeInBeats != null ? Number(note.timeInBeats) : (note.ts != null ? Number(note.ts) : i),
        measureNumber: note.measureNumber != null ? Number(note.measureNumber) : (note.measure != null ? Number(note.measure) : 1),
        order: i,
      });
    }

    filtered.sort(function (a, b) {
      return (a.timeInBeats - b.timeInBeats) ||
        (a.staff - b.staff) ||
        (a.midiPitch - b.midiPitch) ||
        (a.order - b.order);
    });

    var out = [];
    for (var j = 0; j < filtered.length; j++) {
      var item = filtered[j];
      var src = item.raw;
      out.push({
        id: src.id || ("note-" + (j + 1)),
        midiPitch: item.midiPitch,
        noteName: src.noteName || noteNameForMidi(item.midiPitch),
        measureNumber: item.measureNumber,
        staff: item.staff,
        isChord: Boolean(src.isChord),
      });
    }
    return out;
  }

  function createDrill(notes, filter) {
    if (filter === void 0) filter = "both";
    return {
      targets: buildTargets(notes, filter),
      index: 0,
      attempts: 0,
      correct: 0,
      lastResult: null,
    };
  }

  function currentTarget(state) {
    if (!state || !Array.isArray(state.targets)) return null;
    return state.index < state.targets.length ? state.targets[state.index] : null;
  }

  function submitPitch(state, midiPitch) {
    var target = currentTarget(state);
    if (!target) return state;
    var played = Math.round(Number(midiPitch));
    var correct = target.midiPitch === played;
    return {
      targets: state.targets,
      index: correct ? state.index + 1 : state.index,
      attempts: state.attempts + 1,
      correct: state.correct + (correct ? 1 : 0),
      lastResult: {
        played: played,
        expected: target,
        correct: correct,
      },
    };
  }

  function accuracyPercent(state) {
    if (!state || state.attempts === 0) return 100;
    return Math.round((state.correct / state.attempts) * 100);
  }

  function isFinished(state) {
    return Boolean(state && Array.isArray(state.targets) && state.targets.length > 0 && state.index >= state.targets.length);
  }

  function MidiInputManager(onNoteEvent, onStateChange) {
    this.midiAccess = null;
    this.connectedInputs = [];
    this.onNoteEvent = onNoteEvent || null;
    this.onStateChange = onStateChange || null;
    this.activeDeviceName = null;
    this.destroyed = false;
    this.init();
  }

  MidiInputManager.prototype.init = async function () {
    if (typeof navigator === "undefined" || typeof navigator.requestMIDIAccess !== "function") {
      return;
    }
    var self = this;
    try {
      var access = await navigator.requestMIDIAccess({ sysex: false });
      if (this.destroyed) {
        access.onstatechange = null;
        return;
      }
      this.midiAccess = access;
      this.setupInputs();
      this.midiAccess.onstatechange = function () {
        if (self.destroyed) return;
        self.setupInputs();
      };
    } catch (_err) {
      // MIDI permissions denied or unavailable
    }
  };

  MidiInputManager.prototype.setupInputs = function () {
    for (var i = 0; i < this.connectedInputs.length; i++) {
      this.connectedInputs[i].onmidimessage = null;
    }
    this.connectedInputs = [];
    if (!this.midiAccess || !this.midiAccess.inputs || this.destroyed) return;
    var inputs = this.midiAccess.inputs.values();
    var firstDeviceName = null;
    var self = this;
    for (var step = inputs.next(); !step.done; step = inputs.next()) {
      var input = step.value;
      this.connectedInputs.push(input);
      if (!firstDeviceName) {
        firstDeviceName = input.name || "MIDI Keyboard";
      }
      input.onmidimessage = function (msg) {
        self.handleMidiMessage(msg);
      };
    }
    this.activeDeviceName = firstDeviceName;
    if (this.onStateChange) {
      this.onStateChange(this.activeDeviceName);
    }
  };

  MidiInputManager.prototype.handleMidiMessage = function (msg) {
    if (!msg || !msg.data || msg.data.length < 3) return;
    var status = msg.data[0] & 0xf0;
    var pitch = msg.data[1];
    var velocity = msg.data[2] / 127;
    if (status === 0x90 && velocity > 0) {
      if (this.onNoteEvent) {
        this.onNoteEvent({ pitch: pitch, velocity: velocity, isNoteOn: true });
      }
    } else if (status === 0x80 || (status === 0x90 && velocity === 0)) {
      if (this.onNoteEvent) {
        this.onNoteEvent({ pitch: pitch, velocity: 0, isNoteOn: false });
      }
    }
  };

  MidiInputManager.prototype.getActiveDevice = function () {
    return this.activeDeviceName;
  };

  MidiInputManager.prototype.destroy = function () {
    this.destroyed = true;
    for (var i = 0; i < this.connectedInputs.length; i++) {
      this.connectedInputs[i].onmidimessage = null;
    }
    this.connectedInputs = [];
    if (this.midiAccess) {
      this.midiAccess.onstatechange = null;
      this.midiAccess = null;
    }
  };

  exports.noteNameForMidi = noteNameForMidi;
  exports.buildTargets = buildTargets;
  exports.createDrill = createDrill;
  exports.currentTarget = currentTarget;
  exports.submitPitch = submitPitch;
  exports.accuracyPercent = accuracyPercent;
  exports.isFinished = isFinished;
  exports.MidiInputManager = MidiInputManager;
});
