import { fetchScripture, getGlossary, hiddenFor, hideFromSpeakerDeck, myTopics, scriptureLists, speakerProfiles, topicEntries, topicIdsOf, topics, topicTitle, wordLists } from "./state.js";
import { openTopicEditor } from "./topic-editor.js";
import { getAll, getItem, onDataChange, setItem } from "./sync.js";
import { h, initMenu, renderPassages } from "./dom.js";
import { compactKorean } from "/lib/korean.js";
import { allSpeakers, deckFor, speakerLabel } from "/lib/speakers.js";

const ROUND_SIZE = 25;
const MASTERED_BOX = 3;
const SPEEDS = [0, 2, 3, 5]; // speed drill: seconds to answer each word card (0 = off)
const HISTORY_DAYS = 30; // review days kept per card, for the Progress page

const $ = (id) => document.getElementById(id);
const deckSelect = $("deckSelect");
const directionSelect = $("directionSelect");
const stage = $("cardStage");
const gradeRow = $("gradeRow");
// Phones get shorter labels so the deck menu, direction and shuffle fit on one line.
const narrow = matchMedia("(max-width: 640px)");
const DIRECTION_LABELS = { "ko-en": ["Korean → English", "KO → EN"], "en-ko": ["English → Korean", "EN → KO"], mixed: ["Mixed", "Mixed"] };
const touch = matchMedia("(hover: none)");
/** Today as a day number in local time (for streaks and the last-two-weeks chart). */
const dayOf = (ms) => Math.floor((ms - new Date(ms).getTimezoneOffset() * 60000) / 864e5);
const today = () => dayOf(Date.now());

// Progress, saved decks and these choices are synced across devices (see sync.js).
let progress = getAll("progress");
const prefs = { deck: "star", direction: "ko-en", speed: 0, ...getItem("prefs", "study") };
const savePrefs = () => setItem("prefs", "study", { ...prefs });
const savedDecks = () => Object.values(getAll("decks")).sort((a, b) => String(a.id).localeCompare(String(b.id)));
let round = null; // { queue: Card[], total, again: Set, done: number }
let current = null; // { card, dir, flipped, late }
let active = false;
let showingProgress = false;
let timer = null; // speed drill countdown
let swipedAt = 0; // a swipe ends with a click; don't let it flip the card

export function initStudy() {
  initMenu($("studyMore"));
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
  $("speedBtn").addEventListener("click", () => {
    prefs.speed = SPEEDS[(SPEEDS.indexOf(prefs.speed ?? 0) + 1) % SPEEDS.length];
    savePrefs();
    labelSpeed();
    if (!prefs.speed) {
      stopTimer();
      stage.querySelector(".card-timer")?.remove();
    }
    if (current && !showingProgress && !current.flipped) renderCard(); // start (or stop) the clock on this card
  });
  $("progressBtn").addEventListener("click", () => toggleProgress());
  labelSpeed();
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
  document.addEventListener("speakers-changed", populateDecks);
  document.addEventListener("keydown", onKey);
  // Another device studied or saved a deck: refresh counts and the deck list (the current card stays put).
  onDataChange((changed) => {
    if (changed.has("progress")) progress = getAll("progress");
    if (changed.has("prefs") && !active) {
      Object.assign(prefs, getItem("prefs", "study"));
      directionSelect.value = prefs.direction;
      labelSpeed();
    }
    if (["decks", "prefs", "speakers", "sessions"].some((c) => changed.has(c))) populateDecks();
    if (changed.has("progress") && round) renderProgress();
  });
  populateDecks();
}

export function setStudyActive(on) {
  active = on;
  if (!on) stopTimer();
  if (on) populateDecks(); // a pastor's deck grows with each of their sessions
  if (on && !round) startRound();
  else if (on && current && !current.flipped && !showingProgress && prefs.speed) renderCard(); // restart the clock
}

export function refreshStudy() {
  populateDecks();
}

