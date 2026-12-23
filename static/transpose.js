/* Non-destructive MusicXML transposition & clef re-notation for cellotutor.
   Ported from musicxmlbygoogle/lib/scoreTranspose.ts with stale <accidental> cleanup.
   UMD/ESM compatible: works via <script src="/static/transpose.js"> (window.Transpose)
   and via Node import() in node --test. */
(function (root, factory) {
  if (typeof exports === "object" && typeof module === "object") {
    factory(exports);
  } else {
    var api = {};
    factory(api);
    root.Transpose = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (exports) {
  "use strict";

  var LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
  var LETTER_PITCH_CLASS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  var SHARP_ORDER = ["F", "C", "G", "D", "A", "E", "B"];
  var FLAT_ORDER = ["B", "E", "A", "D", "G", "C", "F"];

  var CLEF_SHAPES = {
    treble: { sign: "G", line: "2" },
    bass: { sign: "F", line: "4" },
    alto: { sign: "C", line: "3" },
    tenor: { sign: "C", line: "4" },
  };

  var CLEF_CENTRES = {
    treble: 71, // B4
    bass: 50,   // D3
    alto: 60,   // C4
    tenor: 57,  // A3
  };

  var CLEF_LABELS = {
    original: "",
    treble: "treble clef",
    bass: "bass clef",
    alto: "alto clef",
    tenor: "tenor clef",
  };

  var NOTE_PITCH_TAGS = { step: "step", alter: "alter", octave: "octave" };

  function stepToMidi(step, alter, octave) {
    if (alter === void 0) alter = 0;
    if (octave === void 0) octave = 4;
    var key = String(step || "C").trim().toUpperCase();
    var base = Object.prototype.hasOwnProperty.call(LETTER_PITCH_CLASS, key)
      ? LETTER_PITCH_CLASS[key]
      : 0;
    return (octave + 1) * 12 + base + alter;
  }

  function fifthsToKeyName(fifths, mode) {
    if (mode === void 0) mode = "major";
    var majorKeys = {
      "-7": "Cb Major",
      "-6": "Gb Major",
      "-5": "Db Major",
      "-4": "Ab Major",
      "-3": "Eb Major",
      "-2": "Bb Major",
      "-1": "F Major",
      "0": "C Major",
      "1": "G Major",
      "2": "D Major",
      "3": "A Major",
      "4": "E Major",
      "5": "B Major",
      "6": "F# Major",
      "7": "C# Major",
    };
    var minorKeys = {
      "-7": "Ab Minor",
      "-6": "Eb Minor",
      "-5": "Bb Minor",
      "-4": "F Minor",
      "-3": "C Minor",
      "-2": "G Minor",
      "-1": "D Minor",
      "0": "A Minor",
      "1": "E Minor",
      "2": "B Minor",
      "3": "F# Minor",
      "4": "C# Minor",
      "5": "G# Minor",
      "6": "D# Minor",
      "7": "A# Minor",
    };
    var k = String(fifths);
    if (String(mode || "").toLowerCase().indexOf("min") === 0) {
      return minorKeys[k] || "A Minor";
    }
    return majorKeys[k] || "C Major";
  }

  function keyAlterations(fifths) {
    var alters = { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 };
    if (fifths > 0) {
      var sharpCount = Math.min(7, fifths);
      for (var i = 0; i < sharpCount; i++) alters[SHARP_ORDER[i]] = 1;
    } else if (fifths < 0) {
      var flatCount = Math.min(7, -fifths);
      for (var j = 0; j < flatCount; j++) alters[FLAT_ORDER[j]] = -1;
    }
    return alters;
  }

  function fifthsForPitchClass(pitchClass, preferSharps) {
    var target = ((pitchClass % 12) + 12) % 12;
    var best = 0;
    var bestCost = Infinity;
    for (var fifths = -7; fifths <= 7; fifths++) {
      if ((((fifths * 7) % 12) + 12) % 12 !== target) continue;
      var cost = Math.abs(fifths);
      if (fifths > 0 && !preferSharps) cost += 0.5;
      if (fifths < 0 && preferSharps) cost += 0.5;
      if (cost < bestCost) {
        bestCost = cost;
        best = fifths;
      }
    }
    return best;
  }

  function transposeFifths(fifths, shiftSemitones) {
    var shift = ((shiftSemitones % 12) + 12) % 12;
    if (shift === 0) return fifths;
    var preferSharps = fifths > 0 || (fifths === 0 && shiftSemitones > 0);
    return fifthsForPitchClass(fifths * 7 + shift, preferSharps);
  }

  function spellMidi(midiPitch, fifths) {
    var alters = keyAlterations(fifths);
    var baseOctave = Math.floor(midiPitch / 12) - 1;
    var best = null;

    for (var li = 0; li < LETTERS.length; li++) {
      var letter = LETTERS[li];
      for (var octave = baseOctave - 1; octave <= baseOctave + 2; octave++) {
        var naturalPitch = (octave + 1) * 12 + LETTER_PITCH_CLASS[letter];
        var alter = midiPitch - naturalPitch;
        if (alter < -2 || alter > 2) continue;
        var cost = alter === alters[letter] ? 0 : Math.abs(alter) + 0.25;
        if (!best || cost < best.cost) {
          best = { step: letter, alter: alter, octave: octave, cost: cost };
        }
      }
    }

    if (!best) {
      var names = ["C", "C", "D", "D", "E", "F", "F", "G", "G", "A", "A", "B"];
      var fallbackAlter = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
      var pc = ((midiPitch % 12) + 12) % 12;
      return { step: names[pc], alter: fallbackAlter[pc], octave: Math.floor(midiPitch / 12) - 1 };
    }
    return { step: best.step, alter: best.alter, octave: best.octave };
  }

  function readPitch(pitchEl, tags) {
    var stepEl = pitchEl.querySelector(tags.step);
    if (!stepEl) return null;
    var step = (stepEl.textContent || "C").trim().toUpperCase();
    var alterEl = pitchEl.querySelector(tags.alter);
    var octaveEl = pitchEl.querySelector(tags.octave);
    var alter = 0;
    if (alterEl) {
      var parsedAlter = parseFloat(alterEl.textContent);
      if (!Number.isFinite(parsedAlter)) return null;
      alter = parsedAlter;
    }
    var octave = parseInt(octaveEl ? octaveEl.textContent : "4", 10);
    if (!Number.isInteger(alter) || !Number.isFinite(octave)) return null;
    return { step: step, alter: alter, octave: octave };
  }

  function removeElement(el) {
    if (!el) return;
    if (typeof el.remove === "function") el.remove();
    else if (el.parentNode) el.parentNode.removeChild(el);
  }

  function createXmlElement(doc, contextEl, tagName) {
    var ns = contextEl && contextEl.namespaceURI;
    if (ns && typeof doc.createElementNS === "function") {
      return doc.createElementNS(ns, tagName);
    }
    return doc.createElement(tagName);
  }

  function writePitch(pitchEl, tags, spelled) {
    var stepEl = pitchEl.querySelector(tags.step);
    if (!stepEl) return;
    stepEl.textContent = spelled.step;

    var octaveEl = pitchEl.querySelector(tags.octave);
    if (octaveEl) octaveEl.textContent = String(spelled.octave);

    var alterEl = pitchEl.querySelector(tags.alter);
    if (spelled.alter === 0) {
      if (alterEl) removeElement(alterEl);
    } else if (alterEl) {
      alterEl.textContent = String(spelled.alter);
    } else {
      var newAlter = createXmlElement(pitchEl.ownerDocument, pitchEl, tags.alter);
      newAlter.textContent = String(spelled.alter);
      if (stepEl.parentNode) {
        stepEl.parentNode.insertBefore(newAlter, stepEl.nextSibling);
      }
    }
  }

  function localTag(el) {
    return (el && (el.localName || el.nodeName || "")).toLowerCase();
  }

  function stripNoteAccidentals(noteEl) {
    if (!noteEl || localTag(noteEl) !== "note") return;
    var children = Array.from(noteEl.children || noteEl.childNodes || []);
    for (var i = 0; i < children.length; i++) {
      var child = children[i];
      if (child.nodeType === 1 && localTag(child) === "accidental") {
        removeElement(child);
      }
    }
  }

  function transposePitch(pitchEl, tags, fifths, shiftSemitones) {
    var pitch = readPitch(pitchEl, tags);
    if (!pitch) return false;
    var midiPitch = stepToMidi(pitch.step, pitch.alter, pitch.octave) + shiftSemitones;
    writePitch(pitchEl, tags, spellMidi(midiPitch, fifths));
    stripNoteAccidentals(pitchEl.parentNode);
    return true;
  }

  function median(values) {
    if (!values.length) return null;
    var sorted = values.slice().sort(function (a, b) { return a - b; });
    return sorted[Math.floor(sorted.length / 2)];
  }

  function clefNameFor(clefEl) {
    var signEl = clefEl.querySelector("sign");
    var lineEl = clefEl.querySelector("line");
    var sign = (signEl ? signEl.textContent : "").trim().toUpperCase();
    var line = (lineEl ? lineEl.textContent : "").trim();
    if (sign === "G" && line === "2") return "treble";
    if (sign === "F" && line === "4") return "bass";
    if (sign === "C" && line === "3") return "alto";
    if (sign === "C" && line === "4") return "tenor";
    return null;
  }

  function isNonPitchedClef(clefEl) {
    var signEl = clefEl.querySelector("sign");
    var sign = (signEl ? signEl.textContent : "").trim().toLowerCase();
    return sign === "percussion" || sign === "tab";
  }

  function writeClefShape(clefEl, clef) {
    var shape = CLEF_SHAPES[clef];
    if (!shape) return;
    var signEl = clefEl.querySelector("sign");
    if (signEl) {
      signEl.textContent = shape.sign;
    } else {
      var newSign = createXmlElement(clefEl.ownerDocument, clefEl, "sign");
      newSign.textContent = shape.sign;
      clefEl.appendChild(newSign);
    }

    var lineEl = clefEl.querySelector("line");
    if (lineEl) {
      lineEl.textContent = shape.line;
    } else {
      var newLine = createXmlElement(clefEl.ownerDocument, clefEl, "line");
      newLine.textContent = shape.line;
      clefEl.appendChild(newLine);
    }

    var octChange = clefEl.querySelector("clef-octave-change");
    if (octChange) removeElement(octChange);
  }

  function applyClefOverride(doc, clef) {
    var parts = doc.querySelectorAll("part");
    for (var p = 0; p < parts.length; p++) {
      var part = parts[p];
      var pitchesByStaff = new Map();
      var notes = part.querySelectorAll("note");
      for (var n = 0; n < notes.length; n++) {
        var note = notes[n];
        var pitchEl = note.querySelector("pitch");
        var pitch = pitchEl ? readPitch(pitchEl, NOTE_PITCH_TAGS) : null;
        if (!pitch) continue;
        var staffEl = note.querySelector("staff");
        var staff = parseInt(staffEl ? staffEl.textContent : "1", 10) || 1;
        var list = pitchesByStaff.get(staff) || [];
        list.push(stepToMidi(pitch.step, pitch.alter, pitch.octave));
        pitchesByStaff.set(staff, list);
      }

      var clefEls = Array.from(part.querySelectorAll("clef"));
      var stavesEl = part.querySelector("attributes > staves");
      var declaredStaves = parseInt(stavesEl ? stavesEl.textContent : "0", 10) || 0;
      var staffNumbers = new Set(pitchesByStaff.keys());
      for (var c = 0; c < clefEls.length; c++) {
        staffNumbers.add(parseInt(clefEls[c].getAttribute("number") || "1", 10) || 1);
      }
      var maxStaff = 1;
      if (declaredStaves > maxStaff) maxStaff = declaredStaves;
      staffNumbers.forEach(function (num) {
        if (num > maxStaff) maxStaff = num;
      });
      var staffCount = maxStaff;

      var targetStaff = 1;
      var bestDistance = Infinity;
      pitchesByStaff.forEach(function (pitches, staffNum) {
        var centrePitch = median(pitches);
        if (centrePitch === null) return;
        var distance = Math.abs(centrePitch - CLEF_CENTRES[clef]);
        if (distance < bestDistance) {
          bestDistance = distance;
          targetStaff = staffNum;
        }
      });

      for (var ci = 0; ci < clefEls.length; ci++) {
        var clefEl = clefEls[ci];
        if (isNonPitchedClef(clefEl)) continue;
        var staffNumber = parseInt(clefEl.getAttribute("number") || "1", 10) || 1;
        if (staffCount === 1 || staffNumber === targetStaff) {
          writeClefShape(clefEl, clef);
        } else if (!clefNameFor(clefEl) && (pitchesByStaff.get(staffNumber) || []).length === 0) {
          writeClefShape(clefEl, clef);
        }
      }
    }
  }

  function transposeKeySignature(keyEl, shiftSemitones) {
    var fifthsEl = keyEl.querySelector("fifths");
    var cancelEl = keyEl.querySelector("cancel");
    if (cancelEl) {
      var parsedCancel = parseInt(cancelEl.textContent, 10);
      if (Number.isFinite(parsedCancel)) {
        cancelEl.textContent = String(transposeFifths(parsedCancel, shiftSemitones));
      }
    }
    if (!fifthsEl) return null;
    var next = transposeFifths(parseInt(fifthsEl.textContent || "0", 10) || 0, shiftSemitones);
    fifthsEl.textContent = String(next);
    return next;
  }

  function transposeKeySteps(keyEl, fifths, shiftSemitones) {
    var pendingStep = null;
    var children = Array.from(keyEl.children || []);
    for (var i = 0; i < children.length; i++) {
      var child = children[i];
      var name = localTag(child);
      if (name === "key-step") {
        pendingStep = child;
        continue;
      }
      if (name !== "key-alter" || !pendingStep) continue;
      var step = (pendingStep.textContent || "C").trim().toUpperCase();
      var parsedAlter = parseFloat(child.textContent);
      if (Number.isFinite(parsedAlter) && Number.isInteger(parsedAlter)) {
        var spelled = spellMidi(stepToMidi(step, parsedAlter, 4) + shiftSemitones, fifths);
        pendingStep.textContent = spelled.step;
        child.textContent = String(spelled.alter);
      }
      pendingStep = null;
    }
  }

  function transposeHarmonyPitch(harmonyEl, tag, fifths, shiftSemitones) {
    var children = Array.from(harmonyEl.children || []);
    var pitchEl = null;
    for (var i = 0; i < children.length; i++) {
      if (localTag(children[i]) === tag) {
        pitchEl = children[i];
        break;
      }
    }
    if (!pitchEl) return;
    transposePitch(
      pitchEl,
      { step: tag + "-step", alter: tag + "-alter", octave: tag + "-octave" },
      fifths,
      shiftSemitones
    );
  }

  function readKey(xmlDoc) {
    var parts = xmlDoc.querySelectorAll("part");
    var fifthsElem = null;
    var modeElem = null;
    for (var i = 0; i < parts.length; i++) {
      var clefs = parts[i].querySelectorAll("clef");
      var nonPitchedOnly = clefs.length > 0 && Array.from(clefs).every(isNonPitchedClef)
        && parts[i].querySelectorAll("note > pitch").length === 0;
      if (nonPitchedOnly) continue;
      fifthsElem = parts[i].querySelector("key > fifths");
      modeElem = parts[i].querySelector("key > mode");
      if (fifthsElem) break;
    }
    if (!fifthsElem) fifthsElem = xmlDoc.querySelector("key > fifths");
    if (!modeElem) modeElem = xmlDoc.querySelector("key > mode");
    var fifths = fifthsElem && fifthsElem.textContent ? parseInt(fifthsElem.textContent, 10) || 0 : 0;
    var modeText = modeElem && modeElem.textContent ? modeElem.textContent.trim().toLowerCase() : "";
    return { fifths: fifths, mode: modeText.indexOf("min") === 0 ? "minor" : "major" };
  }

  function getDomGlobals(options) {
    var DP = (options && options.DOMParser) || (typeof DOMParser !== "undefined" ? DOMParser : globalThis.DOMParser);
    var XS = (options && options.XMLSerializer) || (typeof XMLSerializer !== "undefined" ? XMLSerializer : globalThis.XMLSerializer);
    if (!DP || !XS) {
      throw new Error("DOMParser and XMLSerializer are required to transpose MusicXML.");
    }
    return { DOMParser: DP, XMLSerializer: XS };
  }

  function ensureKeySignature(part, fifths) {
    var firstMeasure = part.querySelector("measure");
    if (!firstMeasure) return;
    var doc = part.ownerDocument;
    var attrs = firstMeasure.querySelector("attributes");
    if (!attrs) {
      attrs = createXmlElement(doc, firstMeasure, "attributes");
      firstMeasure.insertBefore(attrs, firstMeasure.firstChild || null);
    }
    var keyEl = createXmlElement(doc, attrs, "key");
    var fifthsEl = createXmlElement(doc, keyEl, "fifths");
    fifthsEl.textContent = String(fifths);
    keyEl.appendChild(fifthsEl);
    var divisionsEl = attrs.querySelector("divisions");
    if (divisionsEl && divisionsEl.nextSibling) {
      attrs.insertBefore(keyEl, divisionsEl.nextSibling);
    } else if (divisionsEl) {
      attrs.appendChild(keyEl);
    } else {
      attrs.insertBefore(keyEl, attrs.firstChild || null);
    }
  }

  function transposeMusicXml(xmlString, semitones, clef, options) {
    if (clef === void 0 || !Object.prototype.hasOwnProperty.call(CLEF_LABELS, clef)) {
      clef = "original";
    }
    var shift = Math.max(-12, Math.min(12, Math.round(Number(semitones) || 0)));
    var clefChanged = clef !== "original";
    var dom = getDomGlobals(options);
    var doc = new dom.DOMParser().parseFromString(String(xmlString || ""), "text/xml");
    if (doc.querySelector("parsererror")) {
      throw new Error("The score is not valid MusicXML and could not be transposed.");
    }

    var originalKey = readKey(doc);
    if (shift === 0 && !clefChanged) {
      return {
        musicXml: xmlString,
        transposed: false,
        fifths: originalKey.fifths,
        mode: originalKey.mode,
        keyName: fifthsToKeyName(originalKey.fifths, originalKey.mode),
      };
    }

    var firstFifths = null;
    if (shift !== 0) {
      var parts = doc.querySelectorAll("part");
      for (var p = 0; p < parts.length; p++) {
        var part = parts[p];
        var clefs = part.querySelectorAll("clef");
        var percussionOnly = clefs.length > 0 && Array.from(clefs).every(isNonPitchedClef)
          && part.querySelectorAll("note > pitch").length === 0;
        if (percussionOnly) continue;

        var hasKey = part.querySelectorAll("key > fifths").length > 0
          || part.querySelectorAll("key > key-step").length > 0;
        var measures = part.querySelectorAll("measure");
        var hasInitialKey = measures.length > 0 && measures[0].querySelectorAll("key > fifths").length > 0;
        var fifths = hasInitialKey ? originalKey.fifths : transposeFifths(originalKey.fifths, shift);
        for (var m = 0; m < measures.length; m++) {
          var measure = measures[m];
          var keys = measure.querySelectorAll("key");
          for (var k = 0; k < keys.length; k++) {
            var next = transposeKeySignature(keys[k], shift);
            if (next !== null) {
              fifths = next;
              if (firstFifths === null) firstFifths = next;
            }
            transposeKeySteps(keys[k], fifths, shift);
          }

          var pitches = measure.querySelectorAll("note > pitch");
          for (var np = 0; np < pitches.length; np++) {
            transposePitch(pitches[np], NOTE_PITCH_TAGS, fifths, shift);
          }

          var harmonies = measure.querySelectorAll("harmony");
          for (var h = 0; h < harmonies.length; h++) {
            transposeHarmonyPitch(harmonies[h], "root", fifths, shift);
            transposeHarmonyPitch(harmonies[h], "bass", fifths, shift);
          }
        }
        if (!hasKey && part.querySelectorAll("note > pitch").length > 0) {
          ensureKeySignature(part, fifths);
          if (firstFifths === null) firstFifths = fifths;
        }
      }
    }

    if (clefChanged) {
      applyClefOverride(doc, clef);
    }

    var serialized = new dom.XMLSerializer().serializeToString(doc);
    if (serialized.trimStart().indexOf("<?xml") !== 0) {
      serialized = '<?xml version="1.0" encoding="UTF-8"?>\n' + serialized;
    }

    var outFifths = firstFifths !== null ? firstFifths : originalKey.fifths;
    return {
      musicXml: serialized,
      transposed: true,
      fifths: outFifths,
      mode: originalKey.mode,
      keyName: fifthsToKeyName(outFifths, originalKey.mode),
    };
  }

  exports.CLEF_LABELS = CLEF_LABELS;
  exports.stepToMidi = stepToMidi;
  exports.fifthsToKeyName = fifthsToKeyName;
  exports.transposeFifths = transposeFifths;
  exports.spellMidi = spellMidi;
  exports.transposePitch = transposePitch;
  exports.transposeMusicXml = transposeMusicXml;
});
