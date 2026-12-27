import "./notes.css";
import { checkGeminiKey } from "./lib/gemini.js";
import { checkGroqKey, DEFAULT_MODEL, MODELS } from "./lib/groq.js";
import { cleanKey } from "./lib/shared.js";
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
  const gemini = h("input", { type: "password", autocomplete: "off", spellcheck: "false", placeholder: "Leave empty to use only Groq", value: settings.geminiKey ?? "" });
  const model = h("select", {}, Object.entries(MODELS).map(([id, name]) => h("option", { value: id }, name)));
  model.value = MODELS[settings.model] ? settings.model : DEFAULT_MODEL;
  const files = h("input", { type: "checkbox", checked: settings.saveFiles !== false });
  const status = h("p", { class: "status", role: "status" });
  main.replaceChildren(h("form", { class: "card narrow", onsubmit: async (event) => {
    event.preventDefault();
    const groqKey = key.value = cleanKey(key.value);
    const geminiKey = gemini.value = cleanKey(gemini.value);
    status.textContent = "Checking your keys…";
    const [groqWorks, geminiWorks] = await Promise.all([groqKey ? checkGroqKey(groqKey) : null, geminiKey ? checkGeminiKey(geminiKey) : null]);
    const refused = [groqWorks === false && "Groq did not accept the Groq key", geminiWorks === false && "Google did not accept the Gemini key"].filter(Boolean);
    if (refused.length) {
      status.textContent = `Not saved: ${refused.join(", and ")}. Copy it again, or create a new one.`;
      return;
    }
    await chrome.storage.local.set({ settings: { groqKey, geminiKey, model: model.value, saveFiles: files.checked } });
    if (!groqKey) status.textContent = "Saved, but summaries need a Groq API key.";
    else if (groqWorks === null || (geminiKey && geminiWorks === null)) status.textContent = "Saved, but not every key could be checked just now.";
    else status.textContent = `Saved. ${geminiKey ? "Both keys work" : "Your key works"}. Go back to your lesson and the summary will start.`;
  } },
    h("h2", {}, "Settings"),
    h("label", {}, "Groq API key", key),
    h("p", { class: "hint" }, "Create one in the ", h("a", { class: "link", href: "https://console.groq.com/keys", target: "_blank", rel: "noopener" }, "Groq Console"),
      ". It stays in this browser, unencrypted, and is only sent to Groq. Use a separate key for this extension, and never share this browser profile or your extension with the key in it."),
    h("label", {}, "Gemini API key (optional backup)", gemini),
    h("p", { class: "hint" }, "Used only for lectures too long for Groq, or when your Groq allowance runs out. Create a free one in ", h("a", { class: "link", href: "https://aistudio.google.com/apikey", target: "_blank", rel: "noopener" }, "Google AI Studio"),
      ". On Google's free tier, captions may be used to improve its products and may be read by reviewers."),
    h("label", {}, "Groq model", model),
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
