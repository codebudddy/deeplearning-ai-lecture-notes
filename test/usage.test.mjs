import test from "node:test";
import assert from "node:assert/strict";
import { addUsage, geminiNow, readUsage, usageNow } from "../src/lib/usage.js";

const HOUR = 3600000;
const free = { "x-ratelimit-limit-tokens": "8000", "x-ratelimit-limit-requests": "100", "x-ratelimit-remaining-requests": "97" };
const seen = (tokens, headers = free) => readUsage(new Headers(headers), { usage: { total_tokens: tokens } });

test("shows the full free allowance before Groq has answered", () => {
  const { left, limit, requestsLeft } = usageNow(undefined, 0);
  assert.deepEqual([left, limit, requestsLeft], [200000, 200000, null]);
});

test("counts tokens for 24 hours, then forgets them", () => {
  let record = addUsage(undefined, seen(5000), 0);
  record = addUsage(record, seen(3000), 10 * HOUR);
  assert.equal(usageNow(record, 11 * HOUR).left, 192000);
  assert.equal(usageNow(record, 25 * HOUR).left, 197000);
  assert.equal(usageNow(record, 40 * HOUR).left, 200000);
  assert.equal(addUsage(record, seen(1), 40 * HOUR).entries.length, 1);
});

test("requests refill gradually and never pass the limit", () => {
  const record = addUsage(undefined, seen(1), 0);
  assert.equal(usageNow(record, 0).requestsLeft, 97);
  assert.equal(usageNow(record, 0.25 * HOUR).requestsLeft, 98);
  assert.equal(usageNow(record, 20 * HOUR).requestsLeft, 100);
});

test("uses Groq's own daily figure when it is given", () => {
  const message = "Rate limit reached for model `openai/gpt-oss-120b` on tokens per day (TPD): Limit 150000, Used 149000, Requested 4000. Please try again in 28m.";
  const record = addUsage(addUsage(undefined, seen(500), 0), readUsage(new Headers(free), { error: { message } }), HOUR);
  assert.deepEqual([usageNow(record, HOUR).left, usageNow(record, HOUR).limit], [1000, 150000]);
  const perMinute = readUsage(new Headers(free), { error: { message: "tokens per minute (TPM): Limit 8000, Used 7000, Requested 4000" } });
  assert.equal(perMinute.daily, null);
});

test("cached text is not counted; paid plans have no daily limit", () => {
  assert.equal(readUsage(new Headers(), { usage: { total_tokens: 900, prompt_tokens_details: { cached_tokens: 400 } } }).tokens, 500);
  const paid = usageNow(addUsage(undefined, seen(700, { "x-ratelimit-limit-tokens": "250000" }), 0), 0);
  assert.deepEqual([paid.used, paid.limit, paid.left], [700, null, null]);
});

test("Gemini counts requests and starts again at midnight Pacific", () => {
  const evening = Date.parse("2026-12-28T07:30:00Z"); // 23:30 in California
  const record = addUsage(addUsage(undefined, { tokens: 9 }, evening), { tokens: 9 }, evening);
  assert.deepEqual(geminiNow(record, evening), { limit: 500, left: 498 });
  assert.equal(geminiNow(record, evening + HOUR).left, 500);
  assert.equal(geminiNow(undefined, evening).left, 500);
  const empty = addUsage(record, { empty: true }, evening);
  assert.deepEqual([geminiNow(empty, evening).left, geminiNow(empty, evening + HOUR).left], [0, 500]);
});
