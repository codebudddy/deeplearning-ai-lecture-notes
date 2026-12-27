import "./notes.css";
import { checkKey, cleanKey, DEFAULT_MODEL, MODELS } from "./lib/summarize.js";
import { confirmButton, h, icon, noteView, send, usageMeter } from "./lib/ui.js";

const main = document.getElementById("main");
let current = null;
let query = "";

const meter = usageMeter();
document.getElementById("usage").append(meter.root);
meter.refresh();
chrome.storage.onChanged.addListener((changes) => { if (changes.usage || changes.settings) meter.refresh(); });

async function loadNotes() {
  const all = await chrome.storage.local.get(null);
  return Object.entries(all).filter(([k]) => k.startsWith("note:")).map(([, note]) => note)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function groupBy(items, pick) {
  const groups = new Map();
  for (const item of items) groups.set(pick(item), [...(groups.get(pick(item)) ?? []), item]);
  return groups;
}

function listItems(notes, selected) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = notes.filter((n) => {
    const text = `${n.course} ${n.chapter} ${n.topic} ${n.summary}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  if (!found.length) return [h("p", { class: "hint" }, "No notes match your search.")];
  return [...groupBy(found, (n) => n.course)].flatMap(([course, inCourse]) => [
    h("h2", { class: "course" }, course),
    ...[...groupBy(inCourse, (n) => n.chapter)].flatMap(([chapter, inChapter]) => [
      chapter && h("p", { class: "chapter" }, chapter),
      h("ul", { class: "items" }, inChapter.map((n) => h("li", {},
        h("a", { href: `#note/${encodeURIComponent(n.key)}`, "aria-current": n.key === selected && "true" }, n.topic,
          h("small", {}, new Date(n.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })))))),
    ]),
  ]).filter(Boolean);
}

async function showNotes(selected) {
  const notes = await loadNotes();
  if (!notes.length) {
    main.replaceChildren(h("section", { class: "card empty narrow" },
      h("h2", {}, "No notes yet"),
      h("p", {}, "Open a video lesson on DeepLearning.AI and click the Lecture Notes button in Chrome's toolbar. The summary is saved here."),
      h("a", { class: "button", href: "https://www.deeplearning.ai/courses", target: "_blank", rel: "noopener" }, "Browse courses")));
    return;
  }
  const items = h("div", {}, listItems(notes, selected));
  const search = h("input", { class: "search", type: "search", placeholder: "Search your notes", "aria-label": "Search your notes", value: query, oninput: (e) => {
    query = e.target.value;
    items.replaceChildren(...listItems(notes, selected));
  } });

  const note = notes.find((n) => n.key === selected);
  const detail = h("section", { class: "detail card" });
  if (note) {
    current = noteView(note, {
      onChange: (changed) => {
        notes[notes.findIndex((n) => n.key === changed.key)] = changed;
        items.replaceChildren(...listItems(notes, selected));
      },
      actions: [
        /^https:/.test(note.url) && h("a", { class: "button", href: note.url, target: "_blank", rel: "noopener" }, icon("play"), "Open lesson"),
        confirmButton("Delete", "Delete this note?", "trash", async () => {
          await send({ type: "delete", key: note.key });
          location.hash = "#notes";
        }, "danger"),
      ],
    });
    if (note.file) current.say(`File: Downloads/${note.file}`);
    detail.append(h("a", { class: "button back", href: "#notes" }, icon("back"), "All notes"), current.root);
  } else {
    detail.append(h("p", { class: "hint" }, "Choose a note to read or edit it."));
  }
  main.replaceChildren(h("div", { class: note ? "split open" : "split" }, h("section", { class: "list" }, search, items), detail));
}

async function showSettings() {
  const { settings = {} } = await chrome.storage.local.get("settings");
  const key = h("input", { type: "password", autocomplete: "off", spellcheck: "false", placeholder: "gsk_…", value: settings.groqKey ?? "" });
  const model = h("select", {}, Object.entries(MODELS).map(([id, name]) => h("option", { value: id }, name)));
  model.value = MODELS[settings.model] ? settings.model : DEFAULT_MODEL;
  const files = h("input", { type: "checkbox", checked: settings.saveFiles !== false });
  const status = h("p", { class: "status", role: "status" });
  main.replaceChildren(h("form", { class: "card narrow", onsubmit: async (event) => {
    event.preventDefault();
    const groqKey = key.value = cleanKey(key.value);
    status.textContent = "Checking your key with Groq…";
    const works = groqKey ? await checkKey(groqKey) : null;
    if (works === false) {
      status.textContent = "Not saved: Groq did not accept this key. Copy it again, or create a new one in the Groq Console.";
      return;
    }
    await chrome.storage.local.set({ settings: { groqKey, model: model.value, saveFiles: files.checked } });
    if (!groqKey) status.textContent = "Saved, but summaries need a Groq API key.";
    else status.textContent = works ? "Saved. Your key works. Go back to your lesson and the summary will start." : "Saved, but Groq could not be reached to check the key.";
  } },
    h("h2", {}, "Settings"),
    h("label", {}, "Groq API key", key),
    h("p", { class: "hint" }, "Create one in the ", h("a", { class: "link", href: "https://console.groq.com/keys", target: "_blank", rel: "noopener" }, "Groq Console"),
      ". It stays in this browser, unencrypted, and is only sent to Groq. Use a separate key for this extension, and never share this browser profile or your extension with the key in it."),
    h("label", {}, "Model", model),
    h("label", { class: "check" }, files, "Also save each note as a file in Downloads/Lecture Notes"),
    h("button", {}, icon("check"), "Save settings"),
    status));
}

let shown = null;
async function route() {
  if (location.hash === shown) return;
  if (current && !(await current.finish())) { // keep an edit that could not be saved on screen
    history.replaceState(null, "", shown);
    return;
  }
  current = null;
  shown = location.hash;
  const settings = shown === "#settings";
  for (const link of document.querySelectorAll("nav a")) {
    if ((link.hash === "#settings") === settings) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (settings) await showSettings();
  else await showNotes(shown.startsWith("#note/") ? decodeURIComponent(shown.slice(6)) : null);
}

addEventListener("hashchange", route);
route();
