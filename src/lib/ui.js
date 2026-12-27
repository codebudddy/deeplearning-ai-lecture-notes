import { parseTime } from "./lesson.js";

/** Small DOM builder. Text is always set as text, so lesson content can never become HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === false || value == null) continue;
    if (name.startsWith("on")) el.addEventListener(name.slice(2), value);
    else if (name === "value") el.value = value;
    else el.setAttribute(name, value === true ? "" : value);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const ICONS = {
  close: "M6 6l12 12M18 6 6 18",
  edit: "M4.5 19.5 5.5 15 16 4.5l3.5 3.5L9 18.5zM13.5 7l3.5 3.5",
  copy: "M9 9h10.5v11.5H9zM5 15H4V3.5h10.5V5",
  check: "m5 12.5 4.5 4.5L19 7.5",
  redo: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3L20 9.5M20 4.5v5h-5",
  notes: "M6 3.5h12v17H6zM9 8h6M9 12h6M9 16h3.5",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0M7 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0",
  play: "M7.5 4.5v15l12-7.5z",
  back: "M19 12H5M11 6l-6 6 6 6",
  trash: "M4.5 7h15M9 7V4.5h6V7M6.5 7l1 13h9l1-13",
};

export function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

function inline(text, onSeek) {
  return text.split(/(\*\*.+?\*\*|\[\d+(?::\d{2}){1,2}\])/).filter(Boolean).map((part) => {
    if (/^\*\*.+\*\*$/.test(part)) return h("strong", {}, part.slice(2, -2));
    const time = part.match(/^\[(\d+(?::\d{2}){1,2})\]$/)?.[1];
    if (!time) return part;
    return onSeek
      ? h("button", { class: "time", type: "button", title: `Jump to ${time}`, onclick: () => onSeek(parseTime(time)) }, time)
      : h("span", { class: "time" }, time);
  });
}

/** Shows headings, bullet points, bold text and times. Anything else is a paragraph. */
export function renderSummary(text, onSeek) {
  const out = h("div", { class: "summary" });
  let list = null;
  for (const line of text.split("\n").map((l) => l.trim())) {
    const bullet = line.match(/^[-*]\s+(.*)$/);
    if (bullet) {
      if (!list) out.append(list = h("ul"));
      list.append(h("li", {}, inline(bullet[1], onSeek)));
      continue;
    }
    if (!line) continue;
    list = null;
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    out.append(h(heading ? "h3" : "p", {}, inline(heading ? heading[1] : line, onSeek)));
  }
  return out;
}

export async function send(message) {
  const reply = await chrome.runtime.sendMessage(message);
  if (!reply?.ok) throw Object.assign(new Error(reply?.error ?? "Something went wrong. Please try again."), { code: reply?.code });
  return reply;
}

/** A thin strip showing what is left of today's Groq allowance. Call `refresh()` after anything that uses it. */
export function usageMeter() {
  const words = h("span");
  const requests = h("span");
  const backup = h("span");
  const fill = h("i");
  const root = h("div", { class: "meter", hidden: true }, h("p", {}, words, requests, backup), h("div", { class: "track", "aria-hidden": "true" }, fill));
  const count = (n) => n.toLocaleString();

  async function refresh() {
    const { usage, backup: backupUses } = await send({ type: "usage" }).catch(() => ({}));
    root.hidden = !usage;
    if (!usage) return;
    const { used, limit, left, requestsLeft, requestsLimit } = usage;
    const shares = [limit && left / limit, requestsLimit && requestsLeft / requestsLimit].filter((n) => typeof n === "number");
    const share = Math.min(1, ...shares); // whichever runs out first
    words.textContent = limit === null ? `${count(used)} tokens used in 24 hours` : `About ${count(left)} of ${count(limit)} tokens left today`;
    requests.textContent = requestsLeft === null ? "" : `${count(requestsLeft)} requests left`;
    backup.textContent = backupUses == null ? "" : `Gemini backup on${backupUses ? `, used ${count(backupUses)}×` : ""}`;
    fill.style.width = `${share * 100}%`;
    root.classList.toggle("low", share < 0.15);
    root.title = "Counts what this extension used in the last 24 hours. Your allowance refills gradually, not at midnight. Other apps using the same Groq account are not counted.";
  }
  return { root, refresh };
}

