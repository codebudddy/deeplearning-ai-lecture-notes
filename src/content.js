import { lessonKey, readDetails, readTranscript } from "./lib/lesson.js";
import { confirmButton, h, icon, noteView, send, usageRings } from "./lib/ui.js";
import sharedCss from "./shared.css";
import panelCss from "./content.css";
import montserrat from "@fontsource-variable/montserrat/files/montserrat-latin-wght-normal.woff2";

const HOST_ID = "lecture-notes-panel";

// Clicking the toolbar button runs this file again: close the panel if it is open, otherwise open it.
if (window.__lectureNotes?.isOpen()) window.__lectureNotes.close();
else {
  document.getElementById(HOST_ID)?.remove(); // left behind if the extension was updated meanwhile
  window.__lectureNotes = openPanel();
}

function openPanel() {
  const cleanup = new AbortController();
  const { signal } = cleanup;
  const body = h("div", { class: "body" });
  const rings = usageRings();
  const bar = h("div", { class: "bar" },
    h("strong", {}, "Lecture notes"),
    rings.root,
    h("button", { class: "round", type: "button", title: "All saved notes", "aria-label": "All saved notes", onclick: () => send({ type: "open" }) }, icon("notes")),
    h("button", { class: "round", type: "button", title: "Close", "aria-label": "Close", onclick: () => close() }, icon("close")));
  const grip = h("div", { class: "grip" });
  const host = h("div", { id: HOST_ID, popover: "manual", role: "dialog", "aria-label": "Lecture notes" });
  const shadow = host.attachShadow({ mode: "open" });
  shadow.append(h("style", {}, sharedCss, panelCss), h("div", { class: "panel" }, bar, body, grip));

  let current = null; // the note on screen
  let key = null;     // the lesson the panel belongs to
  let waitingForKey = false; // carry on by itself when the user comes back from Settings
  let turn = 0;       // goes up whenever the panel moves on, so late answers are ignored

  // ---- Window: over the video, movable, resizable, visible in full screen ----
  const box = startBox();
  const place = () => {
    box.width = Math.min(Math.max(box.width, 280), innerWidth - 16);
    box.height = Math.min(Math.max(box.height, 220), innerHeight - 16);
    box.left = Math.min(Math.max(box.left, 8), innerWidth - box.width - 8);
    box.top = Math.min(Math.max(box.top, 8), innerHeight - box.height - 8);
    for (const side of ["left", "top", "width", "height"]) host.style.setProperty(side, `${box[side]}px`, "important");
  };
  host.style.cssText = "all:initial;position:fixed;right:auto;bottom:auto;margin:0;padding:0;border:0;background:none;overflow:visible;display:block;z-index:2147483647";
  mount();

  function mount() {
    const full = document.fullscreenElement;
    (full && full.tagName !== "VIDEO" ? full : document.body).append(host);
    host.showPopover(); // moving an element closes its popover
    place();
  }

  function startBox() {
    const video = document.querySelector("video")?.getBoundingClientRect();
    const width = 390;
    if (!video?.width) return { left: innerWidth - width - 20, top: 80, width, height: 520 };
    // Leaves the player's controls at the bottom of the video free.
    return { left: video.right - width - 14, top: Math.max(video.top, 0) + 14, width, height: Math.max(video.height - 90, 360) };
  }
  const drag = (handle, move) => handle.addEventListener("pointerdown", (event) => {
    if (event.button || event.target.closest("button")) return;
    event.preventDefault();
    const from = { ...box };
    const { clientX, clientY } = event;
    handle.setPointerCapture(event.pointerId);
    const onMove = (e) => { move(from, e.clientX - clientX, e.clientY - clientY); place(); };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("lostpointercapture", () => handle.removeEventListener("pointermove", onMove), { once: true });
  }, { signal });
  drag(bar, (from, x, y) => { box.left = from.left + x; box.top = from.top + y; });
  drag(grip, (from, x, y) => { box.width = from.width + x; box.height = from.height + y; });
  addEventListener("resize", place, { signal });
  // In full screen, Chrome ignores clicks on anything outside the full-screen element, so move in with the player.
  document.addEventListener("fullscreenchange", mount, { signal, capture: true });

  document.addEventListener("visibilitychange", () => { if (waitingForKey && !document.hidden) start(); }, { signal });

  // Typing and clicking here must not reach the video player, where both can mean pause.
  for (const type of ["keydown", "keyup", "keypress", "click", "dblclick", "pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend"]) host.addEventListener(type, (e) => e.stopPropagation(), { signal });

  if (![...document.fonts].some((f) => f.family.includes("Lecture Montserrat"))) {
    const font = new FontFace("Lecture Montserrat", montserrat, { weight: "100 900" });
    document.fonts.add(font);
    font.load().catch(() => {}); // the system font is used instead
  }

  // ---- What the panel shows ----
  const show = (...content) => { current = null; waitingForKey = false; rings.refresh(); body.replaceChildren(...content); body.scrollTop = 0; };
  const message = (title, text, ...buttons) => show(h("div", { class: "message" }, h("h2", {}, title), h("p", {}, text), h("div", { class: "actions" }, buttons)));

  function showBusy(text) {
    show(h("div", { class: "message", role: "status" }, h("div", { class: "dots", "aria-hidden": "true" }, h("i"), h("i"), h("i")), h("h2", {}, text), h("p", {}, "You can keep watching. The notes save themselves when they are ready. Long lessons can take a few minutes on Groq's free plan.")));
  }

  function showNote(note, notice) {
    show();
    current = noteView(note, {
      onSeek: (seconds) => { const video = document.querySelector("video"); if (video) video.currentTime = seconds; },
      actions: [confirmButton("Redo", "Replace this summary?", "redo", () => start())],
    });
    current.say(notice ?? "Saved on this computer");
    body.replaceChildren(current.root);
  }

  function showError(error) {
    if (!chrome.runtime?.id) return message("The extension was updated", "Reload this page to keep using it.", h("button", { type: "button", onclick: () => location.reload() }, "Reload page"));
    if (error.code === "key" || error.code === "no-key") {
      message(error.code === "key" ? "There is a problem with your key" : "Your API key is needed", error.message, h("button", { type: "button", onclick: () => send({ type: "open", hash: "#settings" }) }, icon("settings"), "Open settings"), h("button", { class: "quiet", type: "button", onclick: () => start() }, "Try again"));
      waitingForKey = true;
      return;
    }
    message("That did not work", error.message, h("button", { type: "button", onclick: () => start() }, icon("redo"), "Try again"));
  }

  async function run(work) {
    const mine = ++turn;
    try {
      const { note, notice } = await work(() => mine === turn);
      if (mine === turn && note) showNote(note, notice);
    } catch (error) {
      if (mine === turn) showError(error);
    }
  }

  function start() {
    return run(async (stillHere) => {
      showBusy("Reading the captions…");
      const lesson = readDetails(document, location.href);
      const { transcript, lastSecond } = await readTranscript(document);
      if (!stillHere()) return {};
      if (!transcript) throw new Error("This page has no video captions to summarize. Open a video lesson, sign in if the site asks you to, then try again.");
      showBusy("Writing your notes…");
      return send({ type: "summarize", lesson, transcript, lastSecond });
    });
  }

  async function load(auto) {
    key = lessonKey(location.href);
    if (!key) { turn++; return message("Open a lesson", "Go to a video lesson and its notes will appear here."); }
    await run(async (stillHere) => {
      const { note, busy } = await send({ type: "get", key });
      if (!stillHere()) return {};
      if (busy) { showBusy("Writing your notes…"); return send({ type: "wait", key }); }
      if (note) return { note };
      if (auto) start();
      else message(readDetails(document, location.href).topic, "This lesson has no notes yet.", h("button", { type: "button", onclick: () => start() }, icon("notes"), "Summarize this lesson"));
      return {};
    });
  }

  // The site changes lessons without reloading the page. Moving on never spends money by itself.
  let moving = false;
  const watch = setInterval(async () => {
    if (!host.isConnected) mount(); // the player was replaced while the panel was inside it
    if (moving || lessonKey(location.href) === key) return;
    moving = true;
    const saved = await (current?.finish() ?? true);
    if (saved) await load(false);
    moving = false;
  }, 700);

  async function close() {
    if (current && !(await current.finish())) return; // stay open rather than lose an edit
    turn++;
    clearInterval(watch);
    cleanup.abort();
    host.remove();
  }

  load(true);
  return { isOpen: () => host.isConnected && !!chrome.runtime?.id, close };
}
