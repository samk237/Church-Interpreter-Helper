import { fetchScripture, getGlossary, myTopics, scriptureLists, topicEntries, topicIdsOf, topics, topicTitle, wordLists } from "./state.js";
import { openTopicEditor } from "./topic-editor.js";
import { getAll, getItem, onDataChange, setItem } from "./sync.js";
import { h, renderPassages } from "./dom.js";

const ROUND_SIZE = 25;
const MASTERED_BOX = 3;

const $ = (id) => document.getElementById(id);
const deckSelect = $("deckSelect");
const directionSelect = $("directionSelect");
const stage = $("cardStage");
const gradeRow = $("gradeRow");
// Phones get shorter labels so the deck menu, direction and shuffle fit on one line.
const narrow = matchMedia("(max-width: 640px)");
const DIRECTION_LABELS = { "ko-en": ["Korean → English", "KO → EN"], "en-ko": ["English → Korean", "EN → KO"], mixed: ["Mixed", "Mixed"] };

// Progress, saved decks and these choices are synced across devices (see sync.js).
let progress = getAll("progress");
const prefs = { deck: "star", direction: "ko-en", ...getItem("prefs", "study") };
const savePrefs = () => setItem("prefs", "study", { ...prefs });
const savedDecks = () => Object.values(getAll("decks")).sort((a, b) => String(a.id).localeCompare(String(b.id)));
let round = null; // { queue: Card[], total, again: Set, done: number }
let current = null; // { card, dir, flipped }
let active = false;

export function initStudy() {
  directionSelect.value = prefs.direction;
  deckSelect.addEventListener("change", () => {
    prefs.deck = deckSelect.value;
    savePrefs();
    updateTopicTools();
    startRound();
  });
  // Topics you make: a small "＋ New topic" under the deck menu, and "Edit topic" when one of yours is chosen.
  const topicDone = (id) => {
    prefs.deck = id ? `topic:${id}` : "star";
    savePrefs();
    populateDecks();
    startRound();
  };
  $("newTopicBtn").addEventListener("click", () => openTopicEditor(null, topicDone));
  $("editTopicBtn").addEventListener("click", () => openTopicEditor(deckSelect.value.slice(6), topicDone));
  document.addEventListener("topics-changed", populateDecks);
  directionSelect.addEventListener("change", () => {
    prefs.direction = directionSelect.value;
    savePrefs();
    startRound();
  });
  $("restartDeckBtn").addEventListener("click", () => startRound());
  for (const btn of gradeRow.querySelectorAll("[data-grade]")) {
    btn.addEventListener("click", () => {
      btn.blur(); // so Space flips the next card instead of pressing this button again
      grade(Number(btn.dataset.grade));
    });
  }
  const labelDirections = () => {
    for (const o of directionSelect.options) o.textContent = DIRECTION_LABELS[o.value][narrow.matches ? 1 : 0];
    if (round) renderProgress();
  };
  narrow.addEventListener?.("change", labelDirections);
  labelDirections();
  document.addEventListener("decks-changed", populateDecks);
  document.addEventListener("keydown", onKey);
  // Another device studied or saved a deck: refresh counts and the deck list (the current card stays put).
  onDataChange((changed) => {
    if (changed.has("progress")) progress = getAll("progress");
    if (changed.has("prefs") && !active) {
      Object.assign(prefs, getItem("prefs", "study"));
      directionSelect.value = prefs.direction;
    }
    if (changed.has("decks") || changed.has("prefs")) populateDecks();
    if (changed.has("progress") && round) renderProgress();
  });
  populateDecks();
}

export function setStudyActive(on) {
  active = on;
  if (on && !round) startRound();
}

export function refreshStudy() {
  populateDecks();
}

// ---------------------------------------------------------------------------
function populateDecks() {
  const g = getGlossary();
  const studyable = g.entries.filter((e) => !e.ai);
  const unsorted = studyable.filter((e) => !topicIdsOf(e).length).length;
  const saved = savedDecks();
  const groups = [
    [
      "Practice",
      [
        ["star", `★ Starred (${studyable.filter((e) => e.star).length})`],
        ["review", "Needs review (missed before)"],
        ["all", `All words (${studyable.length})`],
      ],
    ],
    ["My topics", myTopics().map((t) => [`topic:${t.id}`, `${t.title} (${topicEntries(t.id).length})`])],
    [
      "Topics",
      [
        ...topics.map((t) => [`topic:${t.id}`, `${t.title} (${topicEntries(t.id).length})`]),
        ...(unsorted ? [["topic:unsorted", `Not sorted yet (${unsorted})`]] : []),
      ],
    ],
    ["Scripture", scriptureLists.map((l) => [`scripture:${l.id}`, `📖 ${l.title} (${l.passages.length})`])],
    ["Saved decks", saved.map((d) => [`deck:${d.id}`, `🗂 ${d.title} (${d.words.length})`])],
    [
      "Original word lists",
      [...wordLists.map((l) => [`list:${l.id}`, `${l.title} (${l.entries.length})`]), ["list:custom", `My added words (${g.entries.filter((e) => e.custom).length})`]],
    ],
  ];
  deckSelect.innerHTML = "";
  for (const [label, options] of groups) {
    if (options.length) deckSelect.append(h("optgroup", { label }, ...options.map(([value, text]) => h("option", { value }, text))));
  }
  const values = groups.flatMap(([, options]) => options.map(([v]) => v));
  deckSelect.value = values.includes(prefs.deck) ? prefs.deck : "star";
  updateTopicTools();
}

