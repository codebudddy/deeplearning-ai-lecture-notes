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
