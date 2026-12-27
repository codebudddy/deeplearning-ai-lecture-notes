// Reading a DeepLearning.AI lesson. If the site changes its layout, this is the file to fix.

const LESSON_PATH = /^\/(courses|specializations)\/([^/]+)\/lesson\/([^/]+)/;

export function lessonKey(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.hostname !== "deeplearning.ai" && !parsed.hostname.endsWith(".deeplearning.ai")) return null;
  const match = parsed.pathname.match(LESSON_PATH);
  return match ? `${match[2]}/${match[3]}` : null;
}

const clean = (text) => (text ?? "").replace(/\s+/g, " ").trim();
const decode = (path) => { try { return decodeURIComponent(path); } catch { return path; } };

export function readDetails(doc, url) {
  const key = lessonKey(url);
  const crumbs = doc.querySelector('nav[aria-label="breadcrumb"]');
  const course = clean(crumbs?.querySelector("a")?.textContent)
    || clean(doc.title).replace(/\s*-\s*DeepLearning\.AI$/i, "");

  // The lesson list appears twice (syllabus and sidebar). Only the sidebar has a heading just above it.
  const links = [...doc.querySelectorAll('a[href*="/lesson/"]')]
    .filter((a) => a.closest("li") && lessonKey(new URL(a.getAttribute("href"), url).href) === key);
  const link = links.find((a) => a.closest("aside")) ?? links[0];
  const topic = clean(link?.querySelector(".lesson-content > :first-child")?.textContent)
    || clean(decode(new URL(url).pathname.split("/").at(-1)).replaceAll("-", " "));

  // Short courses have no modules: there the heading is just the course name again.
  const heading = clean(link?.closest("aside")?.querySelector("ul")?.previousElementSibling?.textContent);
  const crumbModule = clean(crumbs?.querySelector("button")?.textContent);
  const chapter = heading && heading !== course ? heading : crumbModule;

  return { key, url: url.split(/[?#]/)[0], course, chapter, topic };
}

export function pickTrack(tracks) {
  const captions = [...tracks].filter((t) => t.kind === "captions" || t.kind === "subtitles");
  return captions.find((t) => /^en/i.test(t.language)) ?? captions[0] ?? null;
}

export async function readTranscript(doc, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  const pause = () => new Promise((done) => setTimeout(done, 200));
  let track = null;
  let before;
  try {
    while (Date.now() < deadline) {
      track ??= pickTrack(doc.querySelector("video")?.textTracks ?? []);
      if (track && before === undefined) {
        before = track.mode;
        if (before === "disabled") track.mode = "hidden"; // makes the browser load the captions
      }
      if (track?.cues?.length) return { transcript: cuesToTranscript([...track.cues]), lastSecond: Math.ceil(track.cues[track.cues.length - 1].endTime) };
      await pause();
    }
    return { transcript: "" };
  } finally {
    if (track && before === "disabled") track.mode = before;
  }
}

export function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n) => String(n).padStart(2, "0");
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  return hours ? `${hours}:${pad(minutes)}:${pad(s % 60)}` : `${minutes}:${pad(s % 60)}`;
}

export const parseTime = (text) => text.split(":").reduce((total, part) => total * 60 + Number(part), 0);

/** Joins captions into lines of about 20 seconds, each starting with its time. */
export function cuesToTranscript(cues, span = 20) {
  const lines = [];
  let start = null;
  let words = [];
  const flush = () => {
    if (words.length) lines.push(`[${formatTime(start)}] ${words.join(" ")}`);
    words = [];
  };
  for (const cue of cues) {
    const text = clean(cue.text.replace(/<[^>]+>/g, ""));
    if (!text) continue;
    if (!words.length || cue.startTime - start >= span) { flush(); start = cue.startTime; }
    words.push(text);
  }
  flush();
  return lines.join("\n");
}