// ---------------------------------------------------------------------------
// Pastors: each speaker's words (from their profile and their sessions; see lib/speakers.js)
// ---------------------------------------------------------------------------
const sessionList = () => Object.values(getAll("sessions"));
const speakerDecks = () => {
  const g = getGlossary();
  const sessions = sessionList();
  return allSpeakers(sessions, speakerProfiles())
    .map((sp) => ({ sp, deck: deckFor(sp, { sessions, glossary: g, hidden: hiddenFor(sp.key) }) }))
    .filter((x) => x.deck.entries.length + x.deck.live.length);
};
/** A phrase that isn't in your glossary: the English is what you said live, and the card says so. */
const liveCard = (p) => {
  const id = `live:${compactKorean(p.ko)}`;
  return { id: `w:${id}`, type: "word", entry: { id, ko: p.ko, alts: [], senses: [{ en: p.en, note: "" }], lists: [], topics: [], star: false, live: true } };
};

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
    ["Pastors", speakerDecks().map(({ sp, deck }) => [`speaker:${sp.key}`, `${speakerLabel(sp)} (${deck.entries.length + deck.live.length})`])],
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
  if (deckId.startsWith("speaker:")) {
    const found = speakerDecks().find((x) => x.sp.key === deckId.slice(8));
    return found ? [...found.deck.entries.map(word), ...found.deck.live.map(liveCard)] : [];
  }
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
  if (e.live) return "Not in your glossary · what you said live";
  const ids = topicIdsOf(e);
  if (ids.length) return ids.map(topicTitle).join(" · ");
  return e.lists.map((l) => getGlossary().listTitles.get(l) ?? l).join(" · ");
}

const scriptureCard = ([ref, note, opts]) => ({ id: `s:${ref}`, type: "scripture", ref, note, star: opts?.star });
const allScriptureCards = () => scriptureLists.flatMap((l) => l.passages.map(scriptureCard));

function startRound(cards) {
  if (showingProgress) setProgressOpen(false);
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
  stopTimer();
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
  if (timer) {
    stopTimer(); // answered in time
    el.querySelector(".card-timer")?.classList.add("stopped");
  }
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
  if (current.late) level = 1; // speed drill: too slow counts as Again
  stopTimer();
  const { card } = current;
  const p = progress[card.id] ?? { box: 0, seen: 0, right: 0, wrong: 0 };
  p.seen += 1;
  p.last = Date.now();
  p.h = [...(p.h ?? []), today()].slice(-HISTORY_DAYS);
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
  if (showingProgress) return;
  if ([" ", "Enter", "ArrowUp", "ArrowDown"].includes(e.key)) {
    e.preventDefault();
    flip();
  } else if (["1", "2", "3"].includes(e.key)) {
    grade(Number(e.key));
  } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    grade(e.key === "ArrowRight" ? 2 : 1); // like swiping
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
  stopTimer();
  gradeRow.hidden = false;
  current.late = false;
  setLate(false);
  const { card, dir } = current;
  const flipHint = touch.matches ? "Tap to flip · swipe → Good, ← Again" : "Tap to flip";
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
    front = face("front", tag, dir === "ko-en" ? korean : english, flipHint);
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
    {
      class: "flashcard",
      role: "button",
      tabindex: "0",
      "aria-label": "Question side. Tap to see the answer.",
      onclick: () => Date.now() - swipedAt > 400 && flip(),
    },
    h("div", { class: "card-inner" }, front, back),
    h("div", { class: "swipe-label swipe-good", "aria-hidden": "true" }, "Good"),
    h("div", { class: "swipe-label swipe-again", "aria-hidden": "true" }, "Again")
  );
  const deckId = deckSelect.value;
  if (deckId.startsWith("speaker:") && card.type === "word" && round.pool.includes(card)) {
    const name = deckSelect.selectedOptions[0]?.textContent.replace(/\s*\(\d+\)$/, "") ?? "this pastor";
    el.append(
      h(
        "button",
        {
          class: "card-remove",
          type: "button",
          title: `Not useful: take it out of ${name}'s deck (it stays in your glossary)`,
          "aria-label": `Take ${card.entry.ko} out of this deck`,
          onclick: (ev) => {
            ev.stopPropagation(); // not a flip
            hideFromSpeakerDeck(deckId.slice(8), card.entry.ko);
            round.pool = round.pool.filter((c) => c !== card);
            round.poolSize = round.pool.length;
            round.queue = round.queue.filter((c) => c !== card);
            round.total = Math.max(0, round.total - 1);
            populateDecks();
            next();
          },
        },
        "×"
      )
    );
  }
  attachSwipe(el);
  stage.replaceChildren(el);
  if (prefs.speed && card.type === "word") startTimer(el);
}

