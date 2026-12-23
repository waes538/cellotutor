/* Practise screen. OpenSheetMusicDisplay draws the MusicXML and its cursor.
   Tone.js + Instruments play the same notes over one pure Timeline.
   Transpose, Clef, Tuner, and Note-by-Note Drill follow the active score. */
(function () {
  const CELLO = /violoncell|\bcello|\bcelli\b|\bvc\b/i;
  const COLOR_PART = "#9a3412";
  const COLOR_OTHER = "#2c2c2a";

  let osmd = null;
  let steps = [];
  let meta = null;
  let movement = 0;
  let loadedKey = "";
  let loadToken = 0;
  let sourceXml = "";
  let activeXml = "";
  let shownIndex = -1;
  let needsRelayout = false;
  let state = "stopped";
  let epoch = 0;
  let tonePart = null;
  let fallbackLeadSynth = null;
  let fallbackOtherSynth = null;
  let clickSynth = null;
  let activeVoices = [];
  let rawAudioCtx = null;
  let masterOutGain = null;

  let drillState = null;
  let currentDrillNotes = [];
  let midiManager = null;
  let tuner = null;

  const $ = (id) => document.getElementById(id);

  function setStatus(text) {
    $("play-status").textContent = text || "";
  }

  function libsReady() {
    return window.opensheetmusicdisplay && window.opensheetmusicdisplay.OpenSheetMusicDisplay && window.Tone;
  }

  function selectedPart() {
    const value = Number($("part").value);
    return Number.isFinite(value) ? value : 0;
  }

  function selectedVoice() {
    return ($("voice") && $("voice").value) || "cello";
  }

  function userBpm() {
    const n = Number($("tempo").value);
    return n >= 20 ? n : 60;
  }

  function markedBase() {
    return window.Timeline.markedBase(steps, userBpm());
  }

  function effectiveBpm(stepBpm, slider, base) {
    return window.Timeline.effectiveBpm(stepBpm, slider, base);
  }

  function firstIndex(bar) {
    return window.Timeline.firstIndex(steps, bar);
  }

  function lastIndex(bar) {
    return window.Timeline.lastIndex(steps, bar);
  }

  function buildTimes(slider) {
    return window.Timeline.buildTimes(steps, slider, userBpm());
  }

  function sanitizeForOsmd(xml) {
    // Some older MusicXML exports write invalid <unpitched><display-step> values
    // (such as "v" / 1432) that crash OSMD's VexFlowConverter.pitch().
    return String(xml || "")
      .replace(/<display-step>\s*([^<]*?)\s*<\/display-step>/gi, (m, step) =>
        /^[A-Ga-g]$/.test(step) ? m : "<display-step>E</display-step>"
      )
      .replace(/<display-octave>\s*([^<]*?)\s*<\/display-octave>/gi, (m, oct) =>
        /^[0-9]$/.test(oct) ? m : "<display-octave>4</display-octave>"
      );
  }

  function maybeScroll() {
    const el = osmd && osmd.cursor && osmd.cursor.cursorElement;
    if (!el) return;
    const bar = document.querySelector(".practice-bar");
    const topLimit = bar ? bar.getBoundingClientRect().bottom + 8 : 0;
    const rect = el.getBoundingClientRect();
    if (rect.top < topLimit || rect.bottom > window.innerHeight - 12) {
      el.style.scrollMarginTop = (topLimit + 12) + "px";
      el.scrollIntoView({ block: "center", behavior: state === "playing" ? "auto" : "smooth" });
    }
  }

  function jumpTo(index) {
    if (!osmd || !steps.length) return;
    const n = Math.max(0, Math.min(index, steps.length - 1));
    const follow = osmd.FollowCursor;
    osmd.FollowCursor = false;
    osmd.cursor.reset();
    for (let i = 0; i < n; i++) osmd.cursor.next();
    osmd.FollowCursor = follow;
    osmd.cursor.show();
    shownIndex = n;
    maybeScroll();
  }

  function showStep(index) {
    if (!osmd || index < 0 || index >= steps.length) return;
    if (index === shownIndex) {
      maybeScroll();
      return;
    }
    if (shownIndex >= 0 && index === shownIndex + 1) {
      osmd.cursor.next();
      shownIndex = index;
    } else {
      jumpTo(index);
    }
    const step = steps[shownIndex];
    if (step) setStatus("Bar " + step.measure);
    maybeScroll();
  }

  function updatePartHint(partIndex) {
    if (!osmd || !osmd.Sheet) {
      $("part-hint").textContent = "";
      return;
    }
    const chosen = osmd.Sheet.Instruments[partIndex];
    $("part-hint").textContent = chosen
      ? "The " + (chosen.Name || "selected part") + " is in red. Other parts stay dark so you can still read them."
      : "";
  }

  function emphasise(partIndex) {
    if (!osmd || !osmd.Sheet) return;
    const rules = osmd.EngravingRules;
    if (!rules || !rules.GNote) return;
    const instruments = osmd.Sheet.Instruments;
    for (let i = 0; i < instruments.length; i++) {
      const color = i === partIndex ? COLOR_PART : COLOR_OTHER;
      const voices = instruments[i].Voices || [];
      for (let v = 0; v < voices.length; v++) {
        const entries = voices[v].VoiceEntries || [];
        for (let e = 0; e < entries.length; e++) {
          const notes = entries[e].Notes || [];
          for (let n = 0; n < notes.length; n++) {
            const graphic = rules.GNote(notes[n]);
            if (!graphic || !graphic.setColor) continue;
            try {
              graphic.setColor(color, {
                applyToNoteheads: true,
                applyToStem: true,
                applyToFlag: true,
                applyToModifiers: true,
                applyToBeams: true,
              });
            } catch (_err) {
              // Some rests or unrendered elements lack a VexFlow SVG group.
            }
          }
        }
      }
    }
    updatePartHint(partIndex);
  }

  function collect() {
    const cursor = osmd.cursor;
    cursor.hide();
    cursor.reset();
    const it = cursor.Iterator;
    const out = [];
    while (!it.EndReached) {
      const entries = it.CurrentVoiceEntries || [];
      const notes = [];
      for (let e = 0; e < entries.length; e++) {
        const voice = entries[e].ParentVoice;
        const instrument = voice && voice.Parent;
        const partIndex = instrument ? osmd.Sheet.Instruments.indexOf(instrument) : -1;
        const list = entries[e].Notes || [];
        for (let n = 0; n < list.length; n++) {
          const note = list[n];
          if (note.isRest && note.isRest()) continue;
          const pitch = note.Pitch;
          const hz = pitch && pitch.Frequency;
          if (!hz || !Number.isFinite(hz) || hz <= 0) continue;
          const len = note.Length && note.Length.RealValue;
          const midi = Math.round(69 + 12 * Math.log2(hz / 440));
          const staffIdx = instrument && Array.isArray(instrument.Staves) && note.ParentStaff
            ? instrument.Staves.indexOf(note.ParentStaff)
            : -1;
          const staff = staffIdx >= 0 ? staffIdx + 1 : 1;
          notes.push({ hz: hz, midi: midi, len: len || 0, partIndex: partIndex, staff: staff });
        }
      }
      const measure = it.CurrentMeasure;
      let quarters = 4;
      if (measure && measure.Duration && measure.Duration.RealValue) {
        quarters = Math.max(1, Math.round(measure.Duration.RealValue * 4));
      }
      out.push({
        ts: it.CurrentEnrolledTimestamp.RealValue,
        bpm: it.CurrentBpm || 0,
        measure: measure && measure.MeasureNumber != null ? measure.MeasureNumber : (it.CurrentMeasureIndex + 1),
        quarters: quarters,
        notes: notes,
      });
      it.moveToNextVisibleVoiceEntry(false);
    }
    cursor.reset();
    return out;
  }

  function fillParts(preferredIndex) {
    const select = $("part");
    select.replaceChildren();
    const instruments = osmd.Sheet.Instruments;
    let cello = -1;
    for (let i = 0; i < instruments.length; i++) {
      const inst = instruments[i];
      const name = inst.Name || ("Part " + (i + 1));
      const blob = name + " " + (inst.PartAbbreviation || "");
      if (cello < 0 && CELLO.test(blob)) cello = i;
      const option = document.createElement("option");
      option.value = String(i);
      option.textContent = name;
      select.appendChild(option);
    }
    if (cello < 0) cello = 0;
    const chosenIndex = (preferredIndex != null && preferredIndex >= 0 && preferredIndex < instruments.length)
      ? preferredIndex
      : cello;
    select.value = String(chosenIndex);
    updatePartHint(chosenIndex);
  }

  function setBarsFromScore() {
    if (!steps.length) return;
    $("start-bar").value = String(steps[0].measure);
    $("end-bar").value = String(steps[steps.length - 1].measure);
  }

  function setTempoFromScore() {
    const fromFile = meta && meta.practice_bpm;
    const bpm = fromFile && fromFile >= 10 ? fromFile : markedBase();
    const shown = Math.max(20, Math.min(400, Math.round(bpm)));
    $("tempo").value = String(shown);
    $("tempo-out").textContent = shown + " BPM";
  }

  function enableControls(on) {
    [
      "play", "pause", "stop", "tempo", "start-bar", "end-bar",
      "zoom-in", "zoom-out", "transpose", "clef", "download-transposed",
      "drill-hear", "drill-reset",
    ].forEach((id) => {
      const el = $(id);
      if (el) el.disabled = !on;
    });
  }

  function drillNotesForPart(partIndex) {
    const out = [];
    let seq = 0;
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      let countInStep = 0;
      for (let j = 0; j < step.notes.length; j++) {
        const note = step.notes[j];
        if (note.partIndex !== partIndex) continue;
        seq += 1;
        out.push({
          id: "drill-" + seq,
          midiPitch: note.midi,
          noteName: window.Drill.noteNameForMidi(note.midi),
          measureNumber: step.measure,
          timeInBeats: step.ts * 4,
          staff: note.staff || 1,
          isRest: false,
          isChord: countInStep > 0,
        });
        countInStep += 1;
      }
    }
    return out;
  }

  function renderDrillUi() {
    const target = window.Drill.currentTarget(drillState);
    const finished = window.Drill.isFinished(drillState);
    const acc = window.Drill.accuracyPercent(drillState);
    const total = drillState ? drillState.targets.length : 0;
    const index = drillState ? drillState.index : 0;

    $("drill-progress").textContent = index + " / " + total + " notes · " + acc + "% accurate";
    const targetEl = $("drill-target");
    const detailEl = $("drill-detail");
    const hearBtn = $("drill-hear");

    if (total === 0) {
      targetEl.textContent = "—";
      targetEl.removeAttribute("data-midi");
      detailEl.textContent = "No notes in this part.";
      if (hearBtn) hearBtn.disabled = true;
      return;
    }

    if (finished) {
      targetEl.textContent = "Done!";
      targetEl.removeAttribute("data-midi");
      detailEl.textContent = drillState.correct + " of " + drillState.attempts + " attempts (" + acc + "%)";
      if (hearBtn) hearBtn.disabled = true;
      return;
    }

    targetEl.textContent = target.noteName;
    targetEl.dataset.midi = String(target.midiPitch);
    detailEl.textContent = "Bar " + target.measureNumber + (target.isChord ? " · chord tone" : "");
    if (hearBtn) hearBtn.disabled = false;
  }

  function renderDrillKeys() {
    const box = $("drill-keys");
    if (!box) return;
    box.replaceChildren();
    let minMidi = 36; // C2
    let maxMidi = 72; // C5
    for (let i = 0; i < currentDrillNotes.length; i++) {
      const m = currentDrillNotes[i].midiPitch;
      if (m < minMidi) minMidi = m;
      if (m > maxMidi) maxMidi = m;
    }
    for (let midi = minMidi; midi <= maxMidi; midi++) {
      const name = window.Drill.noteNameForMidi(midi);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "drill-key" + (name.indexOf("#") !== -1 ? " sharp" : "");
      btn.dataset.midi = String(midi);
      btn.textContent = name;
      btn.addEventListener("click", () => {
        previewMidiPitch(midi);
        submitDrillPitch(midi);
      });
      box.appendChild(btn);
    }
  }

  function rebuildDrill() {
    if (!window.Drill) return;
    currentDrillNotes = drillNotesForPart(selectedPart());
    drillState = window.Drill.createDrill(currentDrillNotes, "all");
    $("drill-feedback").className = "";
    $("drill-feedback").textContent = "";
    renderDrillKeys();
    renderDrillUi();
  }

  function submitDrillPitch(midi) {
    if (!drillState || !window.Drill.currentTarget(drillState)) return;
    drillState = window.Drill.submitPitch(drillState, midi);
    const res = drillState.lastResult;
    const fb = $("drill-feedback");
    if (res) {
      if (res.correct) {
        fb.className = "ok";
        fb.textContent = "Correct — " + res.expected.noteName + " (bar " + res.expected.measureNumber + ").";
      } else {
        fb.className = "warn";
        fb.textContent = "You played " + window.Drill.noteNameForMidi(res.played) +
          "; expected " + res.expected.noteName + ". Try again.";
      }
    }
    renderDrillUi();
  }

  async function draw(xml, options, token) {
    const opts = options || {};
    const score = $("score");
    setStatus("Drawing the score…");
    if (osmd && osmd.clear) {
      try { osmd.clear(); } catch (_e) { /* a half-loaded sheet can already be gone */ }
    }
    score.replaceChildren();
    const OSMD = window.opensheetmusicdisplay.OpenSheetMusicDisplay;
    const currentOsmd = new OSMD(score, {
      autoResize: false,
      backend: "svg",
      drawTitle: true,
      drawPartNames: true,
      drawMeasureNumbers: true,
      followCursor: false,
      pageFormat: "Endless",
      cursorsOptions: [{ type: 0, color: "#2b6cb0", alpha: 0.55, follow: false }],
    });
    osmd = currentOsmd;
    const prevPart = opts.preservePart ? selectedPart() : null;
    await currentOsmd.load(sanitizeForOsmd(xml));
    if (token != null && token !== loadToken) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
    if (token != null && token !== loadToken) return;
    currentOsmd.render();
    fillParts(prevPart);
    emphasise(selectedPart());
    steps = collect();
    if (!opts.preserveBars) {
      setBarsFromScore();
      setTempoFromScore();
    }
    rebuildDrill();
    if (!steps.length) {
      setStatus("This score has nothing to play.");
      enableControls(false);
      return;
    }
    enableControls(true);
    jumpTo(0);
    setStatus("Ready");
  }

  function stopActiveVoices() {
    for (let i = 0; i < activeVoices.length; i++) {
      try { activeVoices[i].stop(); } catch (_e) { /* already stopped */ }
    }
    activeVoices = [];
  }

  function stopTransport() {
    epoch += 1;
    state = "stopped";
    stopActiveVoices();
    if (!window.Tone) return;
    try {
      Tone.Transport.stop();
      Tone.Transport.cancel(0);
      Tone.Transport.position = 0;
    } catch (_e) { /* transport may not have started */ }
    if (tonePart) {
      try { tonePart.dispose(); } catch (_e) { /* already disposed */ }
      tonePart = null;
    }
  }

  function ensureSynths() {
    if (window.Tone && Tone.getContext) {
      const ctxWrapper = Tone.getContext();
      const candidate = ctxWrapper && ctxWrapper.rawContext;
      if (candidate && typeof candidate.createGain === "function") {
        if (rawAudioCtx !== candidate) {
          rawAudioCtx = candidate;
          masterOutGain = rawAudioCtx.createGain();
          masterOutGain.gain.value = 0.75;
          masterOutGain.connect(rawAudioCtx.destination);
        }
      }
    }
    if (!fallbackLeadSynth && window.Tone) {
      const celloOpts = window.Instruments ? window.Instruments.toneOptionsFor("cello") : {
        oscillator: { type: "triangle" },
        envelope: { attack: 0.05, decay: 0.1, sustain: 0.7, release: 0.4 },
      };
      fallbackLeadSynth = new Tone.PolySynth({
        voice: Tone.Synth,
        maxPolyphony: 48,
        options: celloOpts,
      });
      fallbackOtherSynth = new Tone.PolySynth({
        voice: Tone.Synth,
        maxPolyphony: 64,
        options: { oscillator: { type: "sine" }, envelope: { attack: 0.02, decay: 0.08, sustain: 0.45, release: 0.25 } },
      });
      fallbackLeadSynth.volume.value = -6;
      fallbackOtherSynth.volume.value = -16;
      fallbackLeadSynth.toDestination();
      fallbackOtherSynth.toDestination();
    }
    if (!clickSynth && window.Tone) {
      try {
        clickSynth = new Tone.MembraneSynth({ pitchDecay: 0.008, octaves: 4 });
        clickSynth.volume.value = -6;
        clickSynth.toDestination();
      } catch (_e) {
        clickSynth = new Tone.Synth({ oscillator: { type: "square" } }).toDestination();
      }
    }
  }

  function triggerScoreVoice(voiceId, hz, time, dur, velocity, lead) {
    if (rawAudioCtx && masterOutGain && window.Instruments) {
      const handle = window.Instruments.playVoiceNote(
        rawAudioCtx,
        masterOutGain,
        voiceId,
        hz,
        time,
        dur,
        velocity
      );
      const now = rawAudioCtx.currentTime || 0;
      activeVoices = activeVoices.filter((h) => h.endTime > now);
      activeVoices.push(handle);
      return;
    }
    if (fallbackLeadSynth && fallbackOtherSynth) {
      (lead ? fallbackLeadSynth : fallbackOtherSynth).triggerAttackRelease(hz, dur, time, velocity);
    }
  }

  function previewMidiPitch(midi) {
    const hz = 440 * Math.pow(2, (midi - 69) / 12);
    try {
      if (window.Tone && Tone.start) Tone.start().catch(() => {});
      ensureSynths();
      if (rawAudioCtx && masterOutGain && window.Instruments) {
        if (rawAudioCtx.state === "suspended" && rawAudioCtx.resume) {
          rawAudioCtx.resume().catch(() => {});
        }
        const now = rawAudioCtx.currentTime || 0;
        activeVoices = activeVoices.filter((h) => h.endTime > now);
        const handle = window.Instruments.playVoiceNote(
          rawAudioCtx,
          masterOutGain,
          selectedVoice(),
          hz,
          now,
          0.55,
          0.8
        );
        activeVoices.push(handle);
      } else if (fallbackLeadSynth) {
        fallbackLeadSynth.triggerAttackRelease(hz, 0.55);
      }
    } catch (_e) {
      // Headless or audio-restricted environments may disallow audio output.
    }
  }

  async function play(resumeAt) {
    if (!osmd || !steps.length) return;
    if (resumeAt == null && state === "paused") {
      Tone.Transport.start();
      state = "playing";
      const step = steps[shownIndex];
      setStatus(step ? "Bar " + step.measure : "Playing");
      return;
    }
    if (resumeAt == null && state === "playing") return;
    if (!libsReady()) {
      setStatus("The score player did not load. Check the network and reload the page.");
      return;
    }
    const preStartEpoch = epoch;
    await Tone.start();
    if (epoch !== preStartEpoch || !osmd || !steps.length || $("screen-practise").hidden) return;
    ensureSynths();
    stopTransport();
    const token = epoch;
    const slider = userBpm();
    const built = buildTimes(slider);
    const looping = $("loop").checked;
    const fromBar = firstIndex($("start-bar").value);
    const endIdx = looping ? lastIndex($("end-bar").value) : steps.length - 1;
    if (endIdx < fromBar) {
      setStatus("The loop ends before the start bar.");
      return;
    }
    const startIdx = resumeAt == null ? fromBar : Math.max(fromBar, Math.min(resumeAt, endIdx));
    const startT = built.times[startIdx];
    const stopT = endIdx + 1 < steps.length ? built.times[endIdx + 1] : built.end;
    const duration = Math.max(0.05, stopT - built.times[fromBar]);
    const offset = Math.max(0, startT - built.times[fromBar]);
    const events = [];
    for (let i = fromBar; i <= endIdx; i++) {
      events.push([built.times[i] - built.times[fromBar], {
        index: i,
        notes: steps[i].notes,
        bpm: effectiveBpm(steps[i].bpm, slider, built.base),
      }]);
    }
    const part = new Tone.Part((time, ev) => {
      const partIndex = selectedPart();
      const voiceId = selectedVoice();
      const mute = $("mute").checked;
      for (let n = 0; n < ev.notes.length; n++) {
        const note = ev.notes[n];
        if (mute && note.partIndex !== partIndex) continue;
        const lead = note.partIndex === partIndex;
        const whole = note.len > 0 ? note.len : 0.05;
        const dur = Math.min(8, Math.max(0.05, whole * 4 * (60 / ev.bpm)));
        triggerScoreVoice(
          lead ? voiceId : "piano",
          note.hz,
          time,
          dur,
          lead ? 0.85 : 0.25,
          lead
        );
      }
      Tone.Draw.schedule(() => {
        if (token !== epoch) return;
        showStep(ev.index);
      }, time);
    }, events);
    part.loop = looping;
    part.loopEnd = duration;

    let lead = 0;
    if (resumeAt == null && $("count-in").checked) {
      const beats = Math.min(12, Math.max(1, steps[startIdx].quarters || 4));
      const beat = 60 / slider;
      for (let i = 0; i < beats; i++) {
        Tone.Transport.schedule((time) => {
          clickSynth.triggerAttackRelease(i === beats - 1 ? "G4" : "C4", 0.05, time, 0.85);
          Tone.Draw.schedule(() => {
            if (token === epoch) setStatus("Count " + (i + 1));
          }, time);
        }, i * beat);
      }
      lead = beats * beat;
    }
    part.start(lead, offset);
    tonePart = part;
    if (!looping) {
      const remaining = Math.max(0.05, duration - offset);
      Tone.Transport.schedule((time) => {
        Tone.Draw.schedule(() => {
          if (token !== epoch) return;
          stopTransport();
          jumpTo(fromBar);
          setStatus("Ended");
        }, time);
      }, lead + remaining);
    }
    jumpTo(startIdx);
    Tone.Transport.start();
    state = "playing";
    if (!lead) setStatus("Bar " + steps[startIdx].measure);
  }

  function pause() {
    if (state !== "playing" || !window.Tone) return;
    Tone.Transport.pause();
    stopActiveVoices();
    state = "paused";
    setStatus("Paused");
  }

  function stop() {
    const bar = steps.length ? firstIndex($("start-bar").value) : 0;
    stopTransport();
    if (steps.length) jumpTo(bar);
    setStatus("Stopped");
  }

  function zoom(factor) {
    if (!osmd) return;
    const index = Math.max(0, shownIndex);
    const wasPlaying = state === "playing";
    stopTransport();
    osmd.Zoom = Math.min(2.5, Math.max(0.4, (osmd.Zoom || 1) * factor));
    osmd.render();
    emphasise(selectedPart());
    jumpTo(index);
    setStatus(wasPlaying ? "Zoomed. Press play to continue." : "Ready");
  }

  function fileLink(label, filename) {
    const a = document.createElement("a");
    a.className = "btn";
    a.href = "/api/pieces/" + meta.id + "/files/" + encodeURIComponent(filename);
    a.textContent = label;
    return a;
  }

  function showFiles() {
    const box = $("piece-files");
    box.replaceChildren();
    const movements = meta.movements || [];
    movements.forEach((mov, i) => {
      const prefix = movements.length > 1 ? "Movement " + (i + 1) + " " : "";
      if (mov.files.pdf) box.appendChild(fileLink(prefix + "PDF", mov.files.pdf));
      if (mov.files.musicxml) box.appendChild(fileLink(prefix + "MusicXML", mov.files.musicxml));
      if (mov.files.mid || mov.files.midi) box.appendChild(fileLink(prefix + "MIDI", mov.files.midi || mov.files.mid));
      if (mov.files.mscz) box.appendChild(fileLink(prefix + "MuseScore", mov.files.mscz));
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "ghost";
    del.textContent = "Delete";
    del.addEventListener("click", async () => {
      if (!confirm("Delete “" + meta.title + "” from the library?")) return;
      const deletedId = meta.id;
      const response = await fetch("/api/pieces/" + deletedId, { method: "DELETE" });
      if (!response.ok && response.status !== 204) {
        setStatus("Could not delete this piece.");
        return;
      }
      invalidate(deletedId);
      sessionStorage.removeItem("cellotutor-piece");
      location.hash = "#library";
    });
    box.appendChild(del);
  }

  async function applyTranspose() {
    if (!sourceXml || !window.Transpose) return;
    const token = ++loadToken;
    stopTransport();
    setStatus("Transposing…");
    enableControls(false);
    const semitones = Number($("transpose").value) || 0;
    const clef = $("clef").value || "original";
    try {
      const res = window.Transpose.transposeMusicXml(sourceXml, semitones, clef);
      if (token !== loadToken) return;
      activeXml = res.musicXml;
      $("transpose-key").textContent = res.transposed ? ("(" + res.keyName + ")") : "";
      await draw(activeXml, { preservePart: true, preserveBars: true }, token);
    } catch (e) {
      if (token !== loadToken) return;
      console.error(e);
      setStatus(e.message || "Could not transpose this score.");
      enableControls(Boolean(steps.length));
    }
  }

  function downloadTransposed() {
    const xml = activeXml || sourceXml;
    if (!xml) return;
    const base = (meta && meta.title ? meta.title : "score")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "score";
    const semitones = Number($("transpose").value) || 0;
    const clef = $("clef").value || "original";
    const suffix = (semitones ? (semitones > 0 ? "-plus" + semitones : "-" + semitones) : "") +
      (clef !== "original" ? "-" + clef : "");
    const filename = base + (suffix || "-score") + ".musicxml";
    const blob = new Blob([xml], { type: "application/vnd.recordare.musicxml+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function loadMovement(index, existingToken) {
    const token = existingToken != null ? existingToken : ++loadToken;
    stopTransport();
    enableControls(false);
    setStatus("Opening movement…");
    const mov = meta.movements[index];
    const response = await fetch("/api/pieces/" + meta.id + "/files/" + encodeURIComponent(mov.files.musicxml));
    if (token !== loadToken) return;
    if (!response.ok) throw new Error("Could not open the MusicXML.");
    const xmlText = await response.text();
    if (token !== loadToken) return;
    movement = index;
    sourceXml = xmlText;
    activeXml = sourceXml;
    $("transpose").value = "0";
    $("clef").value = "original";
    $("transpose-key").textContent = "";
    if ($("movement")) $("movement").value = String(index);
    await draw(activeXml, {}, token);
  }

  function showChooser() {
    loadToken += 1;
    stopTransport();
    if (osmd && osmd.clear) {
      try { osmd.clear(); } catch (_e) { /* a half-loaded sheet can already be gone */ }
    }
    osmd = null;
    loadedKey = "";
    meta = null;
    movement = 0;
    steps = [];
    sourceXml = "";
    activeXml = "";
    shownIndex = -1;
    needsRelayout = false;
    $("piece-title").textContent = "Practise";
    $("piece-notice").hidden = true;
    $("piece-files").replaceChildren();
    $("score").textContent = "";
    $("movement-wrap").hidden = true;
    setStatus("Choose a piece from the library.");
    enableControls(false);
    currentDrillNotes = [];
    drillState = window.Drill ? window.Drill.createDrill([]) : null;
    renderDrillKeys();
    renderDrillUi();
  }

  function initTools() {
    if (!tuner && window.Tuner) {
      tuner = window.Tuner.createTuner({
        panel: $("tuner-panel"),
        note: $("tuner-note"),
        cents: $("tuner-cents"),
        status: $("tuner-status"),
        needle: $("tuner-needle"),
        freq: $("tuner-freq"),
        target: $("tuner-target"),
        signal: $("tuner-signal"),
        micBtn: $("tuner-mic"),
        presetSelect: $("tuner-preset"),
        a4Select: $("tuner-a4"),
        toneA4Btn: $("tuner-tone-a4"),
        stringsBox: $("tuner-strings"),
        error: $("tuner-error"),
      });
    }
    if (!midiManager && window.Drill) {
      midiManager = new window.Drill.MidiInputManager(
        (ev) => {
          if (!ev.isNoteOn) return;
          if ($("screen-practise").hidden || !$("drill-panel").open) return;
          previewMidiPitch(ev.pitch);
          submitDrillPitch(ev.pitch);
        },
        (deviceName) => {
          const el = $("drill-midi-status");
          if (!el) return;
          el.textContent = deviceName
            ? "MIDI device connected: " + deviceName + " — play on your keyboard or tap the pitch buttons below."
            : "No MIDI keyboard detected — tap a pitch button below or connect a MIDI device.";
        }
      );
    }
  }

  async function open(id) {
    initTools();
    if (!id) {
      showChooser();
      return;
    }
    if (id === loadedKey && osmd) {
      if (needsRelayout) relayout();
      return;
    }
    if (!libsReady()) {
      $("piece-title").textContent = "Practise";
      setStatus("The score player did not load. Check the network and reload the page.");
      return;
    }
    const token = ++loadToken;
    stopTransport();
    if (osmd && osmd.clear) {
      try { osmd.clear(); } catch (_e) { /* a half-loaded sheet can already be gone */ }
    }
    osmd = null;
    loadedKey = "";
    meta = null;
    movement = 0;
    steps = [];
    sourceXml = "";
    activeXml = "";
    shownIndex = -1;
    needsRelayout = false;
    currentDrillNotes = [];
    drillState = window.Drill ? window.Drill.createDrill([], "all") : null;
    $("score").replaceChildren();
    $("piece-files").replaceChildren();
    $("movement-wrap").hidden = true;
    $("piece-notice").hidden = true;
    renderDrillKeys();
    renderDrillUi();
    setStatus("Opening…");
    enableControls(false);
    let response;
    try {
      response = await fetch("/api/pieces/" + encodeURIComponent(id));
    } catch (_e) {
      if (token !== loadToken) return;
      setStatus("Could not reach the app.");
      return;
    }
    if (token !== loadToken) return;
    if (!response.ok) {
      setStatus("That piece is not in the library.");
      return;
    }
    meta = await response.json();
    if (token !== loadToken) return;
    needsRelayout = false;
    sessionStorage.setItem("cellotutor-piece", id);
    $("piece-title").textContent = meta.title || "Untitled";
    const notice = $("piece-notice");
    if (meta.notice) {
      $("piece-notice-text").textContent = meta.notice;
      notice.hidden = false;
    } else {
      notice.hidden = true;
    }

    const movements = meta.movements || [];
    const movWrap = $("movement-wrap");
    const movSelect = $("movement");
    if (movSelect && movWrap) {
      movSelect.replaceChildren();
      movements.forEach((mov, idx) => {
        const option = document.createElement("option");
        option.value = String(idx);
        option.textContent = mov.label || ("Movement " + (idx + 1));
        movSelect.appendChild(option);
      });
      movSelect.value = "0";
      movWrap.hidden = movements.length <= 1;
    }

    showFiles();
    try {
      await loadMovement(0, token);
      if (token !== loadToken) return;
      loadedKey = id;
    } catch (e) {
      if (token !== loadToken) return;
      console.error(e);
      setStatus(e.message || "Could not draw this score.");
    }
  }

  function close() {
    loadToken += 1;
    stopTransport();
    if (tuner) {
      tuner.stopMic();
      tuner.stopTone();
    }
  }

  function invalidate(id) {
    if (id && loadedKey !== id && (!meta || meta.id !== id)) return;
    loadToken += 1;
    stopTransport();
    if (osmd && osmd.clear) {
      try { osmd.clear(); } catch (_e) { /* a half-loaded sheet can already be gone */ }
    }
    osmd = null;
    loadedKey = "";
    meta = null;
    movement = 0;
    steps = [];
    sourceXml = "";
    activeXml = "";
    shownIndex = -1;
    needsRelayout = false;
  }

  function relayout() {
    if (!osmd || state === "playing") return;
    if ($("screen-practise").hidden) {
      needsRelayout = true;
      return;
    }
    needsRelayout = false;
    const index = Math.max(0, shownIndex);
    osmd.render();
    emphasise(selectedPart());
    if (steps.length) jumpTo(index);
  }

  $("play").addEventListener("click", () => { play(null).catch((e) => { console.error(e); setStatus(e.message || "Playback failed."); }); });
  $("pause").addEventListener("click", pause);
  $("stop").addEventListener("click", stop);
  $("zoom-in").addEventListener("click", () => zoom(1.2));
  $("zoom-out").addEventListener("click", () => zoom(1 / 1.2));
  $("download-transposed").addEventListener("click", downloadTransposed);
  $("movement").addEventListener("change", () => {
    const idx = Number($("movement").value);
    if (!meta || !Number.isFinite(idx) || idx < 0 || idx >= (meta.movements || []).length) return;
    loadMovement(idx).catch((e) => {
      console.error(e);
      setStatus(e.message || "Could not open the movement.");
    });
  });
  $("part").addEventListener("change", () => {
    emphasise(selectedPart());
    rebuildDrill();
  });
  $("transpose").addEventListener("change", () => { applyTranspose(); });
  $("clef").addEventListener("change", () => { applyTranspose(); });
  $("tempo").addEventListener("input", () => { $("tempo-out").textContent = $("tempo").value + " BPM"; });
  $("tempo").addEventListener("change", () => {
    if (state !== "playing" || !steps.length) return;
    const index = Math.max(0, shownIndex);
    play(index).catch((e) => { console.error(e); setStatus(e.message || "Playback failed."); });
  });
  $("start-bar").addEventListener("change", () => {
    if (state === "stopped" && steps.length) jumpTo(firstIndex($("start-bar").value));
  });
  $("drill-hear").addEventListener("click", () => {
    const target = window.Drill && window.Drill.currentTarget(drillState);
    if (target) previewMidiPitch(target.midiPitch);
  });
  $("drill-reset").addEventListener("click", rebuildDrill);
  document.addEventListener("keydown", (event) => {
    if (event.target && event.target.matches && event.target.matches("input, textarea, select")) return;
    if (event.code !== "Space") return;
    if ($("screen-practise").hidden) return;
    event.preventDefault();
    if (state === "playing") pause();
    else play(null).catch((e) => setStatus(e.message || "Playback failed."));
  });

  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(relayout, 200);
  });

  initTools();
  window.Practise = { open: open, close: close, invalidate: invalidate };
})();
