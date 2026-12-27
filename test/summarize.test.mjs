import test from "node:test";
import assert from "node:assert/strict";
import { cleanKey } from "../src/lib/shared.js";
import { summarize } from "../src/lib/summarize.js";

const lesson = { course: "C", chapter: "", topic: "T" };
const answer = (content, finish_reason = "stop") => Response.json({ choices: [{ finish_reason, message: { content: JSON.stringify(content) } }] });
const failure = (status, message, headers) => Response.json({ error: { message } }, { status, headers });
const lines = (n) => Array.from({ length: n }, (_, i) => `[${i}:00] line ${i}`).join("\n");
const run = (transcript, respond, geminiKey) => {
  const calls = [];
  globalThis.fetch = async (url, init) => { const body = JSON.parse(init.body); calls.push(url.includes("groq") ? body : { gemini: body }); return respond(body, calls.length, url.includes("groq")); };
  return { calls, result: summarize({ groqKey: "k", geminiKey, model: "m", lesson, transcript }) };
};
test("finds the key in whatever was pasted", () => {
  for (const pasted of ["gsk_Ab12", ' "gsk_Ab12" ', "GROQ_API_KEY=gsk_Ab12", "export GROQ_API_KEY='gsk_Ab12'\nOTHER=x"]) assert.equal(cleanKey(pasted), "gsk_Ab12");
  assert.equal(cleanKey(" AQ.Ab-1_x= "), "AQ.Ab-1_x=");
});

const point = (time) => ({ time, title: "t", explanation: "e" });

test("a lecture over the limit is split, kept in order and given one overview", async () => {
  const { calls, result } = run(lines(16), (body) => {
    const content = body.messages[1].content;
    if (!content.includes("<transcript>")) return answer({ overview: "Whole." });
    const times = [...content.matchAll(/\[(\d+:00)\]/g)].map((m) => m[1]);
    return times.length > 4 ? failure(413, "Request too large") : answer({ overview: "Part.", key_points: times.map(point) });
  });
  const notes = await result;
  assert.equal(notes.overview, "Whole.");
  assert.deepEqual(notes.key_points.map((p) => p.time), Array.from({ length: 16 }, (_, i) => `${i}:00`));
  assert.equal(calls.length, 3 + 4 + 1);
});

test("waits out a short limit, then carries on", async () => {
  const { calls, result } = run(lines(2), (_b, n) => (n === 1 ? failure(429, "Rate limit", { "retry-after": "0.1" }) : answer({ overview: "O", key_points: [] })));
  assert.equal((await result).overview, "O");
  assert.equal(calls.length, 2);
});

test("explains daily limits, bad keys and answers that never fit", async () => {
  await assert.rejects(run(lines(2), () => failure(429, "Rate limit", { "retry-after": "7200" })).result, /about 2 hours/);
  await assert.rejects(run(lines(2), () => failure(401, "Invalid API Key")).result, (e) => e.code === "key");
  await assert.rejects(run(lines(8), () => answer({}, "length")).result, /small pieces/);
  await assert.rejects(run(lines(2), () => Response.json({ choices: [{ finish_reason: "stop", message: { content: "oops" } }] })).result, /could not read/);
});

const fromGemini = (content, finishReason = "STOP") => Response.json({ candidates: [{ finishReason, content: { parts: [{ text: "hidden", thought: true }, { text: JSON.stringify(content) }] } }], usageMetadata: { totalTokenCount: 9 } });
const googleError = (status, details) => Response.json({ error: { message: "x", details } }, { status });
const daily = [{ violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }, { retryDelay: "5s" }];
const whole = { overview: "G.", key_points: [point("0:00")] };

test("Gemini is never asked while Groq copes", async () => {
  const { calls, result } = run(lines(4), () => answer(whole), "g");
  assert.equal((await result).notice, undefined);
  assert.equal(calls.length, 1);
});

test("Gemini takes the whole of a lecture that is too long for Groq", async () => {
  const { calls, result } = run(lines(16), (_b, _n, groq) => (groq ? failure(413, "Request too large") : fromGemini(whole)), "g");
  const notes = await result;
  assert.equal(notes.overview, "G.");
  assert.match(notes.notice, /Gemini.*too long/);
  assert.equal(calls.length, 2);
  assert.match(calls[1].gemini.contents[0].parts[0].text, /\[15:00\] line 15/);
});

test("Gemini steps in when Groq's day is used up, but not for a short wait or a bad key", async () => {
  const outOf = run(lines(4), (_b, _n, groq) => (groq ? failure(429, "Rate limit", { "retry-after": "7200" }) : fromGemini(whole)), "g");
  assert.match((await outOf.result).notice, /allowance is used up/);
  const short = run(lines(4), (_b, n) => (n === 1 ? failure(429, "Rate limit", { "retry-after": "0.1" }) : answer(whole)), "g");
  await short.result;
  assert.ok(short.calls.every((c) => !c.gemini));
  const badKey = run(lines(4), () => failure(401, "Invalid"), "g");
  await assert.rejects(badKey.result, /Groq did not accept/);
  assert.equal(badKey.calls.length, 1);
});

test("a failing backup falls back to Groq in parts, or explains both problems", async () => {
  const respond = (geminiReply) => (body, _n, groq) => {
    if (!groq) return geminiReply();
    const content = body.messages[1].content;
    if (!content.includes("<transcript>")) return answer({ overview: "Whole." });
    return content.split("\n").length > 12 ? failure(413, "Request too large") : answer(whole);
  };
  const bad = [{ reason: "API_KEY_INVALID" }];
  const inParts = await run(lines(16), respond(() => googleError(400, bad)), "g").result;
  assert.equal(inParts.overview, "Whole.");
  assert.match(inParts.notice, /in parts.*Gemini key/);
  assert.equal((await run(lines(16), respond(() => fromGemini(whole, "RECITATION")), "g").result).overview, "Whole.");
  const both = run(lines(4), (_b, _n, groq) => (groq ? failure(429, "x", { "retry-after": "7200" }) : googleError(429, daily)), "g");
  await assert.rejects(both.result, /about 2 hours.*midnight Pacific/);
  assert.equal(both.calls.length, 2);
});
