import test from "node:test";
import assert from "node:assert/strict";
import { cleanKey, summarize } from "../src/lib/summarize.js";

const lesson = { course: "C", chapter: "", topic: "T" };
const answer = (content, finish_reason = "stop") => Response.json({ choices: [{ finish_reason, message: { content: JSON.stringify(content) } }] });
const failure = (status, message, headers) => Response.json({ error: { message } }, { status, headers });
const lines = (n) => Array.from({ length: n }, (_, i) => `[${i}:00] line ${i}`).join("\n");
const run = (transcript, respond) => {
  const calls = [];
  globalThis.fetch = async (_url, init) => { const body = JSON.parse(init.body); calls.push(body); return respond(body, calls.length); };
  return { calls, result: summarize({ apiKey: "k", model: "m", lesson, transcript }) };
};
test("finds the key in whatever was pasted", () => {
  for (const pasted of ["gsk_Ab12", ' "gsk_Ab12" ', "GROQ_API_KEY=gsk_Ab12", "export GROQ_API_KEY='gsk_Ab12'\nOTHER=x"]) assert.equal(cleanKey(pasted), "gsk_Ab12");
  assert.equal(cleanKey(" other "), "other");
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
