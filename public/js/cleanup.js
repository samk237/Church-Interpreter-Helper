// Clean-up report (Glossary → Clean-up report): what to tidy after a few services. Run it whenever you like;
// once a week works well. Nothing here changes on its own: every fix is a button you press.
import { compactKorean, containsHangul, editDistance, toJamo } from "/lib/korean.js";
import { aiReviewCount, deleteCustomWord, getCustomWords, getGlossary, listBadge, myTopics, saveMyTopic, unsortedWords } from "./state.js";
import { getAll, getItem, setItem } from "./sync.js";
import { h } from "./dom.js";

const $ = (id) => document.getElementById(id);
const DAY = 864e5;
const WEEK = 7 * DAY;
const SHOW = 12; // rows per section before "and N more"

const prefs = () => ({ lastRun: 0, dismissed: [], ...getItem("prefs", "cleanup") });
const savePrefs = (p) => setItem("prefs", "cleanup", p);

/** A week or more since the last report, and there's something to look at. */
export function cleanupDue() {
  const { lastRun } = prefs();
  return Date.now() - lastRun >= WEEK && (aiReviewCount() > 0 || unsortedWords().length > 0);
}

const ago = (ms) => {
  const days = Math.floor((Date.now() - ms) / DAY);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
};

// ---------------------------------------------------------------------------
// What to report
// ---------------------------------------------------------------------------
/** Words you looked up in recent services that aren't in your lists (and weren't saved as AI words). */
function missedLookups(since) {
  const g = getGlossary();
  const sessions = Object.values(getAll("sessions")).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  const recent = sessions.filter((s, i) => i < 3 || (s.createdAt ?? 0) >= since);
  const seen = new Map();
  for (const s of recent) {
    for (const m of s.transcript ?? []) {
      const d = m.data;
      if (d?.type !== "lookup" || d.exact?.length || d.found?.length || d.number || d.sentence || d.long) continue;
      const q = String(d.query ?? "").trim();
      if (!q || q.length > 40 || g.get(q)) continue;
      const key = compactKorean(q);
      const hit = seen.get(key) ?? { ko: containsHangul(q) ? q : "", en: containsHangul(q) ? "" : q, query: q, ai: "", count: 0, where: s.title };
      hit.count += 1;
      if (d.mt?.text && !hit.ai) hit.ai = d.mt.text;
      seen.set(key, hit);
    }
  }
  return [...seen.values()].sort((a, b) => b.count - a.count);
}

/** Your words that are one letter away from another word in your lists (맹새 vs 맹세). */
function possibleTypos(dismissed) {
  const g = getGlossary();
  const others = g.entries.filter((e) => !e.ai && e.id.length >= 2);
  const out = [];
  for (const w of getCustomWords()) {
    if (w.status === "ai") continue;
    const mine = g.get(w.ko);
    if (!mine || mine.lists.some((l) => l !== "custom")) continue; // it's a list word too (see "repeats")
    const key = compactKorean(w.ko);
    if (key.length < 2) continue;
    const jamo = toJamo(key);
    for (const e of others) {
      if (e === mine || e.id.includes(key) || key.includes(e.id) || Math.abs(e.id.length - key.length) > 1) continue;
      if (editDistance(jamo, e.jamo) === 1 && !dismissed.includes(`typo:${w.ko}>${e.ko}`)) {
        out.push({ word: w, other: e });
        break;
      }
    }
  }
  return out;
}

/** Words you added that a list already has, with the same meaning. */
function repeats() {
  const g = getGlossary();
  return getCustomWords()
    .filter((w) => w.status !== "ai")
    .map((w) => ({ w, e: g.get(w.ko) }))
    .filter(({ w, e }) => e && e.senses.some((s) => s.lists.some((l) => l !== "custom") && s.lists.includes("custom") && s.en.toLowerCase() === w.en.trim().toLowerCase()));
}

/** Words in your own topics that no longer exist (you deleted or renamed them). */
function staleTopicWords() {
  const g = getGlossary();
  return myTopics()
    .map((t) => ({ t, missing: (t.words ?? []).filter((ko) => !g.get(ko)) }))
    .filter((x) => x.missing.length);
}

