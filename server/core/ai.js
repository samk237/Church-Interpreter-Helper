/**
 * AI fallback for words/sentences NOT in your lists. Used by the Mac server and the website.
 * Providers are tried in order until one answers:
 *   - Gemini (Google, free tier)          GEMINI_API_KEY   — strong Korean; free-tier input may be used by Google
 *   - Claude (Anthropic, paid, optional)  ANTHROPIC_API_KEY
 *   - Workers AI (Cloudflare, free tier)  website only (binding) — Gemma 4 by default
 *   - Ollama (local, Mac only)            defined in server.js
 * "strong" providers are also asked for Korean "did you mean" suggestions.
 */
import { buildTermPrompt, buildTranslatePrompt, cleanModelOutput, extractJson, isShortTerm, parseTermResponse } from "../../lib/mt-prompt.js";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";
// Website backup. Chosen over Llama 3.3 70B in a side-by-side test (2026-11-23): better Korean church terms,
// clean English→Korean (Llama garbled it), and ~2 neurons per lookup vs ~26 (free plan: 10,000/day).
export const DEFAULT_WORKERS_AI_MODEL = "@cf/google/gemma-4-26b-a4b-it";

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error.name === "AbortError") throw new Error("timed out");
    throw error;
  } finally {
    clearTimeout(t);
  }
}

/** Google Gemini via the REST generateContent endpoint. */
export function geminiProvider({ apiKey, model = DEFAULT_GEMINI_MODEL, fetchImpl = fetch, timeoutMs = 15000 }) {
  const supportsThinkingLevel = /^gemini-(?:[3-9]|\d{2,})/.test(model);
  async function call(prompt, { json, maxTokens }, withThinking) {
    const generationConfig = { maxOutputTokens: maxTokens };
    if (json) generationConfig.responseMimeType = "application/json";
    if (withThinking) generationConfig.thinkingConfig = { thinkingLevel: "MINIMAL" }; // fastest answers
    return fetchWithTimeout(
      fetchImpl,
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig }),
      },
      timeoutMs
    );
  }
  return {
    id: "gemini",
    label: `Gemini (${model})`,
    strong: true,
    async complete(prompt, { json = false, maxTokens = 512 } = {}) {
      let r = await call(prompt, { json, maxTokens }, supportsThinkingLevel);
      if (r.status === 400 && supportsThinkingLevel) r = await call(prompt, { json, maxTokens }, false); // model without thinking levels
      if (!r.ok) throw new Error(`Gemini status ${r.status}`);
      const data = await r.json();
      const candidate = data?.candidates?.[0];
      const text = (candidate?.content?.parts ?? []).map((p) => p?.text ?? "").join("");
      if (!text.trim()) throw new Error(`Gemini returned no text (${candidate?.finishReason ?? data?.promptFeedback?.blockReason ?? "unknown"})`);
      return text;
    },
  };
}

/** Anthropic Claude via the official SDK (optional, paid). */
export function claudeProvider({ apiKey, model = DEFAULT_CLAUDE_MODEL, client = null }) {
  let anthropic = client;
  return {
    id: "claude",
    label: `Claude (${model})`,
    strong: true,
    async complete(prompt) {
      if (!anthropic) {
        const { default: Anthropic } = await import("@anthropic-ai/sdk");
        anthropic = new Anthropic({ apiKey, timeout: 20000, maxRetries: 1 });
      }
      const response = await anthropic.beta.messages.create({
        model,
        max_tokens: 4000, // adaptive thinking shares this; answers themselves are short
        output_config: { effort: "low" }, // short lookup — keep it fast and cheap
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default", // if this model declines, the API retries on a fallback model
        messages: [{ role: "user", content: prompt }],
      });
      if (response.stop_reason === "refusal") throw new Error("Claude declined this request");
      const text = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      if (!text.trim()) throw new Error(`Claude returned no text (${response.stop_reason})`);
      return text;
    },
  };
}

