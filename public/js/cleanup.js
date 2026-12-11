// Clean-up report (Glossary → Clean-up report): what to tidy after a few services. Run it whenever you like;
// once a week works well. Nothing here changes on its own: every fix is a button you press, and × on any item
// means "no / not needed" and hides it for good (Show hidden items brings them all back).
import { compactKorean, containsHangul, editDistance, toJamo } from "/lib/korean.js";
import {
  aiReviewCount,
  confirmAiWord,
  deleteCustomWord,
  getCustomWords,
  getGlossary,
  listBadge,
  myTopics,
  placeInTopic,
  saveMyTopic,
  suggestTopicsFor,
  unsortedWords,
} from "./state.js";
import { getAll, getItem, setItem } from "./sync.js";
import { closeOnOutsideTap, h } from "./dom.js";

const $ = (id) => document.getElementById(id);
const DAY = 864e5;
const WEEK = 7 * DAY;
const SHOW = 12; // rows per section before "Show N more"

const prefs = () => ({ lastRun: 0, dismissed: [], ...getItem("prefs", "cleanup") });
const savePrefs = (p) => setItem("prefs", "cleanup", p);

/** Did you say "no" (×) to this item? Keys: look:…, sort:…, typo:…, dupe:…, miss:…, stale:… */
export const isHidden = (key) => prefs().dismissed.includes(key);
function hide(keys) {
  const p = prefs();
  savePrefs({ ...p, dismissed: [...new Set([...p.dismissed, ...keys])].slice(-1000) });
}

/** A week or more since the last report, and there's something to look at. */
export function cleanupDue() {
  const p = prefs();
  if (Date.now() - p.lastRun < WEEK) return false;
  return aiReviewCount() > 0 || unsortedWords().some((e) => !p.dismissed.includes(`sort:${e.id}`)) || missedLookups(p.lastRun, p.dismissed).length > 0;
}

const ago = (ms) => {
  const days = Math.floor((Date.now() - ms) / DAY);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
};

// ---------------------------------------------------------------------------
// What to report
// ---------------------------------------------------------------------------
/** Words you looked up in recent services that aren't in your lists (and weren't saved as AI words). */
function missedLookups(since, dismissed) {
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
      const key = `look:${compactKorean(q)}`;
      if (dismissed.includes(key)) continue;
      const hit = seen.get(key) ?? { key, ko: containsHangul(q) ? q : "", en: containsHangul(q) ? "" : q, query: q, ai: "", count: 0 };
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
      const hideKey = `typo:${w.ko}>${e.ko}`;
      if (editDistance(jamo, e.jamo) === 1 && !dismissed.includes(hideKey)) {
        out.push({ key: hideKey, word: w, other: e });
        break;
      }
    }
  }
  return out;
}

/** Words you added that a list already has, with the same meaning. */
function repeats(dismissed) {
  const g = getGlossary();
  return getCustomWords()
    .filter((w) => w.status !== "ai")
    .map((w) => ({ key: `dupe:${w.ko}`, w, e: g.get(w.ko) }))
    .filter(({ key, w, e }) => !dismissed.includes(key) && e && e.senses.some((s) => s.lists.some((l) => l !== "custom") && s.lists.includes("custom") && s.en.toLowerCase() === w.en.trim().toLowerCase()));
}

/** Words in your own topics that no longer exist (you deleted or renamed them). */
function staleTopicWords(dismissed) {
  const g = getGlossary();
  return myTopics()
    .map((t) => ({ t, missing: (t.words ?? []).filter((ko) => !g.get(ko) && !dismissed.includes(`stale:${t.id}:${ko}`)) }))
    .filter((x) => x.missing.length);
}