function updateTopicTools() {
  $("editTopicBtn").hidden = !deckSelect.value.startsWith("topic:my-");
}

function deckCards(deckId) {
  const g = getGlossary();
  const word = (e) => ({ id: `w:${e.id}`, type: "word", entry: e });
  const entries = g.entries.filter((e) => !e.ai); // unreviewed AI words stay out of study decks
  if (deckId === "all") return entries.map(word);
  if (deckId === "star") return entries.filter((e) => e.star).map(word);
  if (deckId === "review") {
    const words = entries.filter((e) => progress[`w:${e.id}`]?.wrong > 0 && (progress[`w:${e.id}`]?.box ?? 0) < MASTERED_BOX).map(word);
    const verses = allScriptureCards().filter((c) => progress[c.id]?.wrong > 0 && (progress[c.id]?.box ?? 0) < MASTERED_BOX);
    return [...words, ...verses];
  }
  if (deckId === "topic:unsorted") return entries.filter((e) => !topicIdsOf(e).length).map(word);
  if (deckId.startsWith("topic:")) {
    return topicEntries(deckId.slice(6)).map(word);
  }
  if (deckId.startsWith("list:")) {
    const id = deckId.slice(5);
    return entries.filter((e) => e.lists.includes(id)).map(word);
  }
  if (deckId.startsWith("scripture:")) {
    const list = scriptureLists.find((l) => l.id === deckId.slice(10));
    return (list?.passages ?? []).map(scriptureCard);
  }
  if (deckId.startsWith("deck:")) {
    const d = savedDecks().find((x) => `deck:${x.id}` === deckId);
    return (d?.words ?? []).map((ko) => g.get(ko)).filter((e) => e && !e.ai).map(word);
  }
  return [];
}

/** Shown above a word: its topics, or the lists it came from if it isn't sorted into a topic yet. */
function cardTag(e) {
  const ids = topicIdsOf(e);
  if (ids.length) return ids.map(topicTitle).join(" · ");
  return e.lists.map((l) => getGlossary().listTitles.get(l) ?? l).join(" · ");
}

const scriptureCard = ([ref, note, opts]) => ({ id: `s:${ref}`, type: "scripture", ref, note, star: opts?.star });
const allScriptureCards = () => scriptureLists.flatMap((l) => l.passages.map(scriptureCard));

function startRound(cards) {
  const pool = cards ?? deckCards(deckSelect.value || prefs.deck);
  // lowest box first (unseen = -1), random within a box
  const sorted = pool
    .map((c) => ({ c, box: progress[c.id]?.box ?? -1, r: Math.random() }))
    .sort((a, b) => a.box - b.box || a.r - b.r)
    .map((x) => x.c)
    .slice(0, ROUND_SIZE);
  // shuffle the selection so boxes interleave a little
  for (let i = sorted.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
  }
  round = { queue: sorted, total: sorted.length, again: new Set(), right: 0, poolSize: pool.length, pool };
  next();
}

function next() {
  if (!round.queue.length) {
    current = null;
    renderSummary();
    return;
  }
  const card = round.queue[0];
  const dir = prefs.direction === "mixed" ? (Math.random() < 0.5 ? "ko-en" : "en-ko") : prefs.direction;
  current = { card, dir, flipped: false };
  renderCard();
}

/** Turn the card over — and back again, as often as you like. */
function flip() {
  const el = stage.querySelector(".flashcard");
  if (!current || !el) return;
  current.flipped = !current.flipped;
  el.classList.toggle("flipped", current.flipped);
  el.setAttribute("aria-label", current.flipped ? "Answer side. Tap to see the question." : "Question side. Tap to see the answer.");
  if (current.flipped && current.onFirstFlip) {
    current.onFirstFlip();
    current.onFirstFlip = null;
  }
}

/** You can grade a card without turning it over, if you already know it. */
function grade(level) {
  if (!current) return;
  const { card } = current;
  const p = progress[card.id] ?? { box: 0, seen: 0, right: 0, wrong: 0 };
  p.seen += 1;
  p.last = Date.now();
  round.queue.shift();
  if (level === 1) {
    p.box = 0;
    p.wrong += 1;
    round.again.add(card.id);
    round.queue.splice(Math.min(3, round.queue.length), 0, card); // see it again soon
  } else {
    p.box = Math.min(5, (p.box ?? 0) + (level === 3 ? 2 : 1));
    p.right += 1;
    round.right += 1;
  }
  progress[card.id] = p;
  setItem("progress", card.id, p);
  next();
}

