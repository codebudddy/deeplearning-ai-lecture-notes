import { lessonKey, parseTime } from "./lesson.js";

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

/** All notes as one readable text file, which `backupToNotes` can read again. */
export const notesToBackup = (notes) => notes.map((note) => {
  const details = [`Course: ${note.course}`, note.chapter && `Chapter: ${note.chapter}`, `Lesson: ${note.url}`, `Saved: ${note.createdAt}`];
  return `# ${note.topic}\n\n${details.filter(Boolean).map((d) => `- ${d}`).join("\n")}\n\n${note.summary.trim()}\n`;
}).join("\n");

/** Reads the notes in a backup, or in a file saved by a version before 0.5. `modified` is the file's own time. */
export function backupToNotes(text, modified) {
  return text.replace(/^\ufeff/, "").replace(/\r\n/g, "\n").split(/^(?=# .+\n\n- Course: )/m).flatMap((part) => {
    const [, topic, course, chapter = "", url, saved, summary] = part.match(/^# (.+)\n\n- Course: (.*)\n(?:- Chapter: (.*)\n)?- Lesson: (.*)\n- Saved: (.*)\n\n([\s\S]*)$/) ?? [];
    const key = lessonKey(url ?? "");
    if (!key || Number.isNaN(Date.parse(saved))) return [];
    // Older files hold only the date. The file's own time keeps notes from one day in order.
    const time = saved.length > 10 ? saved : new Date(modified).toISOString();
    const createdAt = time.slice(0, 10) === saved.slice(0, 10) ? time : `${saved}T00:00:00.000Z`;
    return [{ key, url, course, chapter, topic, summary: summary.trim(), createdAt, updatedAt: createdAt }];
  });
}