// ---------------------------------------------------------------------------
// Swipe the card: right = Good, left = Again (taps still flip it)
// ---------------------------------------------------------------------------
function attachSwipe(el) {
  let start = null;
  let dx = 0;
  let dragging = false;
  const reset = () => {
    el.classList.remove("dragging");
    el.style.transform = "";
    delete el.dataset.swipe;
  };
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    dx = 0;
    dragging = false;
  });
  el.addEventListener("pointermove", (e) => {
    if (!start || e.pointerId !== start.id) return;
    const mx = e.clientX - start.x;
    const my = e.clientY - start.y;
    if (!dragging) {
      if (Math.abs(my) > 12 && Math.abs(my) > Math.abs(mx)) start = null; // scrolling a long answer
      if (!start || Math.abs(mx) < 12) return;
      dragging = true;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* the finger already lifted */
      }
      el.classList.add("dragging");
    }
    dx = mx;
    el.style.transform = `translateX(${dx}px) rotate(${dx / 26}deg)`;
    el.dataset.swipe = Math.abs(dx) < 40 ? "" : dx > 0 && !current?.late ? "good" : "again";
  });
  el.addEventListener("pointerup", (e) => {
    if (!start || e.pointerId !== start.id) return;
    start = null;
    if (!dragging) return;
    dragging = false;
    swipedAt = Date.now();
    if (Math.abs(dx) < Math.min(110, el.offsetWidth * 0.25)) return reset();
    const card = current;
    el.classList.remove("dragging");
    el.classList.add("flying");
    el.style.transform = `translateX(${dx > 0 ? 130 : -130}%) rotate(${dx > 0 ? 10 : -10}deg)`;
    setTimeout(() => current === card && grade(dx > 0 ? 2 : 1), 170);
  });
  el.addEventListener("pointercancel", () => {
    start = null;
    dragging = false;
    reset();
  });
}

// ---------------------------------------------------------------------------
// Speed drill: answer before the line runs out, or it counts as Again
// ---------------------------------------------------------------------------
function labelSpeed() {
  const btn = $("speedBtn");
  const s = prefs.speed ?? 0;
  btn.textContent = s ? `⏱ Speed drill: ${s} s` : "⏱ Speed drill: off";
  btn.setAttribute("aria-pressed", String(Boolean(s)));
  btn.title = s ? `Speed drill: ${s} seconds per word (tap for ${SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length] || "off"})` : "Speed drill: answer each word before the time runs out";
}

function startTimer(el) {
  const secs = prefs.speed;
  const bar = h("div", { class: "card-timer", style: `animation-duration:${secs}s` });
  el.append(bar);
  timer = setTimeout(() => {
    timer = null;
    if (!current || current.flipped || stage.querySelector(".flashcard") !== el) return;
    current.late = true;
    setLate(true);
    el.classList.add("late");
    el.querySelector(".card-back .card-tag")?.prepend(h("span", { class: "late-tag" }, "⏱ Time's up: counts as Again · "));
    flip();
  }, secs * 1000);
}

function stopTimer() {
  clearTimeout(timer);
  timer = null;
}

/** Too slow: only Again is left. */
function setLate(late) {
  for (const b of gradeRow.querySelectorAll("[data-grade]")) b.disabled = late && b.dataset.grade !== "1";
}

