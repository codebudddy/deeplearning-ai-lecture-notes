import { parseTime } from "./lesson.js";

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

/** Turns the model's structured answer into the plain text the user reads and edits. */
export function summaryToText({ overview, key_points }, lastSecond = Infinity) {
  const points = key_points.map(({ time, title, explanation }) => {
    const valid = /^\d+(:\d{2}){1,2}$/.test(time) && parseTime(time) <= lastSecond;
    const heading = oneLine(title).replace(/[.:]$/, "");
    return `- ${valid ? `[${time}] ` : ""}**${heading}.** ${oneLine(explanation)}`;
  });
  return `${oneLine(overview)}\n\n## Key points\n${points.join("\n")}`;
}

export function noteToFile(note) {
  const details = [`Course: ${note.course}`];
  if (note.chapter) details.push(`Chapter: ${note.chapter}`);
  details.push(`Lesson: ${note.url}`, `Saved: ${note.createdAt.slice(0, 10)}`);
  return `# ${note.topic}\n\n${details.map((d) => `- ${d}`).join("\n")}\n\n${note.summary.trim()}\n`;
}

/** Makes text safe to use as a Windows, Mac or Linux file or folder name. */
export function safeName(text, fallback = "Untitled") {
  let name = oneLine(text)
    .replace(/\s*:\s*/g, " - ")
    .replace(/[<>"/\\|?*~%\u0000-\u001f\u200b-\u200f\u202a-\u202e]/g, "")
    .slice(0, 70)
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) name = `_${name}`;
  return name || fallback;
}

/** Folder path inside Downloads. Never returns a path another note already uses. */
export function filePath(note, taken = new Set()) {
  const folders = ["Lecture Notes", safeName(note.course, "Course")];
  if (note.chapter) folders.push(safeName(note.chapter));
  const base = [...folders, safeName(note.topic, "Lesson")].join("/");
  const used = new Set([...taken].map((p) => p.toLowerCase()));
  let path = `${base}.md`;
  for (let n = 2; used.has(path.toLowerCase()); n++) path = `${base} (${n}).md`;
  return path;
}
