/* Pure playback timeline helpers for cellotutor.
   UMD/ESM compatible: works via <script src="/static/timeline.js"> (window.Timeline)
   and via Node import() in node --test. */
(function (root, factory) {
  if (typeof exports === "object" && typeof module === "object") {
    factory(exports);
  } else {
    var api = {};
    factory(api);
    root.Timeline = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (exports) {
  "use strict";

  function markedBase(steps, fallbackBpm) {
    var fb = Number(fallbackBpm);
    var fallback = Number.isFinite(fb) && fb > 0 ? fb : 60;
    if (!Array.isArray(steps)) return fallback;
    for (var i = 0; i < steps.length; i++) {
      var bpm = steps[i] ? Number(steps[i].bpm) : NaN;
      if (Number.isFinite(bpm) && bpm > 0) return bpm;
    }
    return fallback;
  }

  function effectiveBpm(stepBpm, slider, base) {
    var b = Number(base);
    var safeBase = Number.isFinite(b) && b > 0 ? b : 60;
    var s = Number(slider);
    var safeSlider = Number.isFinite(s) && s > 0 ? s : safeBase;
    var m = Number(stepBpm);
    var marked = Number.isFinite(m) && m > 0 ? m : safeBase;
    return marked * (safeSlider / safeBase);
  }

  function firstIndex(steps, bar) {
    if (!Array.isArray(steps) || !steps.length) return 0;
    var n = Number(bar);
    if (!Number.isFinite(n)) return 0;
    for (var i = 0; i < steps.length; i++) {
      if (steps[i].measure >= n) return i;
    }
    return Math.max(0, steps.length - 1);
  }

  function lastIndex(steps, bar) {
    if (!Array.isArray(steps) || !steps.length) return 0;
    var n = Number(bar);
    if (!Number.isFinite(n)) return steps.length - 1;
    var idx = -1;
    for (var i = 0; i < steps.length; i++) {
      if (steps[i].measure <= n) idx = i;
    }
    return idx < 0 ? 0 : idx;
  }

  function buildTimes(steps, slider, fallbackBpm) {
    if (!Array.isArray(steps) || !steps.length) {
      return { times: [], end: 0, base: markedBase([], fallbackBpm || slider) };
    }
    var base = markedBase(steps, fallbackBpm || slider);
    var times = new Array(steps.length);
    var t = 0;
    for (var i = 0; i < steps.length; i++) {
      times[i] = t;
      var next = steps[i + 1];
      var dt;
      if (next) {
        dt = Math.max(0, next.ts - steps[i].ts);
      } else {
        var longest = 0.25;
        var notes = steps[i].notes || [];
        for (var j = 0; j < notes.length; j++) {
          longest = Math.max(longest, notes[j].len || 0);
        }
        dt = longest;
      }
      t += dt * 4 * (60 / effectiveBpm(steps[i].bpm, slider, base));
    }
    return { times: times, end: t, base: base };
  }

  exports.markedBase = markedBase;
  exports.effectiveBpm = effectiveBpm;
  exports.firstIndex = firstIndex;
  exports.lastIndex = lastIndex;
  exports.buildTimes = buildTimes;
});
