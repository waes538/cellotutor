/* Library and Add a piece. The practise screen lives in practise.js. */
(function () {
  const $ = (id) => document.getElementById(id);

  function show(name) {
    ["library", "add", "practise"].forEach((screen) => {
      const on = screen === name;
      $("screen-" + screen).hidden = !on;
      const link = $("nav-" + screen);
      if (on) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  }

  function formatDate(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  }

  function buttonLink(label, href, primary) {
    const a = document.createElement("a");
    a.className = primary ? "btn primary" : "btn";
    a.href = href;
    a.textContent = label;
    return a;
  }

  function fileHref(id, name) {
    return "/api/pieces/" + id + "/files/" + encodeURIComponent(name);
  }

  async function loadLibrary() {
    const list = $("library-list");
    const empty = $("library-empty");
    list.replaceChildren();
    let pieces = [];
    try {
      const response = await fetch("/api/pieces");
      if (!response.ok) throw new Error("Could not load the library.");
      pieces = await response.json();
    } catch (e) {
      empty.hidden = false;
      empty.textContent = e.message;
      return;
    }
    empty.hidden = pieces.length !== 0;
    empty.textContent = "No pieces yet.";
    pieces.forEach((piece) => {
      const card = document.createElement("article");
      card.className = "piece";
      const title = document.createElement("h2");
      title.textContent = piece.title || "Untitled";
      const when = document.createElement("p");
      when.className = "when";
      when.textContent = formatDate(piece.created);
      const row = document.createElement("div");
      row.className = "row";
      row.appendChild(buttonLink("Practise", "#practise/" + piece.id, true));
      (piece.movements || []).forEach((mov, i) => {
        const prefix = piece.movements.length > 1 ? (i + 1) + " " : "";
        if (mov.files.pdf) row.appendChild(buttonLink(prefix + "PDF", fileHref(piece.id, mov.files.pdf)));
        if (mov.files.musicxml) row.appendChild(buttonLink(prefix + "MusicXML", fileHref(piece.id, mov.files.musicxml)));
        if (mov.files.midi) row.appendChild(buttonLink(prefix + "MIDI", fileHref(piece.id, mov.files.midi)));
      });
      const del = document.createElement("button");
      del.type = "button";
      del.className = "ghost";
      del.textContent = "Delete";
      del.addEventListener("click", async () => {
        if (!confirm("Delete “" + (piece.title || "this piece") + "”?")) return;
        const response = await fetch("/api/pieces/" + piece.id, { method: "DELETE" });
        if (!response.ok && response.status !== 204) return;
        if (sessionStorage.getItem("cellotutor-piece") === piece.id) {
          sessionStorage.removeItem("cellotutor-piece");
        }
        if (window.Practise && typeof window.Practise.invalidate === "function") {
          window.Practise.invalidate(piece.id);
        }
        loadLibrary();
      });
      row.appendChild(del);
      card.appendChild(title);
      card.appendChild(when);
      card.appendChild(row);
      list.appendChild(card);
    });
  }

  async function downloadBlob(response) {
    const disposition = response.headers.get("Content-Disposition") || "";
    const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
    let name = "score";
    if (match) {
      try {
        name = decodeURIComponent(match[1]);
      } catch (_e) {
        name = match[1];
      }
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return name;
  }

  function formData(form, extra) {
    const data = new FormData(form);
    if ($("keep").checked) {
      data.set("slow_by", "0");
      data.set("default_tempo", "");
      data.set("tempo", "");
    }
    if (extra) Object.keys(extra).forEach((key) => data.set(key, extra[key]));
    if (!form.mscz.checked) data.set("mscz", "0");
    return data;
  }

  function errorText(response) {
    return response.json().then((body) => body.error || ("Request failed (HTTP " + response.status + ")"))
      .catch(() => "Request failed (HTTP " + response.status + ").");
  }

  const form = $("add-form");
  const status = $("add-status");
  const go = $("add-go");

  $("file").addEventListener("change", () => {
    const file = $("file").files[0];
    $("file-name").textContent = file ? file.name : "PDF, photo, MuseScore or MusicXML.";
  });
  form.addEventListener("change", () => {
    const keep = $("keep").checked;
    ["slow_by", "default_tempo", "tempo"].forEach((name) => { form[name].disabled = keep; });
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    go.disabled = true;
    status.className = "";
    status.textContent = "Adding… a photo of a score can take several minutes.";
    try {
      const response = await fetch("/api/pieces", { method: "POST", body: formData(form) });
      if (!response.ok) throw new Error(await errorText(response));
      const meta = await response.json();
      sessionStorage.setItem("cellotutor-piece", meta.id);
      form.reset();
      ["slow_by", "default_tempo", "tempo"].forEach((name) => { form[name].disabled = false; });
      $("file-name").textContent = "PDF, photo, MuseScore or MusicXML.";
      location.hash = "#practise/" + meta.id;
    } catch (e) {
      status.className = "warn";
      status.textContent = e.message;
    } finally {
      go.disabled = false;
    }
  });

  $("violy").addEventListener("click", async () => {
    if (!$("file").files[0]) {
      status.textContent = "Choose a file first.";
      return;
    }
    $("violy").disabled = true;
    status.className = "";
    status.textContent = "Preparing a Violy export…";
    try {
      const response = await fetch("/convert", { method: "POST", body: formData(form, { format: "violy" }) });
      if (!response.ok) throw new Error(await errorText(response));
      const name = await downloadBlob(response);
      status.textContent = "Downloaded " + name + ". It is not added to the library.";
    } catch (e) {
      status.className = "warn";
      status.textContent = e.message;
    } finally {
      $("violy").disabled = false;
    }
  });

  $("nav-practise").addEventListener("click", (event) => {
    const last = sessionStorage.getItem("cellotutor-piece");
    if (last && (location.hash === "#practise" || location.hash === "")) {
      event.preventDefault();
      location.hash = "#practise/" + last;
    }
  });

  function route() {
    const hash = location.hash || "#library";
    if (hash === "#practise" || hash.startsWith("#practise/") || hash.startsWith("#practise?")) {
      show("practise");
      let id = "";
      if (hash.startsWith("#practise/")) {
        const rawId = hash.slice("#practise/".length).split("?")[0];
        try {
          id = decodeURIComponent(rawId);
        } catch (_e) {
          id = "";
        }
      }
      window.Practise.open(id);
      return;
    }
    window.Practise.close();
    if (hash === "#add") show("add");
    else {
      show("library");
      loadLibrary();
    }
  }

  function checkEngines() {
    const hint = $("omr-gemini-hint");
    if (!hint) return;
    fetch("/healthz")
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => {
        if (!info) return;
        hint.textContent = info.gemini
          ? "(for PDF or photo uploads · Gemini OMR ready)"
          : "(for PDF or photo uploads · Gemini requires GEMINI_API_KEY)";
      })
      .catch(() => {});
  }

  window.addEventListener("hashchange", route);
  checkEngines();
  route();
})();
