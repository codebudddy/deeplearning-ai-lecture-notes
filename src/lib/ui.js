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

const count = (n) => n.toLocaleString();

/** A small circle whose border shows how much of a daily allowance is left, with the provider's name inside. */
function ring(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 40 40");
  svg.setAttribute("aria-hidden", "true");
  const [, fill] = ["track", "left"].map((part) => {
    const circle = document.createElementNS(ns, "circle");
    for (const [key, value] of Object.entries({ class: part, cx: 20, cy: 20, r: 17.5, pathLength: 100 })) circle.setAttribute(key, value);
    svg.append(circle);
    return circle;
  });
  const root = h("span", { class: "ring", role: "img", hidden: true }, svg, h("b", {}, name));
  return { root, set(share, details) {
    const percent = Math.round(share * 100);
    fill.setAttribute("stroke-dasharray", `${share * 100} 100`);
    root.classList.toggle("low", share < 0.15);
    root.title = details.replace("%", `${percent}%`);
    root.setAttribute("aria-label", root.title);
    root.hidden = false;
  } };
}

/** What is left today, one ring for each provider that has a key. Call `refresh()` after anything that uses it. */
export function usageRings() {
  const groq = ring("Groq");
  const gemini = ring("Gem");
  async function refresh() {
    const now = await send({ type: "usage" }).catch(() => ({}));
    groq.root.hidden = !now.groq;
    gemini.root.hidden = !now.gemini;
    if (now.groq) {
      const { used, limit, left, requestsLeft, requestsLimit } = now.groq;
      const shares = [limit && left / limit, requestsLimit && requestsLeft / requestsLimit].filter((n) => typeof n === "number");
      const requests = requestsLeft === null ? "" : `\n${count(requestsLeft)} of ${count(requestsLimit)} requests left`;
      const tokens = limit === null ? `${count(used)} tokens used in 24 hours` : `About ${count(left)} of ${count(limit)} tokens left`;
      groq.set(Math.min(1, ...shares), `Groq: % left today\n${tokens}${requests}\nRefills gradually. Counts only what this extension used.`); // the ring follows whichever runs out first
    }
    if (now.gemini) {
      const { left, limit } = now.gemini;
      gemini.set(left / limit, `Gemini backup: about % left today\nAbout ${count(left)} of ${count(limit)} requests left\nResets at midnight Pacific time. Google limits requests, not daily tokens.`);
    }
  }
  return { root: h("span", { class: "rings" }, groq.root, gemini.root), refresh };
}

/**
 * One note, for reading and editing. Typing is saved as you go.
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

  function save() {
    clearTimeout(timer);
    timer = null;
    const changes = Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, k === "summary" ? el.value : el.value.trim()]));
    changes.topic ||= note.topic;
    changes.course ||= note.course;
    queue = queue.then(async () => {
      const reply = await send({ type: "update", key: note.key, changes });
      note = reply.note;
      say("Saved");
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
    timer = setTimeout(() => save().catch(() => {}), 600);
  }

  async function finish() {
    if (!editing) return true;
    if (dirty) {
      dirty = false;
      try { await save(); } catch { return false; }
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
