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

/** How many answers were counted in the last 24 hours. */
export const answersToday = (record, now) => recent(record?.entries, now).length;

/** Adds one answer to a model's record. */
export function addUsage(record = {}, seen, now) {
  const next = { ...record, entries: recent(record.entries, now) };
  if (seen.daily) {
    next.perDay = seen.daily.limit;
    next.entries = [[now, seen.daily.used]];
  } else if (seen.tokens > 0) next.entries.push([now, seen.tokens]);
  if (seen.perMinute) next.perMinute = seen.perMinute;
  if (seen.requestsLeft !== undefined) Object.assign(next, { requestsLeft: seen.requestsLeft, requestsLimit: seen.requestsLimit, requestsAt: now });
  return next;
}

/** The figures to show. `limit` is null on paid plans, which have no known daily token limit. */
export function usageNow(record, now) {
  if (!record?.perMinute && !record?.perDay) return null; // nothing heard from Groq yet
  const used = recent(record.entries, now).reduce((sum, [, tokens]) => sum + tokens, 0);
  const limit = record.perDay ?? (record.perMinute <= FREE.perMinute ? FREE.perDay : null);
  let requestsLeft = null;
  if (record.requestsLeft !== undefined && record.requestsLimit) {
    const refilled = Math.floor((record.requestsLimit * (now - record.requestsAt)) / DAY);
    requestsLeft = Math.min(record.requestsLimit, record.requestsLeft + refilled);
  }
  return { used, limit, left: limit === null ? null : Math.max(0, limit - used), requestsLeft, requestsLimit: record.requestsLimit ?? null };
}
