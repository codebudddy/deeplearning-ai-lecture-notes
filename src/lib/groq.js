import { sleep, TooLong, UserError, waitText } from "./shared.js";
import { readUsage } from "./usage.js";

const API = "https://api.groq.com/openai/v1";

// Both models can guarantee an answer in the exact shape of a schema.
export const MODELS = {
  "openai/gpt-oss-120b": "GPT-OSS 120B (best notes)",
  "openai/gpt-oss-20b": "GPT-OSS 20B (faster, simpler)",
};
export const DEFAULT_MODEL = "openai/gpt-oss-120b";

/** Asks whether a key works, without using any tokens. Returns true, false, or null if Groq could not say. */
export async function checkGroqKey(apiKey) {
  try {
    const response = await fetch(`${API}/models`, { headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15000) });
    if (response.ok) return true;
    return response.status === 401 ? false : null;
  } catch {
    return null;
  }
}

export async function askGroq({ apiKey, model, system, content, schema, onUsage }) {
  const body = JSON.stringify({
    model,
    messages: [{ role: "system", content: system }, { role: "user", content }],
    max_completion_tokens: 3000,
    reasoning_effort: "low",
    include_reasoning: false,
    response_format: { type: "json_schema", json_schema: { name: "lecture_notes", strict: true, schema } },
  });

  for (let attempt = 1; ; attempt++) {
    let response;
    try {
      response = await fetch(`${API}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(90000),
      });
    } catch {
      if (attempt < 3) { await sleep(attempt); continue; }
      throw new UserError("Could not reach Groq. Check your internet connection and try again.");
    }

    const reply = await response.json().catch(() => null);
    onUsage(readUsage(response.headers, reply));
    if (response.ok) return readAnswer(reply);

    const { status } = response;
    const reason = reply?.error?.message ?? "";
    if (status === 401) throw new UserError("Groq did not accept your API key. Check it in Settings.", "key");
    if (status === 403) throw new UserError("Your Groq account is not allowed to use this model. Check the model and key in Settings.", "key");
    if (status === 404) throw new UserError("Groq no longer offers this model. Choose another one in Settings.", "key");
    if (status === 413 || /request too large|reduce the length/i.test(reason)) throw new TooLong(reason);
    if (status === 429) {
      const wait = Number(response.headers.get("retry-after")) || 20;
      if (wait <= 90 && attempt < 5) { await sleep(wait + 1); continue; }
      throw new UserError(`You have reached your Groq limit. Try again in about ${waitText(wait)}.`, "limit");
    }
    if (status >= 500 && attempt < 3) { await sleep(attempt * 2); continue; }
    console.error("Groq error", status, reason);
    throw new UserError(`Groq returned an error (${status}). Please try again.`);
  }
}

function readAnswer(reply) {
  const choice = reply?.choices?.[0];
  if (choice?.finish_reason === "length") throw new TooLong("The answer was cut off");
  try {
    return JSON.parse(choice.message.content);
  } catch {
    throw new UserError(choice?.message?.refusal ? "The model declined to summarize this lesson." : "The summary came back in a form I could not read. Please try again.");
  }
}