function onKey(e) {
  if (!active || e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
  if (e.target.closest?.("input, textarea, select, button, a, [contenteditable]")) return;
  if ([" ", "Enter", "ArrowUp", "ArrowDown"].includes(e.key)) {
    e.preventDefault();
    flip();
  } else if (["1", "2", "3"].includes(e.key)) {
    grade(Number(e.key));
  }
}

// ---------------------------------------------------------------------------
function renderProgress() {
  const done = round ? round.total - new Set(round.queue.map((c) => c.id)).size : 0;
  const pct = round?.total ? (done / round.total) * 100 : 0;
  $("progressFill").style.width = `${pct}%`;
  const mastered = round ? round.pool.filter((c) => (progress[c.id]?.box ?? 0) >= MASTERED_BOX).length : 0;
  $("progressText").textContent = !round
    ? ""
    : narrow.matches
      ? `${done}/${round.total} · ${mastered} mastered`
      : `${done}/${round.total} this round · ${mastered}/${round.poolSize} mastered in deck`;
}

// Longer text gets a smaller size so it fits on the card without scrolling.
const sizeClass = (text) => (text.length > 48 ? "big longer" : text.length > 18 ? "big long" : "big");

/** One side of a card: its topic on top, the word or answer in the middle (scrolls if it's long), a hint below. */
function face(side, tag, body, hint) {
  return h(
    "div",
    { class: `card-face card-${side}` },
    h("div", { class: "card-tag" }, tag),
    h("div", { class: "face-scroll" }, h("div", { class: "face-body" }, body)),
    h("div", { class: "hint" }, hint)
  );
}

function renderCard() {
  renderProgress();
  gradeRow.hidden = false;
  const { card, dir } = current;
  let front;
  let back;
  if (card.type === "word") {
    const e = card.entry;
    const tag = [cardTag(e), e.star ? "★" : ""].filter(Boolean).join("  ");
    const korean = [
      h("div", { class: sizeClass(e.ko), lang: "ko" }, e.ko),
      e.alts.length ? h("div", { class: "card-alt", lang: "ko" }, `also: ${e.alts.join(", ")}`) : null,
    ];
    const english = h("div", { class: `${sizeClass(e.senses.map((s) => s.en).join(" · "))} card-senses` }, ...e.senses.map((s) => h("div", {}, s.en)));
    const notes = [...new Set(e.senses.map((s) => s.note).filter(Boolean))].map((n) => h("div", { class: "note" }, "ⓘ ", n));
    front = face("front", tag, dir === "ko-en" ? korean : english, "Tap to flip");
    back = face("back", tag, [...(dir === "ko-en" ? [english] : korean), ...notes], "Tap to flip back");
  } else {
    const tag = card.star ? "Scripture  ★" : "Scripture";
    const note = card.note ?? "";
    const verses = h("div", { class: "muted small card-loading" }, "Loading passage…");
    front = face(
      "front",
      tag,
      h("div", { class: sizeClass(dir === "ko-en" ? card.ref : note) }, dir === "ko-en" ? card.ref : note),
      dir === "ko-en" ? "What is this passage about? Tap to flip" : "Which passage? Tap to flip"
    );
    back = face("back", tag, [dir === "ko-en" ? h("div", { class: "card-note" }, note) : h("div", { class: sizeClass(card.ref) }, card.ref), verses], "Tap to flip back");
    // Load the Bible text the first time the card is turned over.
    current.onFirstFlip = () =>
      fetchScripture(card.ref)
        .then((payload) => verses.replaceWith(renderPassages(payload, { compact: true })))
        .catch(() => (verses.textContent = "(Couldn't load the passage text. Check your connection.)"));
  }
  const el = h(
    "div",
    { class: "flashcard", role: "button", tabindex: "0", "aria-label": "Question side. Tap to see the answer.", onclick: flip },
    h("div", { class: "card-inner" }, front, back)
  );
  stage.replaceChildren(el);
}

function renderSummary() {
  renderProgress();
  gradeRow.hidden = true;
  stage.innerHTML = "";
  if (!round.total) {
    stage.append(h("div", { class: "round-summary muted" }, h("p", {}, "This deck is empty."), h("p", {}, "Star words in data/word-lists.js, add your own words, or pick another deck.")));
    return;
  }
  const missed = round.pool.filter((c) => round.again.has(c.id));
  stage.append(
    h(
      "div",
      { class: "round-summary" },
      h("h2", {}, "Round complete"),
      h("p", {}, `${round.total - round.again.size} of ${round.total} right the first time.`),
      h(
        "div",
        { class: "row-actions", style: "justify-content:center" },
        h("button", { class: "pill-btn", onclick: () => startRound() }, "Next round"),
        missed.length ? h("button", { class: "ghost-btn", onclick: () => startRound(missed) }, `Review ${missed.length} missed`) : null
      )
    )
  );
}

