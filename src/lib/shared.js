/** An error whose message is written for the user. Codes: "key", "no-key", "limit" (daily allowance used up). */
export class UserError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

/** The text does not fit the account's limits in one request. */
export class TooLong extends Error {}

export const sleep = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));

export function waitText(seconds) {
  if (seconds < 90) return "a minute";
  return seconds < 5400 ? `${Math.ceil(seconds / 60)} minutes` : `${Math.ceil(seconds / 3600)} hours`;
}

/** Accepts a bare key or a whole NAME="key" line from a .env file. */
export const cleanKey = (pasted) => pasted.trim().split(/\r?\n/)[0]
  .replace(/^(export\s+)?[A-Za-z_]\w*\s*=\s*/, "").replace(/^["']|["']$/g, "").trim();
