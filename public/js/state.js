import { WORD_LISTS, SCRIPTURE_LISTS } from "/data/word-lists.js";
import { BIBLE_NAMES } from "/data/bible-names.js";
import { TOPICS } from "/data/topics.js";
import { buildGlossary } from "/lib/glossary.js";
import { topicSuggester } from "/lib/topic-suggest.js";
import { lookupScripture } from "./scripture.js";
import { getAll, getItem, onDataChange, removeItem, setItem } from "./sync.js";

// ---------- safe localStorage ----------
export function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
export function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode / quota — ignore */
  }
}

// ---------- settings (synced across devices; theme and the open tab stay per device) ----------
export const settings = {
  verseLang: "both",
  autoMt: true,
  wonPerDollar: 1400, // for 원 → $ (Interpret tab, numbers)
  ...getItem("prefs", "settings"),
};
export function saveSettings() {
  setItem("prefs", "settings", { ...settings });
}
onDataChange((changed) => {
  if (!changed.has("prefs")) return;
  Object.assign(settings, getItem("prefs", "settings"));
  document.dispatchEvent(new CustomEvent("settings-changed"));
});

// ---------- pastors / speakers (profiles from your sermon videos; see lib/speakers.js) ----------
export const speakerProfiles = () => Object.values(getAll("speakers"));
const speakerPrefs = () => getItem("prefs", "speakers") ?? {};
/** Korean words you took out of a speaker's flashcard deck (×), by speaker key. */
export const hiddenFor = (key) => speakerPrefs().hidden?.[key] ?? [];
export function hideFromSpeakerDeck(key, ko) {
  const p = speakerPrefs();
  setItem("prefs", "speakers", { ...p, hidden: { ...(p.hidden ?? {}), [key]: [...new Set([...hiddenFor(key), ko])] } });
}
// Profiles imported (or a word taken out) on another device.
onDataChange((changed) => (changed.has("speakers") || changed.has("prefs")) && document.dispatchEvent(new Event("speakers-changed")));

// ---------- glossary (word lists + custom words) ----------
// Your word lists, plus the Bible names & places list (data/bible-names.js).
const GLOSSARY_LISTS = [...WORD_LISTS, BIBLE_NAMES];
let customWords = [];
let glossary = buildGlossary(GLOSSARY_LISTS, customWords);
const listeners = new Set();

export const wordLists = WORD_LISTS;
export const scriptureLists = SCRIPTURE_LISTS;
export const topics = TOPICS;

// ---------- flashcard topics ----------
// Three sources: data/topics.js (built in), topics you make in the app (synced, "my-…" ids, each with its own
// word list), and the built-in topic you pick for one of your own words (stored on the word).
let topicsVersion = 0;
/** Topics you made in the app, oldest first. */
export const myTopics = () => Object.values(getAll("topics")).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
const allTopics = () => [...myTopics(), ...TOPICS];
function topicsChanged() {
  topicsVersion += 1;
  document.dispatchEvent(new Event("topics-changed"));
}
onDataChange((changed) => changed.has("topics") && topicsChanged()); // made or edited on another device

