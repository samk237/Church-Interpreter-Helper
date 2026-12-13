/**
 * Prompts for the AI fallback (cloud Gemini / Claude / Workers AI, or local Ollama).
 * Only used for text NOT answered by your word lists. Shared by the Mac server, the website,
 * and the browser (isShortTerm).
 */
import { compactKorean, editDistance, toJamo } from "./korean.js";

/** A single term or short phrase (gets a dictionary-style gloss instead of a sentence). */
export function isShortTerm(text) {
  const t = String(text ?? "").trim();
  const words = t.split(/\s+/);
  if (words.length > 2 || t.length > 15 || /[.!?。]$/.test(t)) return false;
  // "우리가 인내합시다" is a sentence: several words ending in a verb
  if (words.length > 1 && /(다|요|까|죠)$/.test(t)) return false;
  return true;
}

/**
 * Sentences say where they come from. Single words don't: told "this is from a sermon", the AI noticed fewer misspellings
 * and was no better at church words (tested 2026-12-13).
 */
export const CONTEXT = "Context: this is from a church message (a sermon).";

/** The session pastor's own phrases that are in the text (see lib/speakers.js): softer than the glossary. */
function speakerLines(speakerHints = []) {
  return speakerHints.length ? ["Phrases from this speaker's messages, as usually rendered:", ...speakerHints.map((h) => `- ${h.ko} = ${h.en}`), ""] : [];
}

export function buildTranslatePrompt(text, sourceLang, hints = [], speakerHints = []) {
  const src = sourceLang === "ko" ? "Korean" : "English";
  const tgt = sourceLang === "ko" ? "English" : "Korean";
  const glossary = [
    ...(hints.length ? ["Use EXACTLY these glossary translations where they appear:", ...hints.map((h) => `- ${h.ko} = ${h.en}`), ""] : []),
    ...speakerLines(speakerHints),
  ];
  const task = isShortTerm(text)
    ? [
        `Give the standard ${tgt} equivalent of this ${src} term. It can be about anything: church, but also hospitals, work, news or daily life.`,
        "Only if it has a church or theological meaning as well as an everyday one, give the church meaning first.",
        `Answer with 1-4 words. If there are two common renderings, give both separated by " / ". No explanation.`,
      ]
    : [
        `Translate the ${src} text into natural ${tgt} suitable for a church service.`,
        "Translate faithfully: keep the speaker's exact meaning and sentence. Do NOT replace it with a Bible verse, do NOT add or drop ideas.",
        "Return ONLY the translation — no notes, no quotes, no romanization.",
      ];
  return [
    "You are an expert bilingual church interpreter (Korean <-> English) with deep knowledge of Christian and Reformed theological vocabulary.",
    ...(isShortTerm(text) ? [] : [CONTEXT]),
    ...glossary,
    ...task,
    "",
    `${src}: ${text}`,
    `${tgt}:`,
  ].join("\n");
}

/**
 * Prompt for a single term that returns JSON so the model can also say what was probably meant.
 * Korean "did you mean" is only asked of strong (cloud) models — small local models guessed wrong too often.
 *
 * The meaning comes first and the spelling second. Asked the other way round ("is this a standard church word?"), the AI
 * took real words for typos: 방사선과 (radiology) became 방과후 (after school), 산부인과 became 성부와.
 */
