import {
  addCustomWord,
  aiReviewCount,
  confirmAiWord,
  deleteCustomWord,
  getGlossary,
  listBadge,
  myTopics,
  ownWord,
  placeInTopic,
  setWordTopic,
  suggestTopicsFor,
  topicIdsOf,
  topics,
  topicTitle,
  unsortedWords,
  wordLists,
} from "./state.js";
import { download, h, initMenu } from "./dom.js";
import { openTopicEditor } from "./topic-editor.js";
import { cleanupDue, isHidden, openCleanup } from "./cleanup.js";

const $ = (id) => document.getElementById(id);
const RENDER_LIMIT = 400;
const narrow = matchMedia("(max-width: 640px)");
const aiTopics = new Map(); // ko -> topic id the AI suggested (this visit only)
let sortStatus = null; // "✓ 중보기도자 → Worship…" after you place a word
let askingAi = false;

/** Show a filter ("ai", "topic:unsorted", …) from the top. */
export function showGlossaryFilter(value) {
  const filter = $("glossaryListFilter");
  filter.value = value;
  $("glossarySearch").value = "";
  renderGlossary();
  $("view-glossary").scrollTop = 0;
}

export function initGlossaryView() {
  initMenu($("glossaryMore"));
  const filter = $("glossaryListFilter");
  const fillFilter = () => {
    const keep = filter.value;
    const groups = [
      h("option", { value: "all" }, "All words"),
      h("option", { value: "ai", id: "aiFilterOption" }, "🤖 AI — needs review"),
      myTopics().length ? h("optgroup", { label: "My topics" }, ...myTopics().map((t) => h("option", { value: `topic:${t.id}` }, t.title))) : null,
      h("optgroup", { label: "Topics" }, ...topics.map((t) => h("option", { value: `topic:${t.id}` }, t.title)), h("option", { value: "topic:unsorted" }, "Not sorted yet")),
      h("optgroup", { label: "Original word lists" }, ...wordLists.map((l) => h("option", { value: l.id }, l.title)), h("option", { value: "custom" }, "My added words")),
    ];
    filter.replaceChildren(...groups.filter(Boolean));
    filter.value = [...filter.options].some((o) => o.value === keep) ? keep : "all";
  };
  fillFilter();
  document.addEventListener("topics-changed", () => {
    fillFilter();
    renderGlossary();
  });
  topics.forEach((t) => $("addWordTopic").append(h("option", { value: t.id }, t.title)));

  // A new search or filter starts at the top of the results.
  const showFromTop = () => {
    renderGlossary();
    $("view-glossary").scrollTop = 0;
  };
  // A thin rule under the search bar once the list scrolls beneath it.
  const view = $("view-glossary");
  const controls = view.querySelector(".glossary-controls");
  view.addEventListener("scroll", () => controls.classList.toggle("stuck", view.scrollTop > 4), { passive: true });
  let t;
  $("glossarySearch").addEventListener("input", () => {
    clearTimeout(t);
    t = setTimeout(showFromTop, 80);
  });
  filter.addEventListener("change", showFromTop);
  $("glossaryStarred").addEventListener("change", showFromTop);

  $("addWordForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const fd = new FormData(form);
    try {
      await addCustomWord({ ko: fd.get("ko"), en: fd.get("en"), note: fd.get("note"), topics: fd.get("topic") ? [fd.get("topic")] : [] });
      form.reset();
      $("glossarySearch").value = fd.get("ko");
      renderGlossary();
    } catch (error) {
      alert(error.message);
    }
  });

  $("downloadCsvBtn").addEventListener("click", () => {
    const rows = [["Korean", "English", "Notes", "Lists", "Starred"]];
    for (const e of getGlossary().entries) {
      rows.push([
        e.ko + (e.alts.length ? ` (${e.alts.join(", ")})` : ""),
        e.en,
        [...new Set(e.senses.map((s) => s.note).filter(Boolean))].join(" "),
        e.lists.join(" "),
        e.star ? "★" : "",
      ]);
    }
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    download("interpreter-glossary.csv", "﻿" + csv, "text/csv");
  });
  $("printGlossaryBtn").addEventListener("click", () => window.print());
  $("glossaryNewTopicBtn").addEventListener("click", () => openTopicEditor(null));
  $("cleanupBtn").addEventListener("click", () =>
    openCleanup({
      showFilter: showGlossaryFilter,
      onClose: renderGlossary,
      addWord: (ko, en) => {
        const box = $("addWordBox");
        box.open = true;
        const form = $("addWordForm");
        form.elements.ko.value = ko;
        form.elements.en.value = en ?? "";
        box.scrollIntoView({ block: "center" });
        form.elements[en ? "note" : "en"].focus();
      },
    })
  );
  renderGlossary();
}

