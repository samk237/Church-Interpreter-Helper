/**
 * Pastors and other speakers: profiles made from your past sermon videos (the synced "speakers" collection,
 * filled by a script on the Mac) joined with the speakers you type in sessions. No DOM, so it's easy to test.
 *
 * A profile is { id, name, ko, aliases, sermons, words: [Korean], phrases: [{ ko, en }] }:
 *   words    glossary words they use far more than other speakers (shown with your glossary's English)
 *   phrases  things they keep saying that aren't in your glossary, with the English you said live
 * Profiles and your sessions are personal data: they live in your synced data, never in the repo.
 */
import { compactKorean, stripParticle } from "./korean.js";
import { speakerKey, speakersOf } from "./sessions.js";

/** Every name a profile goes by: "Pastor Park", "박은혜 목사", "Pastor Grace Park". */
export const namesOf = (p) => [p?.name, p?.ko, ...(p?.aliases ?? [])].filter(Boolean);

/** The profile for a name typed in a session, if there is one. */
export function profileFor(name, profiles = []) {
  const key = speakerKey(name);
  if (!key) return null;
  return profiles.find((p) => namesOf(p).some((n) => speakerKey(n) === key)) ?? null;
}

/**
 * Everyone for the speaker menus: speakers from your sessions first (most recent first, joined with their
 * profile), then pastors from your videos you haven't had a session with yet (most sermons first).
 * [{ key, name, profile, count, last, keys: [speakerKey…] }] — `keys` are all the spellings that mean this speaker.
 */
export function allSpeakers(sessions = [], profiles = []) {
  const out = [];
  for (const sp of speakersOf(sessions)) {
    const profile = profileFor(sp.name, profiles);
    const same = profile && out.find((o) => o.profile === profile);
    if (same) {
      // "Pastor Park" and "박은혜 목사" are one person
      same.count += sp.count;
      if (!same.keys.includes(sp.key)) same.keys.push(sp.key);
      continue;
    }
    const keys = [...new Set([sp.key, ...namesOf(profile).map(speakerKey)])];
    out.push({ key: profile?.id ?? sp.key, name: sp.name, profile, count: sp.count, last: sp.last, keys });
  }
  const unused = profiles.filter((p) => !out.some((o) => o.profile === p)).sort((a, b) => (b.sermons ?? 0) - (a.sermons ?? 0) || String(a.name).localeCompare(String(b.name), "ko"));
  for (const p of unused) out.push({ key: p.id, name: p.name, profile: p, count: 0, last: -1, keys: namesOf(p).map(speakerKey) });
  return out;
}

/** "Pastor Park · 박은혜 목사" for the menus (just the name when there's no other spelling to show). */
export function speakerLabel(sp) {
  const ko = sp.profile?.ko;
  return ko && speakerKey(ko) !== speakerKey(sp.name) ? `${sp.name} · ${ko}` : sp.name;
}

/** The glossary entry for this text, typed or pinned (with a particle or not), reviewed or not. */
function lookupEntry(glossary, text) {
  const t = String(text ?? "").trim();
  if (!t || t.length > 30) return null;
  return glossary.get(t) ?? glossary.get(stripParticle(compactKorean(t)));
}
/** A glossary word for this text. Unreviewed AI words don't count. */
function glossaryWord(glossary, text) {
  const e = lookupEntry(glossary, text);
  return e && !e.ai ? e : null;
}
/**
 * A pastor's phrase is in the Glossary's "needs review" list until you check it (data/sermons/speakers.mjs puts it there).
 * Still waiting: it's a "what you said live" card and an AI hint. Confirmed: it's a glossary word. Rejected (✗): it's gone.
 */
const awaitingReview = (glossary, ko) => Boolean(lookupEntry(glossary, ko)?.ai);

/**
 * A speaker's flashcard deck:
 *   1. the glossary words you looked up or pinned in their sessions (so each session adds to it, and a new speaker gets one)
 *   2. their profile's glossary words
 *   3. their phrases still waiting for your review (`live`: the English you said live). Once you confirm one it moves up
 *      to 1–2 with your glossary's English; once you reject it, it's gone.
 * `hidden` = Korean words you took out of this deck (×). Returns { entries, live: [{ ko, en }] }.
 */
export function deckFor(speaker, { sessions = [], glossary, hidden = [] }) {
  const hide = new Set(hidden.map(compactKorean));
  const keys = new Set(speaker?.keys ?? []);
  const entries = [];
  const seen = new Set();
  const add = (e) => {
    if (!e || seen.has(e.id) || hide.has(e.id)) return;
    seen.add(e.id);
    entries.push(e);
  };
  for (const s of sessions) {
    if (!keys.has(speakerKey(s.speaker))) continue;
    for (const m of s.transcript ?? []) if (m.role === "user") add(glossaryWord(glossary, m.text));
    for (const p of s.pins ?? []) add(glossaryWord(glossary, p.ko));
  }
  for (const ko of speaker?.profile?.words ?? []) add(glossaryWord(glossary, ko));
  const live = [];
  for (const p of speaker?.profile?.phrases ?? []) {
    const e = glossaryWord(glossary, p.ko);
    if (e) add(e);
    else if (awaitingReview(glossary, p.ko) && !hide.has(compactKorean(p.ko))) live.push({ ko: p.ko, en: p.en });
  }
  return { entries, live };
}

/**
 * Extra hints for the AI: the speaker's own phrases in this text that are still waiting for your review (confirmed ones
 * are glossary words, already sent as hints; rejected ones aren't sent). "영적 문제를 진단하는" → [{ ko: "영적 문제", en: "spiritual problems" }].
 */
export function speakerHints(text, profile, glossary) {
  const compact = compactKorean(text);
  if (!compact) return [];
  const found = (profile?.phrases ?? []).filter((p) => awaitingReview(glossary, p.ko) && compact.includes(compactKorean(p.ko)));
  // "상담" inside "상담사" adds nothing: keep the longer one
  return found
    .filter((p) => !found.some((o) => o !== p && compactKorean(o.ko).length > compactKorean(p.ko).length && compactKorean(o.ko).includes(compactKorean(p.ko))))
    .slice(0, 10)
    .map((p) => ({ ko: p.ko, en: p.en }));
}