function keepMissing() {
  const progress = getAll("progress");
  const g = getGlossary();
  return g.entries.filter((e) => {
    const p = progress[`w:${e.id}`];
    return !e.ai && p?.wrong >= 2 && (p.box ?? 0) < 3;
  });
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------
export function openCleanup({ showFilter, addWord }) {
  const dialog = $("cleanupDialog");
  const card = $("cleanupCard");
  const before = prefs();
  savePrefs({ ...before, lastRun: Date.now() });
  $("cleanupBtn").classList.remove("due");

  const go = (fn) => () => {
    dialog.close();
    fn();
  };

  function render() {
    const p = prefs();
    const ai = getCustomWords()
      .filter((w) => w.status === "ai")
      .sort((a, b) => String(a.addedAt).localeCompare(String(b.addedAt)));
    const unsorted = unsortedWords();
    const missed = missedLookups(before.lastRun);
    const typos = possibleTypos(p.dismissed);
    const dupes = repeats();
    const stale = staleTopicWords();
    const missing = keepMissing();

    const sections = [];
    const section = (title, count, intro, rows, actions) =>
      sections.push(
        h(
          "section",
          { class: "cu-section" },
          h("h3", {}, title, h("span", { class: "cu-count" }, String(count))),
          intro ? h("p", { class: "muted small" }, intro) : null,
          rows?.length ? h("ul", { class: "cu-list" }, ...rows.slice(0, SHOW), rows.length > SHOW ? h("li", { class: "muted small" }, `and ${rows.length - SHOW} more`) : null) : null,
          actions ? h("div", { class: "row-actions" }, ...[actions].flat().filter(Boolean)) : null
        )
      );

    if (missed.length) {
      section(
        "Looked up, but not in your lists",
        missed.length,
        "From your last few services. Add the ones you'll need again.",
        missed.map((m) =>
          h(
            "li",
            {},
            h("span", { class: "cu-main" }, h("b", {}, m.query), m.ai ? h("span", { class: "muted" }, ` AI said: ${m.ai}`) : null, m.count > 1 ? h("span", { class: "muted small" }, ` · ×${m.count}`) : null),
            h("button", { class: "ghost-btn small", type: "button", onclick: go(() => addWord(m.ko || m.ai, m.ko ? m.ai : m.en)) }, "Add")
          )
        )
      );
    }
    if (ai.length) {
      section(
        "AI words waiting for review",
        ai.length,
        `The oldest was saved ${ago(Date.parse(ai[0].addedAt) || Date.now())}. They stay out of your flashcards until you confirm them.`,
        ai.map((w) => h("li", {}, h("span", { class: "cu-main" }, h("b", {}, w.ko), h("span", { class: "muted" }, ` ${w.en}`)))),
        h("button", { class: "pill-btn small", type: "button", onclick: go(() => showFilter("ai")) }, "Review them")
      );
    }
    if (unsorted.length) {
      section(
        "Not in a flashcard topic yet",
        unsorted.length,
        "Most get a suggested topic. Tap one to place the word.",
        unsorted.map((e) => h("li", {}, h("span", { class: "cu-main" }, h("b", {}, e.ko), h("span", { class: "muted" }, ` ${e.en}`)))),
        h("button", { class: "pill-btn small", type: "button", onclick: go(() => showFilter("topic:unsorted")) }, "Sort them")
      );
    }
    if (typos.length) {
      section(
        "Possible typos",
        typos.length,
        "One of your words is one letter away from a word you already have.",
        typos.map(({ word, other }) =>
          h(
            "li",
            {},
            h("span", { class: "cu-main" }, h("b", {}, word.ko), h("span", { class: "muted" }, ` (${word.en}) vs `), h("b", {}, other.ko), h("span", { class: "muted" }, ` (${other.en})`)),
            h(
              "button",
              {
                class: "ghost-btn small",
                type: "button",
                title: `Delete your word “${word.ko}”`,
                onclick: async () => {
                  if (confirm(`Delete your word “${word.ko}”? “${other.ko}” stays.`)) {
                    await deleteCustomWord(word.ko);
                    render();
                  }
                },
              },
              "Delete mine"
            ),
            h(
              "button",
              {
                class: "ghost-btn small",
                type: "button",
                title: "They're different words: don't ask again",
                onclick: () => {
                  const q = prefs();
                  savePrefs({ ...q, dismissed: [...q.dismissed, `typo:${word.ko}>${other.ko}`].slice(-300) });
                  render();
                },
              },
              "Both are right"
            )
          )
        )
      );
    }
    if (dupes.length) {
      section(
        "Already in a list",
        dupes.length,
        "You added these, but a word list already has them with the same meaning. Deleting yours changes nothing you'd see.",
        dupes.map(({ w, e }) =>
          h(
            "li",
            {},
            h("span", { class: "cu-main" }, h("b", {}, w.ko), h("span", { class: "muted" }, ` ${w.en} · also in ${e.lists.filter((l) => l !== "custom").map(listBadge).join(", ")}`)),
            h(
              "button",
              {
                class: "ghost-btn small",
                type: "button",
                onclick: async () => {
                  await deleteCustomWord(w.ko);
                  render();
                },
              },
              "Delete mine"
            )
          )
        )
      );
    }
    if (missing.length) {
      section(
        "Words you keep missing",
        missing.length,
        "Missed at least twice in Flashcards and not learned yet. They're in the Needs review deck.",
        missing.map((e) => h("li", {}, h("span", { class: "cu-main" }, h("b", {}, e.ko), h("span", { class: "muted" }, ` ${e.en}`)))),
        h(
          "button",
          {
            class: "pill-btn small",
            type: "button",
            onclick: go(() => {
              const s = $("deckSelect");
              s.value = "review";
              s.dispatchEvent(new Event("change"));
              document.querySelector('.tab[data-view="study"]').click();
            }),
          },
          "Study them"
        )
      );
    }
    if (stale.length) {
      const n = stale.reduce((a, x) => a + x.missing.length, 0);
      section(
        "Topics with deleted words",
        n,
        "Your topics still list words that are no longer in your glossary.",
        stale.map(({ t, missing: m }) => h("li", {}, h("span", { class: "cu-main" }, h("b", {}, t.title), h("span", { class: "muted" }, `: ${m.join(", ")}`)))),
        h(
          "button",
          {
            class: "ghost-btn small",
            type: "button",
            onclick: () => {
              const g = getGlossary();
              for (const { t } of stale) saveMyTopic({ ...t, words: t.words.filter((ko) => g.get(ko)) });
              render();
            },
          },
          "Remove them from the topics"
        )
      );
    }

    card.replaceChildren(
      h(
        "header",
        {},
        h("h2", {}, "Clean-up report"),
        h("p", { class: "muted small" }, before.lastRun ? `Last run ${ago(before.lastRun)}. Once a week (after 2–3 services) works well.` : "Run it every week or so, after 2–3 services.")
      ),
      ...(sections.length ? sections : [h("p", { class: "cu-clean" }, "✓ All tidy. Nothing to fix right now.")]),
      h("menu", { class: "modal-actions" }, h("button", { class: "ghost-btn", type: "button", onclick: () => dialog.close() }, "Close"))
    );
  }

  render();
  dialog.showModal();
  card.scrollTop = 0;
}