export function buildTermPrompt(text, sourceLang, speakerHints = []) {
  if (sourceLang === "ko") {
    return [
      "You help a Korean->English church interpreter during a live sermon. They typed a Korean word or short phrase by ear.",
      ...speakerLines(speakerHints),
      `Typed: "${text}"`,
      "1. Read it exactly as typed. Sermons mention everything: church and the Bible, but also hospitals, work, news and daily life. If it is a real Korean word, name or phrase on any subject, translate that.",
      "2. Only if it is not a real word as typed, translate the similar-sounding word they meant. Usual slips: vowels (ㅐ/ㅔ, ㅓ/ㅗ, ㅚ/ㅙ/ㅞ, ㅖ/ㅔ), a wrong or missing final consonant, ㄴ/ㄹ, tense consonants, spacing.",
      "Reply with JSON only, in exactly this shape:",
      "{",
      '  "english": "<what it means, 1-4 words; two common renderings separated by \' / \'>",',
      '  "korean": "<the word you translated, spelled correctly. Keep its endings. Exactly as typed if that is already correct>",',
      '  "korean_means": "<what the word in \"korean\" means, 1-4 words, same format>",',
      '  "others": [<only if it was not a real word as typed: up to 2 other similar-sounding words they may have meant, as {"korean": "...", "english": "..."}>]',
      "}",
      "Only if a word has a church or theological meaning as well as an everyday one, give the church meaning first.",
      "Never invent a word.",
    ].join("\n");
  }
  return [
    "You help an English->Korean church interpreter. They typed an English term, possibly misspelled. It can be about anything: church, but also hospitals, work, news or daily life.",
    `Typed: "${text}"`,
    "Reply with JSON only:",
    '{"term": "<the correctly spelled English word they most likely meant; the same as typed if already correct>",',
    ' "korean": "<its standard Korean equivalent, 1-4 words, as Korean churches say it if it is a church word; two renderings separated by \' / \' if both are common>"}',
  ].join("\n");
}

/**
 * Could someone have heard or typed `typed` when the word was `meant`? Compares letters (jamo): 궁휼/긍휼 differ by one,
 * 방사선과/방과후 by most of the word. A word with a piece missing counts too (나한자촌/나병환자촌, 하인처/하인처럼).
 * Keeps an AI's wild guess from being shown as "did you mean".
 */
export function soundsLike(typed, meant) {
  const a = toJamo(compactKorean(typed));
  const b = toJamo(compactKorean(meant));
  const d = editDistance(a, b);
  if (d <= Math.max(2, Math.floor(a.length * 0.35))) return true;
  const missing = b.length - a.length; // letters left out; what was typed must match almost exactly
  return missing > 0 && d - missing <= Math.floor(a.length * 0.1);
}

/** Pull the first {...} JSON object out of a reply (some models wrap it in prose or ``` fences). */
export function extractJson(raw) {
  const s = String(raw ?? "");
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Parse the JSON term reply.
 * Returns { translation, corrected|null, suggestions: [{term, translation}], typedIsStandard } or null.
 *   corrected = the spelling the AI thinks was meant (null when the typed text is fine)
 */
export function parseTermResponse(raw, typed, sourceLang) {
  const obj = extractJson(raw);
  if (!obj || typeof obj !== "object") return null;
  const norm = (s) => String(s ?? "").replace(/\s+/g, "").toLowerCase();

  if (sourceLang === "ko") {
    const translation = cleanModelOutput(obj.english);
    if (!translation) return null;
    const meant = String(obj.korean ?? "").trim();
    if (!meant || norm(meant) === norm(typed)) return { translation, corrected: null, suggestions: [], typedIsStandard: true };
    if (!soundsLike(typed, meant)) return null; // a different word altogether: the caller asks for a plain translation instead
    const meaning = cleanModelOutput(obj.korean_means) || translation; // of the corrected word, not of the slip
    const others = (Array.isArray(obj.others) ? obj.others : [])
      .map((x) => ({ term: String(x?.korean ?? "").trim(), translation: cleanModelOutput(x?.english) }))
      .filter((x) => x.term && x.translation && ![norm(typed), norm(meant)].includes(norm(x.term)) && soundsLike(typed, x.term));
    return { translation: meaning, corrected: meant, suggestions: [{ term: meant, translation: meaning }, ...others].slice(0, 3), typedIsStandard: false };
  }

  const translation = cleanModelOutput(obj.korean);
  if (!translation) return null;
  const term = String(obj.term ?? "").trim();
  const corrected = term && norm(term) !== norm(typed) ? term : null;
  return { translation, corrected, suggestions: corrected ? [{ term: corrected, translation }] : [], typedIsStandard: !corrected };
}

/** Strip quotes / labels small models sometimes add. */
export function cleanModelOutput(out) {
  return String(out ?? "")
    .trim()
    .replace(/^(English|Korean|Translation)\s*:\s*/i, "")
    .replace(/^["“'](.*)["”']$/s, "$1")
    .split(/\n\s*\n/)[0]
    .replace(/\s*\([^)]{20,}\)\s*$/, "") // drop long trailing explanations
    .trim();
}
