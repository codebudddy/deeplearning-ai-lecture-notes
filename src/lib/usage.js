// Groq reports requests left per day, but tokens left only per minute. So tokens are counted here, over the
// last 24 hours, and corrected whenever Groq mentions the real daily figure in a limit message.

const DAY = 24 * 60 * 60 * 1000;
const FREE = { perMinute: 8000, perDay: 200000 }; // console.groq.com/docs/rate-limits

const recent = (entries, now) => (entries ?? []).filter(([time]) => now - time < DAY);

/** What one Groq answer says about usage. */
export function readUsage(headers, reply) {
  const number = (name) => (headers.has(name) ? Number(headers.get(name)) : undefined);
  const usage = reply?.usage;
  const daily = reply?.error?.message?.match(/tokens per day.*?Limit (\d+), Used (\d+)/i);
  return {
    // Text Groq had cached does not count towards the limits.
    tokens: (usage?.total_tokens ?? 0) - (usage?.prompt_tokens_details?.cached_tokens ?? 0),
    perMinute: number("x-ratelimit-limit-tokens"),
    requestsLimit: number("x-ratelimit-limit-requests"),
    requestsLeft: number("x-ratelimit-remaining-requests"),
    daily: daily && { limit: Number(daily[1]), used: Number(daily[2]) },
  };
}

// Google does not report what is left. This is the free daily limit seen by others for Gemini 3.5 Flash-Lite;
// Google shows the real one for an account at aistudio.google.com/rate-limit. It resets at midnight Pacific time.
const GEMINI_PER_DAY = 500;
const pacificDay = (time) => new Date(time).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

export function geminiNow(record, now) {
  const today = (time) => time !== undefined && pacificDay(time) === pacificDay(now);
  const used = (record?.entries ?? []).filter(([time]) => today(time)).length;
  return { limit: GEMINI_PER_DAY, left: today(record?.emptyAt) ? 0 : Math.max(0, GEMINI_PER_DAY - used) };
}

/** Adds one answer to a model's record. */
export function addUsage(record = {}, seen, now) {
  const next = { ...record, entries: recent(record.entries, now) };
  if (seen.daily) {
    next.perDay = seen.daily.limit;
    next.entries = [[now, seen.daily.used]];
  } else if (seen.tokens > 0) next.entries.push([now, seen.tokens]);
  if (seen.empty) next.emptyAt = now;
  if (seen.perMinute) next.perMinute = seen.perMinute;
  if (seen.requestsLeft !== undefined) Object.assign(next, { requestsLeft: seen.requestsLeft, requestsLimit: seen.requestsLimit, requestsAt: now });
  return next;
}

/** The figures to show. The free plan is assumed until Groq says otherwise; `limit` is null on paid plans. */
export function usageNow(record = {}, now) {
  const used = recent(record.entries, now).reduce((sum, [, tokens]) => sum + tokens, 0);
  const limit = record.perDay ?? ((record.perMinute ?? 0) <= FREE.perMinute ? FREE.perDay : null);
  let requestsLeft = null;
  if (record.requestsLeft !== undefined && record.requestsLimit) {
    const refilled = Math.floor((record.requestsLimit * (now - record.requestsAt)) / DAY);
    requestsLeft = Math.min(record.requestsLimit, record.requestsLeft + refilled);
  }
  return { used, limit, left: limit === null ? null : Math.max(0, limit - used), requestsLeft, requestsLimit: record.requestsLimit ?? null };
}