/** Cloudflare Workers AI (website only; `ai` is the env.AI binding). */
/** Workers AI models answer either { response } (older) or OpenAI-style { choices: [{ message }] } (newer). */
export function workersAiText(r) {
  if (typeof r === "string") return r;
  if (typeof r?.response === "string") return r.response;
  if (r?.response && typeof r.response === "object") return JSON.stringify(r.response);
  const content = r?.choices?.[0]?.message?.content;
  return typeof content === "string" ? content : "";
}

// Models that "think" before answering by default; thinking off = faster, ~10x cheaper, and it can't eat the answer's token budget.
const THINKING_MODEL = /gemma-4|qwen3/i;
// Models that passed the Korean "did you mean" test (2026-11-23: caught 구재→구제 and 궁휼→긍휼, no false corrections).
const STRONG_WORKERS_MODEL = /gemma-4/i;

export function workersAiProvider({ ai, model = DEFAULT_WORKERS_AI_MODEL }) {
  const name = /gemma-4/i.test(model) ? "Gemma 4" : /llama/i.test(model) ? "Llama" : "";
  return {
    id: "workers-ai",
    label: name ? `Cloudflare AI (${name})` : "Cloudflare Workers AI",
    strong: STRONG_WORKERS_MODEL.test(model),
    async complete(prompt, { maxTokens = 512 } = {}) {
      const r = await ai.run(model, {
        messages: [{ role: "user", content: prompt }],
        max_tokens: maxTokens,
        temperature: 0,
        ...(THINKING_MODEL.test(model) ? { chat_template_kwargs: { enable_thinking: false } } : {}),
      });
      const text = workersAiText(r);
      if (!text.trim()) throw new Error("Workers AI returned no text");
      return text;
    },
  };
}

const cleanHints = (list, max) =>
  Array.isArray(list)
    ? list
        .filter((h) => h && typeof h.ko === "string" && typeof h.en === "string")
        .slice(0, max)
        .map((h) => ({ ko: h.ko.slice(0, 80), en: h.en.slice(0, 160) }))
    : [];

/**
 * Validate a POST /api/translate body. Returns { text, sourceLang, hints, speakerHints } or { error }.
 * hints = glossary words in the text; speakerHints = the session speaker's own phrases in it (see lib/speakers.js).
 */
export function parseTranslateRequest(body) {
  const { text, sourceLang, hints, speakerHints } = body ?? {};
  if (typeof text !== "string" || !text.trim() || !["ko", "en"].includes(sourceLang)) {
    return { error: "`text` and `sourceLang` (ko|en) are required." };
  }
  return { text: text.trim().slice(0, 2000), sourceLang, hints: cleanHints(hints, 40), speakerHints: cleanHints(speakerHints, 10) };
}

/**
 * Time limits so a stuck AI never leaves you waiting: each call gets `callMs` (then the next AI is tried),
 * and the whole request gets `totalMs`. The app gives up on its own after 30 seconds as well.
 */
export const AI_TIME = { termMs: 9000, sentenceMs: 16000, totalMs: 25000 };

function clock({ callMs, totalMs }) {
  const end = Date.now() + totalMs;
  return (promise) => {
    const remaining = end - Date.now();
    if (remaining < Math.min(1000, callMs)) return Promise.reject(new Error("skipped (out of time)"));
    const left = Math.min(callMs, remaining);
    let timer;
    const limit = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`no answer in ${Math.round(left / 1000)}s`)), left)));
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
  };
}

/**
 * Translate with the first provider that answers.
 * Returns { translatedText, provider, corrected, suggestions, typedIsStandard }.
 */