function keepMissing(dismissed) {
  const progress = getAll("progress");
  const g = getGlossary();
  return g.entries.filter((e) => {
    const p = progress[`w:${e.id}`];
    return !e.ai && p?.wrong >= 2 && (p.box ?? 0) < 3 && !dismissed.includes(`miss:${e.id}`);
  });
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------
export function openCleanup({ showFilter, addWord, onClose }) {
  const dialog = $("cleanupDialog");
  const card = $("cleanupCard");
  const before = prefs();
  savePrefs({ ...before, lastRun: Date.now() });
  $("cleanupBtn").classList.remove("due");
  $("glossaryMoreBtn")?.classList.remove("due");
  const expanded = new Set(); // sections showing every row
  let body = null;

  const go = (fn) => () => {
    dialog.close();
    fn();
  };
  // Re-draw after a change, keeping your place in the list.
  const redraw = () => {
    const top = body?.scrollTop ?? 0;
    render();
    body.scrollTop = top;
  };
  const busy = (fn) => async (ev) => {
    const row = ev.currentTarget.closest("li");
    row?.querySelectorAll("button").forEach((b) => (b.disabled = true));
    try {
      await fn();
    } catch (error) {
      alert(error.message);
    }
    redraw();
  };
  /** × = "no / not needed": hides the item for good. */
  const noBtn = (key, title) =>
    h(
      "button",
      {
        class: "cu-x",
        type: "button",
        title,
        "aria-label": title,
        onclick: () => {
          hide([key]);
          redraw();
        },
      },
      "×"
    );
  const btn = (label, onclick, extra = {}) => h("button", { class: "ghost-btn small", type: "button", onclick, ...extra }, label);

  function render() {
    const p = prefs();
    const d = p.dismissed;
    const ai = getCustomWords()
      .filter((w) => w.status === "ai")
      .sort((a, b) => String(a.addedAt).localeCompare(String(b.addedAt)));
    const unsorted = unsortedWords().filter((e) => !d.includes(`sort:${e.id}`));
    const missed = missedLookups(before.lastRun, d);
    const typos = possibleTypos(d);
    const dupes = repeats(d);
    const stale = staleTopicWords(d);
    const missing = keepMissing(d);

    const sections = [];
    /** One section. rows: [{ key?, li }]; keys of rows that × can hide feed "Hide all". */
    const section = ({ id, title, intro, rows, actions, hideAll }) => {
      const open = expanded.has(id) || rows.length <= SHOW;
      const keys = rows.map((r) => r.key).filter(Boolean);
      sections.push(
        h(
          "section",
          { class: "cu-section" },
          h("h3", {}, h("span", {}, title), h("span", { class: "cu-count" }, String(rows.length))),
          intro ? h("p", { class: "muted small" }, intro) : null,
          h(
            "ul",
            { class: "cu-list" },
            ...rows.slice(0, open ? rows.length : SHOW).map((r) => r.li),
            open
              ? null
              : h(
                  "li",
                  { class: "cu-more" },
                  h(
                    "button",
                    {
                      class: "link-btn",
                      type: "button",
                      onclick: () => {
                        expanded.add(id);
                        redraw();
                      },
                    },
                    `Show ${rows.length - SHOW} more`
                  )
                )
          ),
          actions || (hideAll && keys.length > 1)
            ? h(
                "div",
                { class: "row-actions" },
                ...[actions].flat().filter(Boolean),
                hideAll && keys.length > 1
                  ? h(
                      "button",
                      {
                        class: "link-btn cu-hide-all",
                        type: "button",
                        title: hideAll,
                        onclick: () => {
                          hide(keys);
                          redraw();
                        },
                      },
                      `× Hide all ${keys.length}`
                    )
                  : null
              )
            : null
        )
      );
    };
    const li = (main, ...buttons) => h("li", {}, h("span", { class: "cu-main" }, ...main), h("span", { class: "cu-btns" }, ...buttons.filter(Boolean)));
    const word = (ko, en) => [h("b", {}, ko), en ? h("span", { class: "muted" }, ` ${en}`) : null];

    if (missed.length) {
      section({
        id: "missed",
        title: "Looked up, but not in your lists",
        intro: "From your last few services. Add the ones you'll need again; × the rest (often the AI was just wrong).",
        hideAll: "None of these are needed: hide them all",
        rows: missed.map((m) => ({
          key: m.key,
          li: li(
            [h("b", {}, m.query), m.ai ? h("span", { class: "muted" }, ` AI said: ${m.ai}`) : null, m.count > 1 ? h("span", { class: "muted small" }, ` · ×${m.count}`) : null],
            btn("Add", go(() => addWord(m.ko || m.ai, m.ko ? m.ai : m.en))),
            noBtn(m.key, `Not needed: hide “${m.query}”`)
          ),
        })),
      });
    }
    if (ai.length) {
      section({
        id: "ai",
        title: "AI words waiting for review",
        intro: `The oldest was saved ${ago(Date.parse(ai[0].addedAt) || Date.now())}. ✓ keeps one, ✗ deletes it. They stay out of your flashcards until you keep them.`,
        rows: ai.map((w) => ({
          li: li(
            word(w.ko, w.en),
            h("button", { class: "ghost-btn small grade-easy cu-icon", type: "button", title: `Correct: keep “${w.ko}”`, "aria-label": `Keep ${w.ko}`, onclick: busy(() => confirmAiWord(w.ko)) }, "✓"),
            h("button", { class: "ghost-btn small grade-again cu-icon", type: "button", title: `Wrong: delete “${w.ko}”`, "aria-label": `Delete ${w.ko}`, onclick: busy(() => deleteCustomWord(w.ko)) }, "✗")
          ),
        })),
        actions: btn("Edit them in the Glossary", go(() => showFilter("ai"))),
      });
    }
    if (unsorted.length) {
      section({
        id: "unsorted",
        title: "Not in a flashcard topic yet",
        intro: "Tap a suggested topic to place the word, or × to leave it without one.",
        hideAll: "Leave them all without a topic",
        rows: unsorted.map((e) => {
          const best = suggestTopicsFor(e)[0];
          const chip = best
            ? h(
                "button",
                { class: "sort-chip", type: "button", title: `Put ${e.ko} in ${best.title}`, onclick: busy(() => placeInTopic(e, best.id)) },
                h("span", { class: "sort-plus", "aria-hidden": "true" }, "＋"),
                ` ${best.title} `,
                h("span", { class: "sort-like" }, `like ${best.like}`)
              )
            : null;
          return {
            key: `sort:${e.id}`,
            li: li([...word(e.ko, e.en), chip ? h("div", { class: "cu-sub" }, chip) : null], noBtn(`sort:${e.id}`, `Leave “${e.ko}” without a topic`)),
          };
        }),
        actions: btn("Choose topics in the Glossary", go(() => showFilter("topic:unsorted"))),
      });
    }
    if (typos.length) {
      section({
        id: "typos",
        title: "Possible typos",
        intro: "One of your words is one letter away from a word you already have. × if both are right.",
        rows: typos.map(({ key, word: w, other }) => ({
          key,
          li: li(
            [h("b", {}, w.ko), h("span", { class: "muted" }, ` (${w.en}) vs `), h("b", {}, other.ko), h("span", { class: "muted" }, ` (${other.en})`)],
            btn(
              "Delete mine",
              busy(async () => {
                if (confirm(`Delete your word “${w.ko}”? “${other.ko}” stays.`)) await deleteCustomWord(w.ko);
              }),
              { title: `Delete your word “${w.ko}”` }
            ),
            noBtn(key, "Both are right: don't ask again")
          ),
        })),
      });
    }
    if (dupes.length) {
      section({
        id: "dupes",
        title: "Already in a list",
        intro: "You added these, but a word list already has them with the same meaning. Deleting yours changes nothing you'd see.",
        hideAll: "Keep them all",
        rows: dupes.map(({ key, w, e }) => ({
          key,
          li: li(
            word(w.ko, `${w.en} · also in ${e.lists.filter((l) => l !== "custom").map(listBadge).join(", ")}`),
            btn("Delete mine", busy(() => deleteCustomWord(w.ko))),
            noBtn(key, `Keep my “${w.ko}”`)
          ),
        })),
      });
    }
    if (missing.length) {
      section({
        id: "missing",
        title: "Words you keep missing",
        intro: "Missed at least twice in Flashcards and not learned yet. They're in the Needs review deck.",
        hideAll: "Hide them all",
        rows: missing.map((e) => ({ key: `miss:${e.id}`, li: li(word(e.ko, e.en), noBtn(`miss:${e.id}`, `Hide “${e.ko}” here`)) })),
        actions: h(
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
        ),
      });
    }
    if (stale.length) {
      section({
        id: "stale",
        title: "Topics with deleted words",
        intro: "Your topics still list words that are no longer in your glossary.",
        rows: stale.map(({ t, missing: m }) => {
          const keys = m.map((ko) => `stale:${t.id}:${ko}`);
          return {
            li: li(
              [h("b", {}, t.title), h("span", { class: "muted" }, `: ${m.join(", ")}`)],
              h(
                "button",
                {
                  class: "cu-x",
                  type: "button",
                  title: "Leave them in the topic",
                  "aria-label": `Leave them in ${t.title}`,
                  onclick: () => {
                    hide(keys);
                    redraw();
                  },
                },
                "×"
              )
            ),
          };
        }),
        actions: btn("Remove them from the topics", () => {
          for (const { t, missing: m } of stale) saveMyTopic({ ...t, words: t.words.filter((ko) => !m.includes(ko)) });
          redraw();
        }),
      });
    }

    const hiddenCount = p.dismissed.length;
    body = h(
      "div",
      { class: "cu-body", tabindex: "-1", autofocus: true }, // opening focuses the list, not the × (no ring)
      ...(sections.length ? sections : [h("p", { class: "cu-clean" }, "✓ All tidy. Nothing to fix right now.")]),
      h(
        "footer",
        { class: "cu-footer" },
        hiddenCount
          ? h(
              "button",
              {
                class: "link-btn",
                type: "button",
                title: "Bring back everything you hid with ×",
                onclick: () => {
                  savePrefs({ ...prefs(), dismissed: [] });
                  redraw();
                },
              },
              `Show ${hiddenCount} hidden item${hiddenCount === 1 ? "" : "s"}`
            )
          : h("span"),
        h("button", { class: "ghost-btn", type: "button", onclick: () => dialog.close() }, "Done")
      )
    );
    card.replaceChildren(
      h(
        "header",
        { class: "cu-head" },
        h(
          "div",
          {},
          h("h2", {}, "Clean-up report"),
          h("p", { class: "muted small" }, before.lastRun ? `Last run ${ago(before.lastRun)}. × means no: it won't come back.` : "Once a week, after 2–3 services, works well. × means no: it won't come back.")
        ),
        h("button", { class: "cu-close", type: "button", title: "Close", "aria-label": "Close the clean-up report", onclick: () => dialog.close() }, "×")
      ),
      body
    );
  }

  render();
  closeOnOutsideTap(dialog); // tap outside the report to close it
  dialog.onclose = () => onClose?.(); // e.g. the Glossary's "need a topic" line
  dialog.showModal();
  body.scrollTop = 0;
}