/**
 * One note, for reading and editing. Typing is saved as you go; finishing also updates the file.
 * `actions` are extra buttons. Call `finish()` before showing something else.
 */
export function noteView(note, { onSeek, onChange = () => {}, actions = [] } = {}) {
  const root = h("div", { class: "note" });
  const status = h("p", { class: "status", role: "status" });
  let editing = false;
  let timer = null;
  let dirty = false;
  let queue = Promise.resolve();
  let fields = {};

  const say = (text) => { status.textContent = text; };

  function save(done) {
    clearTimeout(timer);
    timer = null;
    const changes = Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, k === "summary" ? el.value : el.value.trim()]));
    changes.topic ||= note.topic;
    changes.course ||= note.course;
    queue = queue.then(async () => {
      const reply = await send({ type: "update", key: note.key, changes, done });
      note = reply.note;
      say(reply.warning ?? "Saved");
      onChange(note);
    }).catch((error) => { dirty = true; say(`Not saved. ${error.message}`); throw error; });
    // Later saves must still run after one fails.
    const result = queue;
    queue = queue.catch(() => {});
    return result;
  }

  function typed() {
    dirty = true;
    say("Saving…");
    clearTimeout(timer);
    timer = setTimeout(() => save(false).catch(() => {}), 600);
  }

  async function finish() {
    if (!editing) return true;
    if (dirty) {
      dirty = false;
      try { await save(true); } catch { return false; }
    }
    editing = false;
    read();
    return true;
  }

  function read() {
    fields = {};
    const copy = h("button", { class: "quiet", type: "button", onclick: async () => {
      try {
        await navigator.clipboard.writeText(`${note.topic}\n\n${note.summary}`);
        say("Copied");
      } catch { say("Could not copy. Select the text instead."); }
    } }, icon("copy"), "Copy");
    root.replaceChildren(
      h("p", { class: "where" }, [note.course, note.chapter].filter(Boolean).join(" / ")),
      h("h2", {}, note.topic),
      renderSummary(note.summary, onSeek),
      h("div", { class: "actions" }, h("button", { type: "button", onclick: edit }, icon("edit"), "Edit"), copy, actions),
      status,
    );
  }

  function edit() {
    editing = true;
    say("");
    const input = (name, label, tag = "input") => {
      fields[name] = h(tag, { value: note[name], oninput: typed, rows: tag === "textarea" && "14" });
      return h("label", {}, label, fields[name]);
    };
    root.replaceChildren(
      input("course", "Course"),
      input("chapter", "Chapter (optional)"),
      input("topic", "Topic"),
      input("summary", "Summary", "textarea"),
      h("p", { class: "hint" }, "Start a line with - for a bullet or ## for a heading. Put ** around words to make them bold."),
      h("div", { class: "actions" }, h("button", { type: "button", onclick: finish }, icon("check"), "Done")),
      status,
    );
    fields.summary.focus({ preventScroll: true });
    fields.summary.setSelectionRange(0, 0);
  }

  read();
  return { root, finish, say };
}

/** A button that asks once more before doing something that cannot be undone. */
export function confirmButton(label, question, iconName, action, className = "quiet") {
  const caption = h("span", {}, label);
  let armed = null;
  return h("button", { class: className, type: "button", onclick: () => {
    if (armed) { clearTimeout(armed); armed = null; caption.textContent = label; action(); return; }
    caption.textContent = question;
    armed = setTimeout(() => { armed = null; caption.textContent = label; }, 4000);
  } }, icon(iconName), caption);
}