export async function translateWithProviders(providers, { text, sourceLang, hints = [], speakerHints = [] }, time = {}) {
  const short = isShortTerm(text);
  const timed = clock({ callMs: time.callMs ?? (short ? AI_TIME.termMs : AI_TIME.sentenceMs), totalMs: time.totalMs ?? AI_TIME.totalMs });
  const errors = [];
  for (const p of providers) {
    try {
      // Single terms: ask for JSON so the model can also suggest what was meant (English always;
      // Korean only on strong models — small models guessed Korean spellings wrong too often).
      if (short && (sourceLang === "en" || p.strong)) {
        const parsed = parseTermResponse(await timed(p.complete(buildTermPrompt(text, sourceLang, speakerHints), { json: true, maxTokens: 250 })), text, sourceLang);
        if (parsed) {
          return {
            translatedText: parsed.translation,
            provider: p.label,
            corrected: parsed.corrected,
            suggestions: parsed.suggestions,
            typedIsStandard: parsed.typedIsStandard,
          };
        }
      }
      const out = cleanModelOutput(await timed(p.complete(buildTranslatePrompt(text, sourceLang, hints, speakerHints), { maxTokens: short ? 80 : 800 })));
      if (out) return { translatedText: out, provider: p.label, corrected: null, suggestions: [], typedIsStandard: true };
      errors.push(`${p.id}: empty answer`);
    } catch (error) {
      errors.push(`${p.id}: ${error.message}`);
    }
  }
  const error = new Error(providers.length ? "No AI translation available right now." : "No AI provider is set up.");
  error.detail = errors.join("; ");
  throw error;
}

// ---------------------------------------------------------------------------
// Flashcard topics for your words (Glossary → Not sorted yet → Ask AI). Only used when you ask.
// ---------------------------------------------------------------------------
const TOPIC_ID = /^[a-z0-9-]{1,40}$/;

/** Validate a POST /api/suggest-topics body: { words: [{ko, en}], topics: [{id, title}] }. */
export function parseTopicRequest(body) {
  const words = (Array.isArray(body?.words) ? body.words : [])
    .filter((w) => w && typeof w.ko === "string" && w.ko.trim() && typeof w.en === "string")
    .slice(0, 40)
    .map((w) => ({ ko: w.ko.trim().slice(0, 80), en: w.en.trim().slice(0, 160) }));
  const topics = (Array.isArray(body?.topics) ? body.topics : [])
    .filter((t) => t && typeof t.id === "string" && TOPIC_ID.test(t.id) && typeof t.title === "string")
    .slice(0, 60)
    .map((t) => ({ id: t.id, title: t.title.trim().slice(0, 80) }));
  if (!words.length || !topics.length) return { error: "`words` and `topics` are required." };
  return { words, topics };
}

export function buildTopicPrompt(words, topics) {
  return [
    "You sort a Korean church interpreter's vocabulary into flashcard topics.",
    "Topics (id: title):",
    ...topics.map((t) => `${t.id}: ${t.title}`),
    "",
    "Words (Korean = English):",
    ...words.map((w) => `${w.ko} = ${w.en}`),
    "",
    'Reply with JSON only: {"topics": {"<Korean word exactly as given>": "<the one best topic id, or none>"}}',
    "Use only the ids listed. Use none when no topic fits well.",
  ].join("\n");
}

/** { ko: topicId } for the words the AI could place (ids checked against the list). */
export function parseTopicResponse(raw, words, topics) {
  const obj = extractJson(raw);
  const map = obj?.topics && typeof obj.topics === "object" ? obj.topics : obj;
  if (!map || typeof map !== "object") return null;
  const ids = new Set(topics.map((t) => t.id));
  const out = {};
  for (const w of words) {
    const id = String(map[w.ko] ?? "").trim();
    if (ids.has(id)) out[w.ko] = id;
  }
  return out;
}

export async function suggestTopicsWithProviders(providers, { words, topics }, time = {}) {
  const timed = clock({ callMs: time.callMs ?? 20000, totalMs: time.totalMs ?? 45000 });
  const errors = [];
  for (const p of providers) {
    try {
      const parsed = parseTopicResponse(await timed(p.complete(buildTopicPrompt(words, topics), { json: true, maxTokens: 60 + words.length * 30 })), words, topics);
      if (parsed) return { suggestions: parsed, provider: p.label };
      errors.push(`${p.id}: unreadable answer`);
    } catch (error) {
      errors.push(`${p.id}: ${error.message}`);
    }
  }
  const error = new Error(providers.length ? "No AI answer right now." : "No AI provider is set up.");
  error.detail = errors.join("; ");
  throw error;
}
