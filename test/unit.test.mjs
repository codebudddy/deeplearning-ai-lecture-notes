import test from "node:test";
import assert from "node:assert/strict";
import { cuesToTranscript, formatTime, lessonKey, parseTime, pickTrack } from "../src/lib/lesson.js";
import { filePath, noteToFile, safeName, summaryToText } from "../src/lib/note.js";

test("recognises lesson pages only", () => {
  assert.equal(lessonKey("https://www.deeplearning.ai/courses/agentic-ai/lesson/pu5xbv/welcome!"), "agentic-ai/pu5xbv");
  assert.equal(lessonKey("https://learn.deeplearning.ai/courses/x/lesson/abc/y?t=1"), "x/abc");
  assert.equal(lessonKey("https://www.deeplearning.ai/courses/agentic-ai"), null);
  assert.equal(lessonKey("https://evildeeplearning.ai/courses/x/lesson/abc/y"), null);
  assert.equal(lessonKey(""), null);
});

test("times go both ways", () => {
  assert.equal(formatTime(65.9), "1:05");
  assert.equal(formatTime(3725), "1:02:05");
  assert.equal(parseTime("1:02:05"), 3725);
});

test("captions become timed lines without tags", () => {
  const cues = [[0, "<i>Hello</i>"], [5, "there\nyou"], [21, "Next"], [30, " "]].map(([startTime, text]) => ({ startTime, text }));
  assert.equal(cuesToTranscript(cues), "[0:00] Hello there you\n[0:21] Next");
  assert.equal(cuesToTranscript([]), "");
});

test("prefers English captions, never chapter tracks", () => {
  const ja = { kind: "captions", language: "ja-jp" };
  const en = { kind: "captions", language: "en-us" };
  const chapters = { kind: "chapters", language: "en" };
  assert.equal(pickTrack([chapters, ja, en]), en);
  assert.equal(pickTrack([chapters, ja]), ja);
  assert.equal(pickTrack([chapters]), null);
});

test("drops times that are malformed or past the end", () => {
  const point = (time) => ({ time, title: "Idea.", explanation: "Why\nit works" });
  const out = summaryToText({ overview: "About.", key_points: [point("0:10"), point("9:99:9"), point("50:00")] }, 60);
  assert.equal(out, "About.\n\n## Key points\n- [0:10] **Idea.** Why it works\n- **Idea.** Why it works\n- **Idea.** Why it works");
});

test("file names are safe and never collide", () => {
  assert.equal(safeName("What is agentic AI?"), "What is agentic AI");
  assert.equal(safeName("Module 1: Intro"), "Module 1 - Intro");
  assert.equal(safeName("../../etc"), "etc");
  assert.equal(safeName("CON"), "_CON");
  assert.equal(safeName("???"), "Untitled");
  const note = { course: "A/B", chapter: "", topic: "Intro" };
  assert.equal(filePath(note), "Lecture Notes/AB/Intro.md");
  assert.equal(filePath(note, new Set(["Lecture Notes/AB/intro.md"])), "Lecture Notes/AB/Intro (2).md");
});

test("file leaves the chapter out when there is none", () => {
  const note = { course: "C", chapter: "", topic: "T", url: "u", createdAt: "2026-12-27T00:00:00Z", summary: "S" };
  assert.equal(noteToFile(note), "# T\n\n- Course: C\n- Lesson: u\n- Saved: 2026-12-27\n\nS\n");
});