function renderSummary() {
  renderProgress();
  stopTimer();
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


// ---------------------------------------------------------------------------
// Progress: how many words you know, your streak, the last two weeks, topic by topic
// ---------------------------------------------------------------------------
function setProgressOpen(open) {
  showingProgress = open;
  $("view-study").classList.toggle("showing-progress", open); // the card counter makes no sense here
  const btn = $("progressBtn");
  btn.setAttribute("aria-pressed", String(open));
  btn.textContent = open ? "Back to cards" : "Progress";
}

function toggleProgress(open = !showingProgress) {
  setProgressOpen(open);
  if (open) {
    stopTimer();
    renderProgressPage();
  } else if (current) renderCard();
  else if (round) renderSummary();
  else startRound();
}

const wordCard = (e) => ({ id: `w:${e.id}`, type: "word", entry: e });

function chooseDeck(value) {
  deckSelect.value = value;
  prefs.deck = deckSelect.value || prefs.deck;
  savePrefs();
  updateTopicTools();
  startRound();
}

function stateOf(e) {
  const p = progress[`w:${e.id}`];
  return !p ? "new" : (p.box ?? 0) >= MASTERED_BOX ? "mastered" : "learning";
}

function countStates(entries) {
  const c = { mastered: 0, learning: 0, new: 0, total: entries.length };
  for (const e of entries) c[stateOf(e)] += 1;
  return c;
}

const stackBar = (c) =>
  h(
    "div",
    { class: "pp-bar", role: "img", "aria-label": `${c.mastered} mastered, ${c.learning} learning, ${c.new} new` },
    ...["mastered", "learning", "new"].map((k) => h("span", { class: `pp-${k}`, style: `flex-grow:${c[k]}` }))
  );

/** Reviews per day, from each card's history (older progress counts its last review). */
function reviewDays() {
  const days = new Map();
  const add = (d) => days.set(d, (days.get(d) ?? 0) + 1);
  for (const p of Object.values(progress)) {
    if (p?.h?.length) p.h.forEach(add);
    else if (p?.last) add(dayOf(p.last));
  }
  return days;
}

function renderProgressPage() {
  renderProgress();
  gradeRow.hidden = true;
  const g = getGlossary();
  const words = g.entries.filter((e) => !e.ai);
  const all = countStates(words);
  const days = reviewDays();
  const t = today();
  let streak = 0;
  for (let d = days.has(t) ? t : t - 1; days.has(d); d -= 1) streak += 1;
  const last14 = Array.from({ length: 14 }, (_, i) => t - 13 + i).map((d) => ({ d, n: days.get(d) ?? 0 }));
  const most = Math.max(1, ...last14.map((x) => x.n));
  const weekday = (d) => new Date(d * 864e5 + new Date().getTimezoneOffset() * 60000).toLocaleDateString(undefined, { weekday: "narrow" });
  const hard = words
    .map((e) => ({ e, p: progress[`w:${e.id}`] }))
    .filter((x) => x.p?.wrong > 0 && (x.p.box ?? 0) < MASTERED_BOX)
    .sort((a, b) => b.p.wrong - a.p.wrong || (b.p.last ?? 0) - (a.p.last ?? 0))
    .slice(0, 8);
  const topicRows = [...myTopics(), ...topics]
    .map((tp) => ({ id: `topic:${tp.id}`, title: tp.title, c: countStates(topicEntries(tp.id)) }))
    .filter((r) => r.c.total);

  const stat = (n, label, cls) => h("div", { class: `pp-stat ${cls}` }, h("b", {}, String(n)), h("span", {}, label));
  stage.replaceChildren(
    h(
      "div",
      { class: "progress-page" },
      h("button", { class: "ghost-btn small pp-back", type: "button", onclick: () => toggleProgress(false) }, "‹ Back to cards"),
      h(
        "section",
        { class: "pp-summary" },
        h("div", { class: "pp-stats" }, stat(all.mastered, "mastered", "pp-mastered"), stat(all.learning, "learning", "pp-learning"), stat(all.new, "not seen yet", "pp-new")),
        stackBar(all),
        h(
          "p",
          { class: "muted small" },
          `${all.total} words · `,
          streak ? `${streak}-day streak` : "No streak yet",
          ` · ${days.get(t) ?? 0} card${days.get(t) === 1 ? "" : "s"} today`
        )
      ),
      h(
        "section",
        {},
        h("h3", {}, "Last two weeks"),
        h(
          "div",
          { class: "pp-days" },
          ...last14.map((x) =>
            h(
              "div",
              { class: `pp-day${x.d === t ? " today" : ""}`, title: `${new Date(x.d * 864e5 + new Date().getTimezoneOffset() * 60000).toLocaleDateString()}: ${x.n} card${x.n === 1 ? "" : "s"}` },
              h("span", { class: "pp-col", style: `height:${Math.round((x.n / most) * 100)}%` }),
              h("span", { class: "pp-dlabel" }, weekday(x.d))
            )
          )
        )
      ),
      hard.length
        ? h(
            "section",
            {},
            h("h3", {}, "Hardest right now"),
            h(
              "ul",
              { class: "pp-hard" },
              ...hard.map((x) => h("li", {}, h("b", { lang: "ko" }, x.e.ko), h("span", { class: "muted" }, x.e.en), h("span", { class: "pp-miss" }, `missed ${x.p.wrong}×`)))
            ),
            h("button", { class: "ghost-btn small", type: "button", onclick: () => startRound(hard.map((x) => wordCard(x.e))) }, `Study these ${hard.length}`)
          )
        : null,
      h(
        "section",
        {},
        h("h3", {}, "By topic"),
        h(
          "div",
          { class: "pp-topics" },
          ...topicRows.map((r) =>
            h(
              "button",
              { class: "pp-topic", type: "button", title: `Study ${r.title}`, onclick: () => chooseDeck(r.id) },
              h("span", { class: "pp-topic-name" }, r.title),
              h("span", { class: "pp-topic-count muted" }, `${r.c.mastered}/${r.c.total}`),
              stackBar(r.c)
            )
          )
        )
      ),
      h("p", { class: "muted small center" }, "Mastered = got it right a few times in a row. Tap a topic to study it.")
    )
  );
  stage.scrollTop = 0;
}
