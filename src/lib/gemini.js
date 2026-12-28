import { sleep, UserError } from "./shared.js";

// Chosen for its free allowance, the largest of Google's text models. It reads about a million tokens at once.
const MODEL_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite";

// Google answers 400, not 401, when a key is wrong.
const isBadKey = (status, reply) => status === 401 || status === 403
  || (status === 400 && Boolean(reply?.error?.details?.some((d) => d.reason === "API_KEY_INVALID")));

/** Asks whether a key works, without using any tokens. Returns true, false, or null if Google could not say. */
export async function checkGeminiKey(apiKey) {
  try {
    const response = await fetch(MODEL_URL, { headers: { "x-goog-api-key": apiKey }, signal: AbortSignal.timeout(15000) });
    if (response.ok) return true;
    return isBadKey(response.status, await response.json().catch(() => null)) ? false : null;
  } catch {
    return null;
  }
}

export async function askGemini({ apiKey, system, content, schema, onUsage }) {
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: content }] }],
    generationConfig: {
      maxOutputTokens: 16000,
      thinkingConfig: { thinkingLevel: "LOW" },
      responseFormat: { text: { mimeType: "APPLICATION_JSON", schema } },
    },
  });

  for (let attempt = 1; ; attempt++) {
    let response;
    try {
      response = await fetch(`${MODEL_URL}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(120000),
      });
    } catch {
      if (attempt < 3) { await sleep(attempt); continue; }
      throw new UserError("Gemini could not be reached.");
    }

    const reply = await response.json().catch(() => null);
    if (response.ok) {
      onUsage({ tokens: reply?.usageMetadata?.totalTokenCount ?? 0 });
      return readAnswer(reply);
    }

    const { status } = response;
    if (isBadKey(status, reply)) throw new UserError("Google did not accept your Gemini key. Check it in Settings.", "key");
    if (status === 429) {
      const details = reply?.error?.details ?? [];
      const daily = details.some((d) => d.violations?.some((v) => /PerDay/i.test(v.quotaId)));
      const wait = parseFloat(details.find((d) => d.retryDelay)?.retryDelay) || 20;
      if (!daily && wait <= 90 && attempt < 4) { await sleep(wait + 1); continue; }
      if (daily) onUsage({ empty: true });
      throw new UserError("Your free Gemini allowance is used up for now. It resets at midnight Pacific time.", "limit");
    }
    if (status >= 500 && attempt < 4) { await sleep(attempt * 2); continue; }
    console.error("Gemini error", status, reply?.error?.message);
    throw new UserError(`Gemini returned an error (${status}).`);
  }
}

function readAnswer(reply) {
  const candidate = reply?.candidates?.[0];
  if (candidate?.finishReason !== "STOP") throw new UserError("Gemini did not finish the summary.");
  try {
    return JSON.parse(candidate.content.parts.filter((part) => !part.thought).map((part) => part.text ?? "").join(""));
  } catch {
    throw new UserError("Gemini's summary came back in a form I could not read.");
  }
}