export function renderGlossary() {
  const g = getGlossary();
  const filter = $("glossaryListFilter").value || "all";
  const topic = filter.startsWith("topic:") ? filter.slice(6) : null;
  let results = g.search($("glossarySearch").value, { list: topic ? "all" : filter, starredOnly: $("glossaryStarred").checked });
  if (topic === "unsorted") results = results.filter((e) => !e.ai && !topicIdsOf(e).length);
  else if (topic) results = results.filter((e) => topicIdsOf(e).includes(topic));
  const opt = document.getElementById("aiFilterOption");
  if (opt) opt.textContent = `🤖 AI — needs review (${aiReviewCount()})`;
  results.sort((a, b) => (b.ai - a.ai) || a.ko.localeCompare(b.ko, "ko")); // unreviewed AI words first
  $("glossaryCount").textContent = narrow.matches ? `${results.length} of ${g.size}` : `${results.length} of ${g.size} words`;
  renderSortBanner(filter);
  $("cleanupBtn").classList.toggle("due", cleanupDue());
  $("glossaryMoreBtn").classList.toggle("due", cleanupDue()); // so you see it without opening the menu

  const table = $("glossaryTable");
  table.innerHTML = "";
  for (const e of results.slice(0, RENDER_LIMIT)) {
    table.append(
      h(
        "div",
        { class: e.ai ? "g-row ai" : "g-row" },
        h("div", { class: "g-ko" }, e.ko, e.star ? h("span", { class: "star" }, " ★") : null, e.alts.length ? h("div", { class: "entry-alt" }, e.alts.join(", ")) : null),
        h(
          "div",
          { class: "g-en" },
          e.senses.map((s) => h("div", {}, s.en, ...s.lists.map((l) => h("span", { class: l === "ai" ? "badge ai" : "badge" }, listBadge(l))))),
          ...[...new Set(e.senses.map((s) => s.note).filter(Boolean))].map((n) => h("div", { class: "note" }, "ⓘ ", n)),
          e.ai ? null : !topicIdsOf(e).length ? sortControls(e) : ownWord(e) ? topicPicker(e) : null
        ),
        e.ai ? reviewActions(e) : e.custom
          ? h(
              "button",
              {
                class: "del-btn",
                onclick: async () => {
                  if (confirm(`Remove “${e.ko}” from your added words?`)) await deleteCustomWord(e.ko);
                },
              },
              "Remove"
            )
          : h("span")
      )
    );
  }
  if (results.length > RENDER_LIMIT) {
    table.append(h("p", { class: "muted small center" }, `Showing ${RENDER_LIMIT} — search to narrow down.`));
  }
}

/** Your own words: choose which flashcard topic they're in. */
function topicPicker(e) {
  const mine = ownWord(e)?.topics?.[0] ?? "";
  const select = h(
    "select",
    {
      class: "topic-pick",
      "aria-label": `Flashcard topic for ${e.ko}`,
      onchange: async () => {
        select.disabled = true;
        try {
          await setWordTopic(e, select.value);
        } catch (error) {
          alert(error.message);
          select.disabled = false;
        }
      },
    },
    h("option", { value: "" }, mine || topicIdsOf(e).length ? "No topic of my own" : "Topic: not sorted yet"),
    ...topics.map((t) => h("option", { value: t.id }, `Topic: ${t.title}`))
  );
  select.value = mine;
  return h("div", { class: "g-topic" }, select);
}

/** Review an AI-suggested word: confirm it, fix it, or throw it away. */
function reviewActions(e) {
  const wrap = h("div", { class: "review-actions" });
  wrap.append(
    h("button", { class: "ghost-btn small grade-easy", title: "Correct — keep permanently", onclick: () => confirmAiWord(e.ko) }, "✓"),
    h(
      "button",
      {
        class: "ghost-btn small",
        title: "Fix the meaning or spelling",
        onclick: () => {
          const row = wrap.closest(".g-row");
          const form = h(
            "form",
            {
              class: "inline-form review-edit",
              onsubmit: async (ev) => {
                ev.preventDefault();
                const fd = new FormData(form);
                await addCustomWord({ ko: fd.get("ko"), en: fd.get("en"), note: fd.get("note"), replaces: e.ko });
              },
            },
            h("input", { name: "ko", value: e.ko, required: true }),
            h("input", { name: "en", value: e.en, required: true }),
            h("input", { name: "note", value: "", placeholder: "note (optional)" }),
            h("button", { class: "pill-btn small", type: "submit" }, "Save as correct")
          );
          row.append(form);
          form.querySelector("[name=en]").focus();
        },
      },
      "Edit"
    ),
    h("button", { class: "ghost-btn small grade-again", title: "Wrong — delete", onclick: () => deleteCustomWord(e.ko) }, "✗")
  );
  return wrap;
}

