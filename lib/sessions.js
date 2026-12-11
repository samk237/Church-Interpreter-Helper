/**
 * The Sessions history: sorting, filtering and grouping (no DOM, so it's easy to test).
 * A session is { id, title, scripture, speaker, transcript, createdAt, updatedAt?, pins?, passages? }.
 */
import { formatReference, parseReferences } from "./reference.js";

export const SORTS = [
  ["newest", "Newest"],
  ["oldest", "Oldest"],
  ["used", "Last used"],
  ["title", "A–Z"],
];

export const createdOf = (s) => s.createdAt ?? 0;

/** When the session was last changed: a lookup, a pin or an edit. */
export function lastUsed(s) {
  let t = Math.max(s.updatedAt ?? 0, s.createdAt ?? 0);
  for (const m of s.transcript ?? []) if ((m.timestamp ?? 0) > t) t = m.timestamp;
  return t;
}

/** How many things you looked up in it. */
export const lookupCount = (s) => (s.transcript ?? []).filter((m) => m.role === "user").length;

/** "Pastor  Kim " and "pastor kim" are the same speaker. */
export const speakerKey = (name) => String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** The speakers you've had, most recent first: [{ key, name, count, last }]. The name is spelled as most recently typed. */
export function speakersOf(sessions) {
  const byKey = new Map();
  for (const s of sessions) {
    const key = speakerKey(s.speaker);
    if (!key) continue;
    const at = createdOf(s);
    const item = byKey.get(key) ?? { key, name: "", count: 0, last: -1 };
    item.count += 1;
    if (at >= item.last) {
      item.last = at;
      item.name = String(s.speaker).trim().replace(/\s+/g, " ");
    }
    byKey.set(key, item);
  }
  return [...byKey.values()].sort((a, b) => b.last - a.last || b.count - a.count);
}

/** The passage both ways, so "John" finds "요 15:1-11" and "요한복음" finds "John 15". */
export function passageLabels(scripture) {
  const parsed = parseReferences(String(scripture ?? ""));
  if (!parsed?.refs.length) return null;
  return { en: parsed.refs.map((r) => formatReference(r)).join("; "), ko: parsed.refs.map((r) => formatReference(r, "ko")).join("; ") };
}

const dateWords = (t) =>
  t ? [new Date(t).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }), new Date(t).toISOString().slice(0, 10)].join(" ") : "";

/**
 * Every search word must appear in the title, passage, speaker or date. `speaker` is a speakerKey, or a list of them
 * for one person typed several ways ("Pastor Park", "박은혜 목사"); "" = everyone.
 */
export function filterSessions(sessions, { query = "", speaker = "" } = {}) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  const speakers = new Set([speaker].flat().filter(Boolean));
  return sessions.filter((s) => {
    if (speakers.size && !speakers.has(speakerKey(s.speaker))) return false;
    if (!words.length) return true;
    const labels = passageLabels(s.scripture);
    const text = [s.title, s.scripture, labels?.en, labels?.ko, s.speaker, dateWords(createdOf(s))].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export function sortSessions(sessions, sort = "newest") {
  const list = [...sessions];
  if (sort === "title") return list.sort((a, b) => String(a.title ?? "").localeCompare(String(b.title ?? ""), "ko") || createdOf(b) - createdOf(a));
  const key = sort === "used" ? lastUsed : createdOf;
  const dir = sort === "oldest" ? 1 : -1;
  return list.sort((a, b) => dir * (key(a) - key(b)));
}

/** Month headings for a sorted list: [{ label: "December 2026", items }]. Sorted by title, it's one group with no heading. */
export function groupByMonth(sorted, sort = "newest") {
  if (sort === "title") return sorted.length ? [{ label: "", items: sorted }] : [];
  const key = sort === "used" ? lastUsed : createdOf;
  const groups = [];
  for (const s of sorted) {
    const t = key(s);
    const label = t ? new Date(t).toLocaleDateString("en-US", { month: "long", year: "numeric" }) : "No date";
    if (groups.at(-1)?.label === label) groups.at(-1).items.push(s);
    else groups.push({ label, items: [s] });
  }
  return groups;
}
