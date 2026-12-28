// Runs the built extension in real Chrome on live lessons, with Groq's answer simulated (no cost).
// Uses a throwaway profile and download folder. Screenshots go to the folder given as the first argument.
// Name checks after it to run only those.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";

const shots = process.argv[2] ?? mkdtempSync(path.join(tmpdir(), "notes-shots-"));
mkdirSync(shots, { recursive: true });
const SITE = "https://www.deeplearning.ai/courses";

async function until(check, what, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { const v = await check(); if (v) return v; } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out: ${what}${last ? ` (${last.message})` : ""}`);
}

const only = process.argv.slice(3);

// Two browsers at a time: more of them slow each other down until checks time out.
let free = 2;
const waiting = [];
const turn = () => (free > 0 ? void free-- : new Promise((go) => waiting.push(go)));
const done = () => { const next = waiting.shift(); if (next) next(); else free++; };

async function session(name, run) {
  if (only.length && !only.includes(name)) return;
  await turn();
  const dir = mkdtempSync(path.join(tmpdir(), "notes-e2e-"));
  const downloads = path.join(dir, "downloads");
  mkdirSync(path.join(dir, "profile", "Default"), { recursive: true });
  mkdirSync(downloads);
  writeFileSync(path.join(dir, "profile", "Default", "Preferences"), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false } }));
  const browser = await puppeteer.launch({
    channel: "chrome", headless: true, pipe: true, enableExtensions: [path.resolve("dist")],
    userDataDir: path.join(dir, "profile"), defaultViewport: { width: 1360, height: 850 },
  });
  let worker;
  try {
    const target = await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().endsWith("background.js"));
    worker = await target.worker();
    const extension = [...(await browser.extensions()).values()][0];
    const page = await browser.newPage();
    const id = new URL(target.url()).host;
    const inPanel = (fn, ...args) => page.evaluate(`(${fn})(document.getElementById("lecture-notes-panel").shadowRoot, ...${JSON.stringify(args)})`);
    const click = (label) => inPanel((root, l) => { const b = [...root.querySelectorAll("button")].find((x) => (x.textContent.trim() || x.title) === l); if (!b) throw new Error(`no button ${l}`); b.click(); }, label);
    const text = () => inPanel((root) => root.querySelector(".body").innerText);
    const open = async (url) => {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("video");
      // Signed-out visitors get a sign-in box a moment after loading. It blocks the page, so close it as a visitor would.
      await page.waitForSelector("dialog[open]", { timeout: 10000 }).catch(() => {});
      await until(() => page.evaluate(() => { const d = document.querySelector("dialog[open]"); d?.querySelector("button")?.click(); return !d; }), "sign-in box closes");
    };
    const saved = () => worker.evaluate(async () => Object.entries(await chrome.storage.local.get(null)).filter(([k]) => k.startsWith("note:")).map(([, note]) => note));
    await run({ saved, browser, worker, page, id, open, click, text, inPanel, press: () => extension.triggerAction(page) });
    assert.deepEqual(readdirSync(downloads), [], "nothing is downloaded");
    console.log(`PASS ${name}`);
  } catch (error) {
    process.exitCode = 1;
    console.log(`FAIL ${name}\n${error.stack}`);
    for (const [i, p] of (await browser.pages()).entries()) await p.screenshot({ path: path.join(shots, `fail-${name}-${i}.png`) }).catch(() => {});
  } finally {
    await browser.close();
    done();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

const saveKey = (worker, settings = {}) => worker.evaluate((s) => chrome.storage.local.set({ settings: { groqKey: "test-key", ...s } }), settings);

/** Replaces the network call with a ready-made answer and records what was sent. */
const simulateGroq = (worker) => worker.evaluate(() => {
  globalThis.sent = [];
  globalThis.fetch = async (url, init) => {
    globalThis.sent.push({ url: String(url), auth: init.headers.authorization, body: JSON.parse(init.body) });
    const gemini = String(url).includes("googleapis");
    if (globalThis.tooLong && !gemini) return Response.json({ error: { message: "Request too large" } }, { status: 413, headers: { "x-ratelimit-limit-tokens": "8000" } });
    const answer = JSON.stringify({ overview: "Simulated overview of the lesson.", key_points: [
      { time: "0:02", title: "Agentic is a spectrum", explanation: "Systems can be agentic to different degrees. <img src=x onerror=alert(1)>" },
      { time: "0:49", title: "Real uses", explanation: "Examples include customer support, research and legal documents." },
      { time: "59:00", title: "Past the end", explanation: "This time does not exist, so it must not be shown." }] });
    do await new Promise((r) => setTimeout(r, 600)); while (globalThis.hold);
    if (gemini) return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: answer }] } }], usageMetadata: { totalTokenCount: 4000 } });
    return Response.json({ usage: { total_tokens: 3500 }, choices: [{ finish_reason: "stop", message: { role: "assistant", content: answer } }] }, { headers: { "x-ratelimit-limit-tokens": "8000", "x-ratelimit-limit-requests": "100", "x-ratelimit-remaining-requests": "96" } });
  };
});

await Promise.all([
  session("module-course", async ({ saved, browser, worker, page, id, open, click, text, inPanel, press }) => {
    await open(`${SITE}/agentic-ai/lesson/pu5xbv/welcome!`);
    await press();
    await until(async () => (await text()).includes("Add your Groq API key"), "asks for a key");
    const rings = () => inPanel((r) => [...r.querySelectorAll(".ring")].filter((x) => !x.hidden).map((x) => `${x.innerText} ${x.querySelector(".left").getAttribute("stroke-dasharray")} | ${x.title}`).join(";"));
    assert.equal(await rings(), "");
    await saveKey(worker);
    await simulateGroq(worker);
    // The ring is there as soon as there is a key, before Groq has ever answered.
    await worker.evaluate(() => { globalThis.hold = true; });
    await click("Try again");
    await until(async () => (await rings()).startsWith("Groq 100 100 | Groq: 100% left today\nAbout 200,000 of 200,000 tokens left"), "allowance is shown before the first summary");
    await worker.evaluate(() => { globalThis.hold = false; });
    await until(async () => (await text()).includes("Simulated overview"), "summary appears");
    await until(async () => /^Groq 96 100 \| Groq: 96% left today\nAbout 196,500 of 200,000 tokens left\n96 of 100 requests left/.test(await rings()), "allowance is shown");
    await page.screenshot({ path: path.join(shots, "1-panel.png") });

    const sent = await worker.evaluate(() => globalThis.sent);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, "https://api.groq.com/openai/v1/chat/completions");
    assert.equal(sent[0].auth, "Bearer test-key");
    assert.equal(sent[0].body.model, "openai/gpt-oss-120b");
    const prompt = sent[0].body.messages[1].content;
    assert.match(prompt, /Course: Agentic AI\nChapter: Module 1: Introduction to Agentic Workflows\nTopic: Welcome!/);
    assert.match(prompt, /\[0:02\] Welcome to this course on agentic AI/);
    assert.equal(await inPanel((r) => r.querySelectorAll("img").length), 0);
    assert.ok(!(await text()).includes("59:00"));
    assert.ok(await inPanel((r) => getComputedStyle(r.querySelector(".panel")).fontFamily.includes("Montserrat") && document.fonts.check('600 15px "Lecture Montserrat"')));

    await click("0:49");
    assert.equal(await page.evaluate(() => Math.round(document.querySelector("video").currentTime)), 49);

    const [note] = await saved();
    assert.deepEqual([note.course, note.chapter, note.topic], ["Agentic AI", "Module 1: Introduction to Agentic Workflows", "Welcome!"]);

    // Editing: spaces typed here must not reach the page's player.
    await click("Edit");
    await page.evaluate(() => { window.leaked = 0; document.addEventListener("keydown", () => window.leaked++); });
    await inPanel((r) => { const t = r.querySelector("textarea"); t.focus(); t.setSelectionRange(0, 0); });
    await page.keyboard.type("My own words. ");
    assert.equal(await page.evaluate(() => window.leaked), 0);
    await page.screenshot({ path: path.join(shots, "2-edit.png") });
    await click("Done");
    await until(async () => (await saved())[0].summary.includes("My own words. Simulated"), "edit is saved");

    // Dragging by the title bar.
    const before = await page.evaluate(() => document.getElementById("lecture-notes-panel").getBoundingClientRect().toJSON());
    await page.mouse.move(before.x + 60, before.y + 20); await page.mouse.down(); await page.mouse.move(before.x - 140, before.y + 60, { steps: 4 }); await page.mouse.up();
    assert.equal(Math.round(await page.evaluate(() => document.getElementById("lecture-notes-panel").getBoundingClientRect().x)), Math.round(before.x - 200));

    // Full screen: the panel stays on top of the video.
    await (await page.$('button[aria-label="Enter fullscreen"]')).click();
    await until(() => page.evaluate(() => !!document.fullscreenElement), "full screen");
    const onTop = () => page.evaluate(() => { const b = document.getElementById("lecture-notes-panel").getBoundingClientRect(); const e = document.elementFromPoint(b.x + 60, b.y + 20); return e?.id || `${e?.tagName}.${e?.className} modal=${!!document.querySelector("dialog:modal")}`; });
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(await onTop(), "lecture-notes-panel");
    await page.screenshot({ path: path.join(shots, "6-fullscreen.png") });
    const spot = await page.evaluate(() => { const b = document.getElementById("lecture-notes-panel").getBoundingClientRect(); return [b.x + 60, b.y + 90]; });
    await page.mouse.click(...spot);
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(await page.evaluate(() => document.querySelector("video").paused), "clicking the panel leaves the video alone");
    await page.evaluate(() => document.exitFullscreen());
    await until(() => page.evaluate(() => !document.fullscreenElement), "leaves full screen");

    // Next lesson without a page load: offers a summary but does not start one.
    await click("Edit");
    await inPanel((r) => { const t = r.querySelector("textarea"); t.value += "\nlast edit"; t.dispatchEvent(new Event("input")); });
    await page.evaluate(() => document.querySelector('aside a[href*="nae3i1"]').click());
    await until(async () => (await text()).includes("no notes yet"), "follows to the next lesson", 20000);
    assert.match(await text(), /What is agentic AI\?/);
    assert.equal(await worker.evaluate(() => globalThis.sent.length), 1);
    await until(async () => (await saved())[0].summary.includes("last edit"), "edit kept when moving on");
    // This lesson is locked for signed-out visitors: no video, so a clear message and no request.
    await click("Summarize this lesson");
    await until(async () => (await text()).includes("no video captions"), "explains a page without captions", 20000);
    assert.equal(await worker.evaluate(() => globalThis.sent.length), 1);
    // Going back shows the note that was saved there.
    await page.evaluate(() => document.querySelector('aside a[href*="pu5xbv"]').click());
    await until(async () => (await text()).includes("last edit"), "saved note returns with its lesson", 20000);
    await page.waitForSelector("video");

    // Close with the toolbar button.
    await press();
    await until(() => page.evaluate(() => !document.getElementById("lecture-notes-panel")), "panel closes");
    // Opening it again shows the saved note and costs nothing.
    await press();
    await until(async () => (await text()).includes("Simulated overview"), "saved note shown again");
    assert.equal(await worker.evaluate(() => globalThis.sent.length), 1);

    // Saved notes page, with a second note from a course without chapters.
    await worker.evaluate(() => chrome.storage.local.set({ "note:other/one": { key: "other/one", url: "https://www.deeplearning.ai/courses/other/lesson/one/x", course: "ChatGPT Prompt Engineering for Developers", chapter: "", topic: "Guidelines", summary: "Clear prompts.", createdAt: "2026-12-28T00:00:00Z", updatedAt: "2026-12-28T00:00:00Z" } }));
    const notes = await browser.newPage();
    const problems = [];
    notes.on("pageerror", (e) => problems.push(e.message));
    await notes.goto(`chrome-extension://${id}/notes.html`);
    await notes.waitForSelector(".items a");
    assert.equal((await notes.$$(".items a")).length, 2);
    assert.deepEqual(await notes.evaluate(async () => { await document.fonts.ready; const c = getComputedStyle(document.body); return [c.fontSize, c.fontFamily.includes("Montserrat"), [...document.fonts].some((f) => f.family.includes("Montserrat") && f.status === "loaded")]; }), ["16px", true, true]);
    await notes.click(".items a");
    await notes.waitForSelector(".detail .note");
    await until(() => notes.evaluate(() => document.querySelector(".ring").title.includes("196,500")), "allowance on the notes page");
    await new Promise((r) => setTimeout(r, 700));
    await notes.screenshot({ path: path.join(shots, "3-notes.png") });
    const press2 = (label) => notes.evaluate((l) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === l).click(), label);
    await press2("Edit");
    await notes.evaluate(() => { const i = document.querySelectorAll(".note input")[2]; i.value = "Renamed topic"; i.dispatchEvent(new Event("input")); });
    await press2("Done");
    await until(() => notes.evaluate(() => document.querySelector(".items").innerText.includes("Renamed topic")), "rename shows in the list");
    await notes.setViewport({ width: 375, height: 800 });
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(await notes.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scrolling");
    await notes.screenshot({ path: path.join(shots, "4-notes-narrow.png") });
    await press2("Delete"); await press2("Delete this note?");
    await until(async () => (await notes.$$(".items a")).length === 1, "note deleted");
    await notes.setViewport({ width: 1360, height: 850 });
    await notes.evaluate(() => { location.hash = "#settings"; });
    await notes.waitForSelector("select");
    await new Promise((r) => setTimeout(r, 500));
    await notes.screenshot({ path: path.join(shots, "5-settings.png") });
    assert.deepEqual(problems, []);
  }),

  session("short-course", async ({ saved, worker, open, text, press }) => {
    await saveKey(worker, { model: "openai/gpt-oss-20b" });
    await simulateGroq(worker);
    await open(`${SITE}/chatgpt-prompt-eng/lesson/dfbds/introduction`);
    await press();
    await until(async () => (await text()).includes("Simulated overview"), "summary appears");
    const [{ body }] = await worker.evaluate(() => globalThis.sent);
    assert.match(body.messages[1].content, /^Course: ChatGPT Prompt Engineering for Developers\nTopic: Introduction\n/);
    assert.equal(body.model, "openai/gpt-oss-20b");
    assert.equal((await saved())[0].chapter, "");
  }),

  // Goes through the Settings page as a person would. Groq's key check is real for the bad key, simulated for the good one.
  session("settings", async ({ browser, worker, page, open, click, text, press }) => {
    await simulateGroq(worker);
    await open(`${SITE}/agentic-ai/lesson/pu5xbv/welcome!`);
    await press();
    await until(async () => (await text()).includes("Add your Groq API key"), "asks for a key");
    const opened = browser.waitForTarget((t) => t.url().includes("notes.html"));
    await click("Open settings");
    const settings = await (await opened).page();
    await settings.waitForSelector("input[type=password]");
    const enter = async (value, box = 0) => {
      const input = (await settings.$$("input[type=password]"))[box];
      await input.evaluate((i) => { i.value = ""; });
      await input.type(value);
      await settings.click("form button");
    };
    const status = () => settings.$eval("form .status", (e) => e.textContent);
    await enter("gsk_fake");
    await until(async () => (await status()).startsWith("Not saved"), "bad key is refused");
    assert.equal(await worker.evaluate(async () => (await chrome.storage.local.get("settings")).settings?.groqKey), undefined);
    // Google's real answer to a bad Gemini key. The Groq box is emptied so only Gemini is being judged.
    await (await settings.$("input[type=password]")).evaluate((i) => { i.value = ""; });
    await enter("AIzaFake", 1);
    await until(async () => (await status()) === "Not saved: Google did not accept the Gemini key. Copy it again, or create a new one.", "bad Gemini key is refused");
    await settings.screenshot({ path: path.join(shots, "7-keys.png") });
    await (await settings.$$("input[type=password]"))[1].evaluate((i) => { i.value = ""; });
    await settings.evaluate(() => { globalThis.fetch = async () => Response.json({ data: [] }); });
    await enter('GROQ_API_KEY="gsk_good123"');
    await until(async () => (await status()).includes("Your key works"), "good key is saved");
    await page.bringToFront();
    // Headless Chrome never hides background tabs, so send the event a real tab switch would.
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await until(async () => (await text()).includes("Simulated overview"), "summary starts by itself");
    assert.equal(await worker.evaluate(() => globalThis.sent[0].auth), "Bearer gsk_good123");
  }),

  session("gemini-backup", async ({ worker, open, text, press, inPanel, page }) => {
    await saveKey(worker, { geminiKey: "test-gemini" });
    await simulateGroq(worker);
    await worker.evaluate(() => { globalThis.tooLong = true; });
    await open(`${SITE}/agentic-ai/lesson/pu5xbv/welcome!`);
    await press();
    await until(async () => (await text()).includes("Written by Gemini, because this lecture is too long"), "says Gemini wrote it");
    assert.deepEqual(await worker.evaluate(() => globalThis.sent.map((r) => new URL(r.url).host)), ["api.groq.com", "generativelanguage.googleapis.com"]);
    await until(() => inPanel((r) => r.querySelectorAll(".ring")[1].title.includes("499 of 500 requests")), "Gemini ring counts the backup");
    await inPanel((r) => { const b = r.querySelector(".body"); b.scrollTop = b.scrollHeight; });
    await page.screenshot({ path: path.join(shots, "8-gemini.png") });
  }),

  session("real-api-rejects-fake-key", async ({ worker, open, text, press }) => {
    await saveKey(worker);
    await open(`${SITE}/agentic-ai/lesson/pu5xbv/welcome!`);
    await press();
    await until(async () => (await text()).includes("did not accept your API key"), "clear message for a bad key", 25000);
  }),
]);
