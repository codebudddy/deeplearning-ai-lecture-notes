import "./notes.css";
import { checkGeminiKey } from "./lib/gemini.js";
import { checkGroqKey, DEFAULT_MODEL, MODELS } from "./lib/groq.js";
import { backupToNotes, notesToBackup } from "./lib/note.js";
import { cleanKey } from "./lib/shared.js";
import { confirmButton, h, icon, noteView, send, usageRings } from "./lib/ui.js";

const main = document.getElementById("main");
let current = null;
let query = "";

const rings = usageRings();
document.getElementById("usage").append(rings.root);
rings.refresh();
chrome.storage.onChanged.addListener((changes) => { if (changes.usage || changes.settings) rings.refresh(); });

async function loadNotes() {
  const all = await chrome.storage.local.get(null);
  return Object.entries(all).filter(([k]) => k.startsWith("note:")).map(([, note]) => note)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Asks for backup files and adds their notes. A note that is already here is never replaced. */
function restoreButton(say, className) {
  const picker = h("input", { type: "file", accept: ".md", multiple: true, hidden: true, onchange: async () => {
    try {
      const files = [...picker.files];
      const found = (await Promise.all(files.map(async (f) => backupToNotes(await f.text(), f.lastModified)))).flat();
      const have = new Set((await loadNotes()).map((n) => n.key));
      const added = Object.fromEntries(found.filter((n) => !have.has(n.key)).map((n) => [`note:${n.key}`, n]));
      await chrome.storage.local.set(added);
      const count = Object.keys(added).length;
      if (!found.length) say("No lecture notes were found in the files you chose.");
      else say(`${count} ${count === 1 ? "note" : "notes"} restored.${found.length > count ? " Notes you already had were left as they are." : ""}`);
    } catch (error) {
      console.error(error);
      say("The notes could not be restored. Please try again.");
    }
    picker.value = "";
  } });
  return [picker, h("button", { class: className, type: "button", onclick: () => picker.click() }, icon("redo"), "Restore notes")];
}

async function backUp(say) {
  const notes = await loadNotes();
  if (!notes.length) return say("There are no notes to back up yet.");
  const url = URL.createObjectURL(new Blob([notesToBackup(notes)], { type: "text/markdown" }));
  h("a", { href: url, download: `lecture-notes-backup-${new Date().toISOString().slice(0, 10)}.md` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  say(`${notes.length} ${notes.length === 1 ? "note" : "notes"} saved to your Downloads folder.`);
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
    const status = h("p", { class: "status", role: "status" });
    const restore = restoreButton((text) => { status.textContent = text; if (/^[1-9]/.test(text)) showNotes(); }, "quiet");
    main.replaceChildren(h("section", { class: "card empty narrow" },
      h("h2", {}, "No notes yet"),
      h("p", {}, "Open a video lesson on DeepLearning.AI and click the Lecture Notes button in Chrome's toolbar. The summary is saved here."),
      h("div", { class: "actions" }, h("a", { class: "button", href: "https://www.deeplearning.ai/courses", target: "_blank", rel: "noopener" }, "Browse courses"), restore), status));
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
  const status = h("p", { class: "status", role: "status" });
  const backupStatus = h("p", { class: "status", role: "status" });
  const say = (text) => { backupStatus.textContent = text; };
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
    await chrome.storage.local.set({ settings: { groqKey, geminiKey, model: model.value } });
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
    h("button", {}, icon("check"), "Save settings"),
    status),
  h("section", { class: "card narrow" },
    h("h2", {}, "Your notes"),
    h("p", { class: "hint" }, "Removing the extension deletes its notes. Back them up first, then restore them from that file. To update the extension, use the reload arrow instead, which keeps everything."),
    h("div", { class: "actions" }, h("button", { type: "button", onclick: () => backUp(say) }, icon("copy"), "Back up notes"), restoreButton(say, "quiet")),
    backupStatus));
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