/** Save a topic you made (new when there's no id). Returns it. */
export function saveMyTopic({ id, title, words }) {
  const before = id ? getItem("topics", id) : null;
  const topic = {
    id: id ?? `my-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    title: String(title).trim().slice(0, 60),
    words: [...new Set(words)].slice(0, 500),
    createdAt: before?.createdAt ?? Date.now(),
  };
  setItem("topics", topic.id, topic);
  topicsChanged();
  return topic;
}
export function deleteMyTopic(id) {
  removeItem("topics", id);
  topicsChanged();
}
/** Add a word to a topic you made. */
export function addToMyTopic(id, ko) {
  const t = getItem("topics", id);
  if (t) saveMyTopic({ ...t, words: [...(t.words ?? []), ko] });
}

let topicIndex = { glossary: null, version: -1, byEntry: new Map(), order: new Map() };
/** Topic ids a word is in, in menu order. */
export function topicIdsOf(entry) {
  if (topicIndex.glossary !== glossary || topicIndex.version !== topicsVersion) {
    const topicsNow = allTopics();
    const order = new Map(topicsNow.map((t, i) => [t.id, i]));
    const byEntry = new Map();
    const add = (e, id) => {
      if (!e || !order.has(id)) return;
      byEntry.set(e.id, new Set([...(byEntry.get(e.id) ?? []), id]));
    };
    for (const t of topicsNow) for (const ko of t.words ?? []) add(glossary.get(ko), t.id);
    for (const e of glossary.entries) for (const id of e.topics) add(e, id);
    topicIndex = { glossary, version: topicsVersion, byEntry, order };
  }
  return [...(topicIndex.byEntry.get(entry.id) ?? [])].sort((a, b) => topicIndex.order.get(a) - topicIndex.order.get(b));
}
export const topicTitle = (id) => allTopics().find((t) => t.id === id)?.title ?? id;
/** The words in a topic (unreviewed AI words stay out). */
export const topicEntries = (id) => glossary.entries.filter((e) => !e.ai && topicIdsOf(e).includes(id));
/** Your own (added) word behind a glossary entry, if there is one. */
export const ownWord = (entry) => customWords.find((w) => w.status !== "ai" && glossary.get(w.ko)?.id === entry.id);
/** Put one of your own words in a topic ("" = no topic). Saved with your data, so every device sees it. */
export async function setWordTopic(entry, topicId) {
  const w = ownWord(entry);
  if (w) await addCustomWord({ ...w, topics: topicId ? [topicId] : [] });
}
/** Put a word in a topic: built-in topics are saved on the word, your own topics get the word added. */
export async function placeInTopic(entry, topicId) {
  if (topicId.startsWith("my-")) addToMyTopic(topicId, entry.ko);
  else await setWordTopic(entry, topicId);
}
/** Built-in topics that fit a word, from the words already in them (see lib/topic-suggest.js). No AI. */
let suggester = { glossary: null, version: -1, fn: null };
export function suggestTopicsFor(entry) {
  if (suggester.glossary !== glossary || suggester.version !== topicsVersion) {
    const list = TOPICS.filter((t) => t.id !== "names").map((t) => ({ id: t.id, title: t.title, words: topicEntries(t.id) }));
    suggester = { glossary, version: topicsVersion, fn: topicSuggester(list) };
  }
  return suggester.fn(entry);
}
/** Your own words that aren't in any topic yet (the "Not sorted yet" deck). */
export const unsortedWords = () => glossary.entries.filter((e) => !e.ai && !topicIdsOf(e).length);
export const getGlossary = () => glossary;
export const getCustomWords = () => customWords;
export function onGlossaryChange(fn) {
  listeners.add(fn);
}

let wordsJson = null;
function rebuild(words) {
  wordsJson = JSON.stringify(words);
  customWords = words;
  glossary = buildGlossary(GLOSSARY_LISTS, customWords);
  listeners.forEach((fn) => fn(glossary));
}

export async function loadCustomWords() {
  try {
    const r = await fetch("/api/custom-words", { cache: "no-store" });
    if (!r.ok) return;
    const words = (await r.json()).words ?? [];
    if (JSON.stringify(words) !== wordsJson) rebuild(words); // unchanged: don't redraw (keeps your place)
  } catch {
    /* server offline — lists still work */
  }
}

/** Save / update a word. status "confirmed" (default) or "ai"; `replaces` = old Korean spelling when editing. */
export async function addCustomWord({ ko, en, note, alt, status = "confirmed", replaces, topics }) {
  const r = await fetch("/api/custom-words", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ko, en, note, alt, status, replaces, topics }),
  });
  const payload = await r.json();
  if (!r.ok) throw new Error(payload.error ?? "Could not save");
  rebuild(payload.words);
}

/** Mark an AI-suggested word as reviewed and correct (keeps it permanently). */
export async function confirmAiWord(ko) {
  const w = customWords.find((x) => x.ko === ko);
  if (w) await addCustomWord({ ...w, status: "confirmed" });
}

export const aiReviewCount = () => customWords.filter((w) => w.status === "ai").length;

export async function deleteCustomWord(ko) {
  const r = await fetch(`/api/custom-words?ko=${encodeURIComponent(ko)}`, { method: "DELETE" });
  if (r.ok) rebuild((await r.json()).words);
}

/** Short badge label for a list id: "wl5" -> "#5", "core" -> "core" */
export function listBadge(id) {
  const m = id.match(/^wl(\d+)(b?)$/);
  if (m) return `#${m[1]}${m[2]}`;
  if (id === "custom") return "mine";
  if (id === "ai") return "AI · unreviewed";
  if (id === "thanksgiving") return "feasts";
  if (id === "names") return "Bible names";
  return id;
}

// ---------- API helpers ----------
export async function fetchScripture(q) {
  return lookupScripture(q);
}

export async function machineTranslate(text, sourceLang, hints = [], { signal, speakerHints = [] } = {}) {
  let r;
  try {
    r = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, sourceLang, hints, speakerHints }),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("Couldn't reach the server (no connection?).");
  }
  const payload = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(payload.error ?? "AI unavailable"), { detail: payload.detail ?? "" });
  return payload;
}
