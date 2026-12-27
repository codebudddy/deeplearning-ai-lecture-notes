import { lessonKey } from "./lib/lesson.js";
import { filePath, noteToFile, summaryToText } from "./lib/note.js";
import { addUsage, answersToday, usageNow } from "./lib/usage.js";
import { DEFAULT_MODEL, MODELS } from "./lib/groq.js";
import { sleep, UserError } from "./lib/shared.js";
import { summarize } from "./lib/summarize.js";

// Web pages, and the panel running inside them, can never read the saved API key.
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

// Version 0.1 stored a key for another service. Remove it, so it can never be sent to Groq.
chrome.runtime.onInstalled.addListener(async () => {
  const { settings } = await chrome.storage.local.get("settings");
  if (settings?.apiKey === undefined) return;
  delete settings.apiKey;
  await chrome.storage.local.set({ settings });
});

const PREFIX = "note:";
const running = new Map(); // lesson key -> promise, so one lesson is never paid for twice at once

chrome.action.onClicked.addListener(async (tab) => {
  if (!lessonKey(tab.url ?? "")) return openNotes();
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
});

const openNotes = (hash = "") => chrome.tabs.create({ url: chrome.runtime.getURL(`notes.html${hash}`) });

async function getSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  const merged = { groqKey: "", geminiKey: "", model: DEFAULT_MODEL, saveFiles: true, ...settings };
  if (!MODELS[merged.model]) merged.model = DEFAULT_MODEL;
  return merged;
}

async function getNote(key) {
  return (await chrome.storage.local.get(PREFIX + key))[PREFIX + key] ?? null;
}

async function listNotes() {
  const all = await chrome.storage.local.get(null);
  return Object.entries(all).filter(([k]) => k.startsWith(PREFIX)).map(([, note]) => note);
}

const putNote = (note) => chrome.storage.local.set({ [PREFIX + note.key]: note });

/** Writes the note into Downloads. Returns a problem to show, or null. */
async function writeFile(note) {
  if (!(await getSettings()).saveFiles) return null;
  if (!note.file) {
    const others = (await listNotes()).filter((n) => n.key !== note.key && n.file).map((n) => n.file);
    note.file = filePath(note, new Set(others));
    await putNote(note);
  }
  const bytes = new TextEncoder().encode(noteToFile(note));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const url = `data:text/markdown;base64,${btoa(binary)}`;
  let problem;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await sleep(0.4 * attempt); // another program may be holding the file for a moment
    try {
      const id = await chrome.downloads.download({ url, filename: note.file, conflictAction: "overwrite", saveAs: false });
      problem = await downloadProblem(id);
    } catch (error) {
      problem = error.message;
    }
    if (!problem) return null;
    if (/^USER_|^timeout$/.test(problem)) break; // cancelled, or waiting on a question: do not ask again
  }
  console.warn(`Could not write ${note.file}: ${problem}`);
  return "Saved in the extension, but the file in Downloads was not updated. If it is open in another program, close it and edit again.";
}

/** Chrome reports a download as started before the file exists, so wait for the outcome. */
async function downloadProblem(id) {
  for (let waited = 0; waited < 15000; waited += 100) {
    const [item] = await chrome.downloads.search({ id });
    if (!item || item.state === "complete") return null;
    if (item.state === "interrupted") return item.error ?? "interrupted";
    await sleep(0.1);
  }
  return "timeout";
}

// One update at a time, so two lessons being summarized together are both counted.
let counting = Promise.resolve();
function countUsage(model, seen) {
  counting = counting.then(async () => {
    const { usage = {} } = await chrome.storage.local.get("usage");
    await chrome.storage.local.set({ usage: { ...usage, [model]: addUsage(usage[model], seen, Date.now()) } });
  }).catch((error) => console.error("Could not record usage", error));
}

async function createNote({ lesson, transcript, lastSecond }) {
  const { groqKey, geminiKey, model } = await getSettings();
  if (!groqKey) throw new UserError("Add your Groq API key once, and summaries will work from then on.", "no-key");
  // Chrome stops idle background scripts after 30 seconds; a small call keeps this one awake.
  const awake = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  try {
    const summary = await summarize({ groqKey, geminiKey, model, lesson, transcript, onUsage: countUsage });
    const now = new Date().toISOString();
    const old = await getNote(lesson.key); // names the user edited are kept when a summary is redone
    const note = { ...lesson, createdAt: now, ...old, summary: summaryToText(summary, lastSecond), updatedAt: now };
    await putNote(note);
    const warning = [summary.notice, await writeFile(note)].filter(Boolean).join(" ");
    return { note, warning: warning || null };
  } finally {
    clearInterval(awake);
  }
}

const handlers = {
  get: async ({ key }) => ({ note: await getNote(key), busy: running.has(key) }),
  summarize: (message) => {
    const { key } = message.lesson;
    if (!running.has(key)) running.set(key, createNote(message).finally(() => running.delete(key)));
    return running.get(key);
  },
  wait: ({ key }) => running.get(key) ?? getNote(key).then((note) => ({ note })),
  update: async ({ key, changes, done }) => {
    const old = await getNote(key);
    if (!old) throw new UserError("This note was deleted.");
    const { course, chapter, topic, summary } = { ...old, ...changes };
    const note = { ...old, course, chapter, topic, summary, updatedAt: new Date().toISOString() };
    await putNote(note);
    return { note, warning: done ? await writeFile(note) : null };
  },
  usage: async () => {
    await counting;
    const { usage = {} } = await chrome.storage.local.get("usage");
    const { model, geminiKey } = await getSettings();
    return { usage: usageNow(usage[model], Date.now()), backup: geminiKey ? answersToday(usage.gemini, Date.now()) : null };
  },
  delete: async ({ key }) => { await chrome.storage.local.remove(PREFIX + key); return {}; },
  open: async ({ hash }) => { await openNotes(hash); return {}; },
};

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  const handler = handlers[message.type];
  if (!handler) return false;
  Promise.resolve().then(() => handler(message)).then(
    (result) => reply({ ok: true, ...result }),
    (error) => {
      if (!(error instanceof UserError)) console.error(error);
      reply({ ok: false, code: error.code, error: error instanceof UserError ? error.message : "Something went wrong. Please try again." });
    },
  );
  return true;
});
