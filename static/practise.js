/* Practise screen. OpenSheetMusicDisplay draws the MusicXML and its cursor.
   Tone.js plays the same notes. Both follow one timeline taken from OSMD
   (whole-note positions and the score's BPM), so the cursor stays with the sound.
   The cursor is only scrolled when it leaves the screen: OSMD's own followCursor
   recentres on every note, which jumps a multi-stave score. */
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
  let shownIndex = -1;
  let state = "stopped";
  let epoch = 0;
  let tonePart = null;
  let celloSynth = null;
  let otherSynth = null;
  let clickSynth = null;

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

  function userBpm() {
    const n = Number($("tempo").value);
    return n >= 20 ? n : 60;
  }

  function markedBase() {
    for (let i = 0; i < steps.length; i++) if (steps[i].bpm > 0) return steps[i].bpm;
    return userBpm();
  }

  function effectiveBpm(stepBpm, slider, base) {
    const marked = stepBpm > 0 ? stepBpm : base;
    return marked * (slider / base);
  }

  function firstIndex(bar) {
    const n = Number(bar);
    if (!Number.isFinite(n)) return 0;
    for (let i = 0; i < steps.length; i++) if (steps[i].measure >= n) return i;
    return Math.max(0, steps.length - 1);
  }

  function lastIndex(bar) {
    const n = Number(bar);
    if (!Number.isFinite(n)) return steps.length - 1;
    let idx = -1;
    for (let i = 0; i < steps.length; i++) if (steps[i].measure <= n) idx = i;
    return idx < 0 ? 0 : idx;
  }

  function buildTimes(slider) {
    const base = markedBase();
    const times = new Array(steps.length);
    let t = 0;
    for (let i = 0; i < steps.length; i++) {
      times[i] = t;
      const next = steps[i + 1];
      let dt;
      if (next) dt = Math.max(0, next.ts - steps[i].ts);
      else {
        let longest = 0.25;
        for (const note of steps[i].notes) longest = Math.max(longest, note.len || 0);
        dt = longest;
      }
      t += dt * 4 * (60 / effectiveBpm(steps[i].bpm, slider, base));
    }
    return { times: times, end: t, base: base };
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

  function emphasise(partIndex) {
    if (!osmd) return;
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
            if (graphic && graphic.setColor) graphic.setColor(color);
          }
        }
      }
    }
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
          if (!hz || !Number.isFinite(hz)) continue;
          const len = note.Length && note.Length.RealValue;
          notes.push({ hz: hz, len: len || 0, partIndex: partIndex });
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

  function fillParts() {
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
    select.value = String(cello);
    const chosen = instruments[cello];
    $("part-hint").textContent = chosen
      ? "The " + (chosen.Name || "selected part") + " is in red. Other parts stay dark so you can still read them."
      : "";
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
    ["play", "pause", "stop", "tempo", "start-bar", "end-bar", "zoom-in", "zoom-out"].forEach((id) => {
      $(id).disabled = !on;
    });
  }

  async function draw(xml) {
    const score = $("score");
    setStatus("Drawing the score…");
    if (osmd && osmd.clear) {
      try { osmd.clear(); } catch (e) { /* a half-loaded sheet can already be gone */ }
    }
    score.replaceChildren();
    const OSMD = window.opensheetmusicdisplay.OpenSheetMusicDisplay;
    osmd = new OSMD(score, {
      autoResize: false,
      backend: "svg",
      drawTitle: true,
      drawPartNames: true,
      drawMeasureNumbers: true,
      followCursor: false,
      pageFormat: "Endless",
      cursorsOptions: [{ type: 0, color: "#2b6cb0", alpha: 0.55, follow: false }],
    });
    await osmd.load(xml);
    await new Promise((resolve) => setTimeout(resolve, 30));
    osmd.render();
    fillParts();
    emphasise(selectedPart());
    steps = collect();
    setBarsFromScore();
    setTempoFromScore();
    if (!steps.length) {
      setStatus("This score has nothing to play.");
      enableControls(false);
      return;
    }
    enableControls(true);
    jumpTo(0);
    setStatus("Ready");
  }

  function stopTransport() {
    epoch += 1;
    state = "stopped";
    if (!window.Tone) return;
    try {
      Tone.Transport.stop();
      Tone.Transport.cancel(0);
      Tone.Transport.position = 0;
    } catch (e) { /* transport may not have started */ }
    if (tonePart) {
      try { tonePart.dispose(); } catch (e) { /* already disposed */ }
      tonePart = null;
    }
  }

  function ensureSynths() {
    if (celloSynth) return;
    celloSynth = new Tone.PolySynth({
      voice: Tone.Synth,
      maxPolyphony: 48,
      options: { oscillator: { type: "triangle" }, envelope: { attack: 0.05, decay: 0.1, sustain: 0.7, release: 0.4 } },
    });
    otherSynth = new Tone.PolySynth({
      voice: Tone.Synth,
      maxPolyphony: 64,
      options: { oscillator: { type: "sine" }, envelope: { attack: 0.02, decay: 0.08, sustain: 0.45, release: 0.25 } },
    });
    celloSynth.volume.value = -6;
    otherSynth.volume.value = -16;
    celloSynth.toDestination();
    otherSynth.toDestination();
    try {
      clickSynth = new Tone.MembraneSynth({ pitchDecay: 0.008, octaves: 4 });
      clickSynth.volume.value = -6;
      clickSynth.toDestination();
    } catch (e) {
      clickSynth = new Tone.Synth({ oscillator: { type: "square" } }).toDestination();
    }
  }

  async function play(resumeAt) {
    if (!osmd || !steps.length) return;
    if (resumeAt == null && state === "paused") {
      Tone.Transport.start();
      state = "playing";
      return;
    }
    if (resumeAt == null && state === "playing") return;
    if (!libsReady()) {
      setStatus("The score player did not load. Check the network and reload the page.");
      return;
    }
    await Tone.start();
    ensureSynths();
    stopTransport();
    const token = epoch;
    const slider = userBpm();
    const built = buildTimes(slider);
    const looping = $("loop").checked;
    const fromBar = firstIndex($("start-bar").value);
    let endIdx = looping ? lastIndex($("end-bar").value) : steps.length - 1;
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
      const mute = $("mute").checked;
      for (let n = 0; n < ev.notes.length; n++) {
        const note = ev.notes[n];
        if (mute && note.partIndex !== partIndex) continue;
        const lead = note.partIndex === partIndex;
        const whole = note.len > 0 ? note.len : 0.05;
        const dur = Math.min(8, Math.max(0.05, whole * 4 * (60 / ev.bpm)));
        (lead ? celloSynth : otherSynth).triggerAttackRelease(note.hz, dur, time, lead ? 0.9 : 0.35);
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
      const response = await fetch("/api/pieces/" + meta.id, { method: "DELETE" });
      if (!response.ok && response.status !== 204) {
        setStatus("Could not delete this piece.");
        return;
      }
      stopTransport();
      loadedKey = "";
      sessionStorage.removeItem("cellotutor-piece");
      location.hash = "#library";
    });
    box.appendChild(del);
  }

  async function loadMovement(index) {
    movement = index;
    const mov = meta.movements[index];
    const response = await fetch("/api/pieces/" + meta.id + "/files/" + encodeURIComponent(mov.files.musicxml));
    if (!response.ok) throw new Error("Could not open the MusicXML.");
    stopTransport();
    await draw(await response.text());
  }

  function showChooser() {
    $("piece-title").textContent = "Practise";
    $("score").textContent = "";
    setStatus("Choose a piece from the library.");
    enableControls(false);
  }

  async function open(id) {
    if (!id) {
      showChooser();
      return;
    }
    if (id === loadedKey && osmd) return;
    if (!libsReady()) {
      $("piece-title").textContent = "Practise";
      setStatus("The score player did not load. Check the network and reload the page.");
      return;
    }
    const token = ++loadToken;
    stopTransport();
    setStatus("Opening…");
    enableControls(false);
    let response;
    try {
      response = await fetch("/api/pieces/" + encodeURIComponent(id));
    } catch (e) {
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
    loadedKey = id;
    sessionStorage.setItem("cellotutor-piece", id);
    $("piece-title").textContent = meta.title || "Untitled";
    const notice = $("piece-notice");
    if (meta.notice) {
      $("piece-notice-text").textContent = meta.notice;
      notice.hidden = false;
    } else {
      notice.hidden = true;
    }
    showFiles();
    try {
      await loadMovement(0);
    } catch (e) {
      console.error(e);
      setStatus(e.message || "Could not draw this score.");
    }
  }

  function close() {
    stopTransport();
  }

  function relayout() {
    if (!osmd || state === "playing") return;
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
  $("part").addEventListener("change", () => emphasise(selectedPart()));
  $("tempo").addEventListener("input", () => { $("tempo-out").textContent = $("tempo").value + " BPM"; });
  $("tempo").addEventListener("change", () => {
    if (state === "stopped" || !steps.length) return;
    const index = Math.max(0, shownIndex);
    play(index).catch((e) => { console.error(e); setStatus(e.message || "Playback failed."); });
  });
  $("start-bar").addEventListener("change", () => {
    if (state === "stopped" && steps.length) jumpTo(firstIndex($("start-bar").value));
  });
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

  window.Practise = { open: open, close: close };
})();