// ---------------------------------------------------------------------------
// Sorting your words into topics ("Not sorted yet")
// ---------------------------------------------------------------------------
function renderSortBanner(filter) {
  const banner = $("sortBanner");
  const unsorted = unsortedWords();
  const sorting = filter === "topic:unsorted";
  // Words you told the clean-up report to leave without a topic don't nag here (they're still in "Not sorted yet").
  const waiting = unsorted.filter((e) => !isHidden(`sort:${e.id}`));
  if (!(sorting ? unsorted : waiting).length && !sortStatus) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  const status = sortStatus ? h("span", { class: "sort-status" }, sortStatus) : null;
  const show = (...parts) => banner.replaceChildren(...parts.filter(Boolean));
  if (!sorting) {
    show(
      waiting.length ? h("span", {}, `${waiting.length} of your words ${waiting.length === 1 ? "needs" : "need"} a flashcard topic.`) : null,
      waiting.length ? h("button", { class: "link-btn", type: "button", onclick: () => showGlossaryFilter("topic:unsorted") }, "Sort them") : null,
      status
    );
    return;
  }
  const unsure = unsorted.filter((e) => !suggestTopicsFor(e).length && !aiTopics.has(e.ko));
  const aiLabel = `🤖 Ask AI about ${unsure.length === 1 ? "the 1 without a suggestion" : `the ${unsure.length} without a suggestion`}`;
  show(
    h("span", {}, unsorted.length ? "Tap a suggested topic, or choose one. “Like …” is the word it's based on." : "All your words are in a topic now."),
    unsure.length ? h("button", { class: "link-btn", type: "button", disabled: askingAi, onclick: () => askAi(unsure) }, askingAi ? "Asking AI…" : aiLabel) : null,
    status
  );
}

async function askAi(entries) {
  askingAi = true;
  sortStatus = null;
  renderGlossary();
  try {
    const r = await fetch("/api/suggest-topics", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        words: entries.slice(0, 40).map((e) => ({ ko: e.ko, en: e.en })),
        topics: topics.filter((t) => t.id !== "names").map((t) => ({ id: t.id, title: t.title })),
      }),
    });
    const payload = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(payload.error ?? `status ${r.status}`);
    for (const [ko, id] of Object.entries(payload.suggestions ?? {})) aiTopics.set(ko, id);
    const n = Object.keys(payload.suggestions ?? {}).length;
    sortStatus = n ? `🤖 ${payload.provider} suggested a topic for ${n} word${n === 1 ? "" : "s"}. Check before you tap.` : "🤖 The AI couldn't place these either. Choose a topic yourself.";
  } catch (error) {
    sortStatus = `AI unavailable: ${error.message}`;
  } finally {
    askingAi = false;
    renderGlossary();
  }
}

async function placeWord(e, id, control) {
  if (control) control.disabled = true;
  try {
    await placeInTopic(e, id);
    sortStatus = `✓ ${e.ko} → ${topicTitle(id)}`;
    renderGlossary();
  } catch (error) {
    alert(error.message);
    if (control) control.disabled = false;
  }
}

function sortControls(e) {
  const box = h("div", { class: "g-sort" });
  const suggested = suggestTopicsFor(e);
  for (const s of suggested) {
    box.append(
      h(
        "button",
        { class: "sort-chip", type: "button", title: `Put ${e.ko} in ${s.title}`, onclick: (ev) => placeWord(e, s.id, ev.currentTarget) },
        h("span", { class: "sort-plus", "aria-hidden": "true" }, "＋"),
        ` ${s.title} `,
        h("span", { class: "sort-like" }, `like ${s.like}`)
      )
    );
  }
  const ai = aiTopics.get(e.ko);
  if (ai && !suggested.some((s) => s.id === ai)) {
    box.append(
      h("button", { class: "sort-chip ai", type: "button", title: "AI suggestion: check it", onclick: (ev) => placeWord(e, ai, ev.currentTarget) }, h("span", { class: "sort-plus", "aria-hidden": "true" }, "🤖"), ` ${topicTitle(ai)}`)
    );
  }
  const chooser = h(
    "select",
    {
      class: "topic-pick",
      "aria-label": `Choose a flashcard topic for ${e.ko}`,
      onchange: () => {
        const v = chooser.value;
        if (v === "__new") {
          chooser.value = "";
          openTopicEditor(
            null,
            (id) => {
              if (!id) return;
              sortStatus = `✓ ${e.ko} → ${topicTitle(id)} (new topic)`;
              renderGlossary();
            },
            { words: [e.ko] }
          );
        } else if (v) placeWord(e, v, chooser);
      },
    },
    h("option", { value: "" }, suggested.length || ai ? "Other topic…" : "Choose a topic…"),
    myTopics().length ? h("optgroup", { label: "My topics" }, ...myTopics().map((t) => h("option", { value: t.id }, t.title))) : null,
    h("optgroup", { label: "Topics" }, ...topics.map((t) => h("option", { value: t.id }, t.title))),
    h("option", { value: "__new" }, "＋ New topic…")
  );
  box.append(chooser);
  return box;
}
