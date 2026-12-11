import { looksLikeReference, parseReferences, formatReference } from "/lib/reference.js";
import { extendSegments, passagesQuery } from "/lib/scripture-service.js";
import { readNumber } from "/lib/numbers.js";
import { addCustomWord, confirmAiWord, fetchScripture, getGlossary, load, machineTranslate, onGlossaryChange, save, settings, speakerProfiles } from "./state.js";
import { getAll, onDataChange, removeItem, setItem } from "./sync.js";
import { isShortTerm } from "/lib/mt-prompt.js";
import { SORTS, createdOf, filterSessions, groupByMonth, lastUsed, lookupCount, passageLabels, sortSessions, speakerKey } from "/lib/sessions.js";
import { allSpeakers, profileFor, speakerHints, speakerLabel } from "/lib/speakers.js";
import { closeOnOutsideTap, download, h, renderEntry, renderPassages, snapshot } from "./dom.js";

// Up to about one sentence is translated automatically; longer text gets a button (use Claude for paragraphs).
const AUTO_MT_MAX_CHARS = 200;

const $ = (id) => document.getElementById(id);
const chatLog = $("chatLog");
const chatForm = $("chatForm");
const chatInput = $("chatInput");
const liveSuggest = $("liveSuggest");
const sessionDialog = $("sessionDialog");
const passageDialog = $("passageDialog");
const pinBar = $("pinBar");

// Sessions are synced across devices (see sync.js); which one is open is remembered per device.
const loadSessions = () =>
  Object.values(getAll("sessions"))
    .map((s) => Object.assign(s, { transcript: s.transcript ?? [] }))
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
let sessions = loadSessions();
let activeSessionId = load("cih.activeSession", null);
if (!sessions.some((s) => s.id === activeSessionId)) activeSessionId = sessions[sessions.length - 1]?.id ?? null;

function saveSession(s) {
  if (!s) return;
  s.updatedAt = Date.now(); // for "Last used" in History
  setItem("sessions", s.id, s);
}
const sessionOf = (msg) => sessions.find((s) => s.transcript.includes(msg)) ?? activeSession();
const activeSession = () => sessions.find((s) => s.id === activeSessionId) ?? null;

export function initInterpret() {
  chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    submit(chatInput.value);
  });
  chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      chatForm.requestSubmit();
    }
    if (e.key === "Escape") hideSuggest();
  });
  let t;
  chatInput.addEventListener("input", () => {
    autoResize();
    clearTimeout(t);
    t = setTimeout(updateSuggest, 60);
  });
  $("manageSessionsBtn").addEventListener("click", () => openSessionDialog("new"));
  // Tap the session's name to rename it (or change its passage / speaker).
  $("sessionTitle").addEventListener("click", () => (activeSession() ? startEditing(activeSession()) : openSessionDialog("new")));
  initSessionDialog();
  $("exportSessionBtn").addEventListener("click", () => exportSession(sessions.find((s) => s.id === editingId)));
  $("sessionScripture").addEventListener("click", () => {
    const s = activeSession();
    if (s?.scripture) openPassage(s.scripture);
  });
  // A mouse wheel scrolls the pinned words sideways.
  pinBar.addEventListener(
    "wheel",
    (e) => {
      const strip = pinBar.querySelector(".pin-scroll");
      if (!strip || strip.scrollWidth <= strip.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      strip.scrollLeft += e.deltaY;
      e.preventDefault();
    },
    { passive: false }
  );
  onGlossaryChange(renderPins); // a pinned AI word you confirmed shows its new meaning
  // Sessions from another device (or this one, last time) arrived: show them.
  onDataChange((changed) => {
    if (!changed.has("sessions")) return;
    sessions = loadSessions();
    if (!sessions.some((s) => s.id === activeSessionId)) activeSessionId = sessions[sessions.length - 1]?.id ?? null;
    renderAll();
  });
  renderAll();
  if (!activeSessionId) openSessionDialog("new");
}

// ---------------------------------------------------------------------------
// Submit / process
// ---------------------------------------------------------------------------
async function submit(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return;
  hideSuggest();
  chatInput.value = "";
  autoResize();
  if (!activeSession()) createSession({ title: `Session ${new Date().toLocaleDateString()}` });

  pushMessage({ role: "user", text });

  if (looksLikeReference(text)) {
    const bubble = appendBubble("assistant", h("span", { class: "muted" }, "Looking up passage…"));
    try {
      const payload = await fetchScripture(text);
      const data = { type: "scripture", query: text, payload };
      fillBubble(bubble, data);
      persist({ role: "assistant", data, text: plainScripture(payload) });
    } catch (error) {
      const data = { type: "error", message: error.message };
      fillBubble(bubble, data);
      persist({ role: "assistant", data, text: error.message });
    }
    return;
  }

  const data = buildLookupData(text);
  const bubble = appendBubble("assistant", renderResult(data));
  const msg = persist({ role: "assistant", data, text: plainLookup(data) });
  scrollToBottom();

  if (settings.autoMt && needsMt(data) && text.length <= AUTO_MT_MAX_CHARS) {
    await runMt(data, bubble, msg);
  }
}

function buildLookupData(text) {
  const g = getGlossary();
  const r = g.lookup(text);
  const counts = new Map();
  const found = [];
  for (const m of r.found) {
    const key = m.entry.id;
    if (counts.has(key)) counts.get(key).count += 1;
    else {
      const item = { text: m.text, entry: snapshot(m.entry), count: 1 };
      counts.set(key, item);
      found.push(item);
    }
  }
  // 3억 5천만, 오천여 명, 11월 30일… worked out exactly (not AI). A word in your lists wins over a number reading.
  const number = r.exact.length && !/\d/.test(text) ? null : readNumber(text, { wonPerDollar: settings.wonPerDollar });
  return {
    type: "lookup",
    query: text,
    number,
    language: r.language,
    long: text.length > 40 || text.includes("\n"),
    sentence: text.length > 40 || text.includes("\n") || text.trim().split(/\s+/).length >= 3,
    exact: r.exact.map(snapshot),
    found,
    suggestions: r.suggestions.map((e) => ({ ko: e.ko, en: e.en })),
    mt: null,
  };
}

// Machine-translate only when your lists didn't fully answer it (single words matched via conjugation count as answered).
const needsMt = (data) => !data.number && data.exact.length === 0 && (data.found.length === 0 || data.sentence || data.long);

// Never wait on nothing: after a few seconds offer "Try again"; after 30 seconds stop and say so.
const MT_SLOW_MS = 6000;
const MT_GIVE_UP_MS = 30000;
const mtWaiting = new Map(); // attempt id → AbortController, while the request is out

async function runMt(data, bubble, msg) {
  mtWaiting.get(data.mt?.id)?.abort(); // "Try again" while still waiting: drop the old request
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const controller = new AbortController();
  mtWaiting.set(id, controller);
  const hints = [...data.exact, ...data.found.map((f) => f.entry)].map((e) => ({ ko: e.ko, en: e.senses[0]?.en ?? "" }));
  data.mt = { loading: true, id };
  fillBubble(bubble, data);
  let timedOut = false;
  const slow = setTimeout(() => {
    if (data.mt?.id !== id) return;
    data.mt.slow = true;
    fillBubble(bubble, data, { scroll: false });
  }, MT_SLOW_MS);
  const giveUp = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, MT_GIVE_UP_MS);
  try {
    // The pastor's own phrases in it ("영적 문제" → "spiritual problems"), from their profile: softer hints than the glossary.
    const profile = profileFor(sessionOf(msg)?.speaker, speakerProfiles());
    const r = await machineTranslate(data.query, data.language, hints, { signal: controller.signal, speakerHints: speakerHints(data.query, profile, getGlossary()) });
    if (data.mt?.id !== id) return; // a newer try replaced this one
    const g = getGlossary();
    const suggestions = (r.suggestions ?? []).map((s) => {
      const entry = data.language === "ko" ? g.get(s.term) : null;
      return { term: s.term, translation: s.translation, entry: entry ? snapshot(entry) : null };
    });
    const glossaryEntry = suggestions.find((s) => s.entry)?.entry ?? null; // AI's guess is a word you already have
    data.mt = { text: r.translatedText, provider: r.provider, corrected: r.corrected ?? null, suggestions, glossaryEntry, saved: null };
    if (!glossaryEntry && !data.sentence && !data.long && isShortTerm(data.query)) data.mt.saved = await saveAiWord(data, r);
  } catch (error) {
    if (data.mt?.id !== id) return;
    data.mt = { error: timedOut ? `No answer after ${MT_GIVE_UP_MS / 1000} seconds.` : error.message, detail: error.detail || "" };
  } finally {
    clearTimeout(slow);
    clearTimeout(giveUp);
    mtWaiting.delete(id);
  }
  fillBubble(bubble, data);
  msg.text = plainLookup(data);
  saveSession(sessionOf(msg));
}

/** Single-word AI answers go to the Glossary as "AI · unreviewed" so you can check them later. */
async function saveAiWord(data, r) {
  const isKo = data.language === "ko";
  const ko = isKo ? r.corrected ?? data.query : r.translatedText.split(" / ")[0].trim();
  const en = isKo ? r.translatedText : r.corrected ?? data.query;
  if (!ko || !en || getGlossary().get(ko)) return null;
  const note = isKo
    ? `AI suggestion (${r.provider})${r.corrected ? ` — you typed “${data.query}”` : ""}`
    : `AI suggestion (${r.provider}) from English “${en}”: ${r.translatedText}`;
  try {
    await addCustomWord({ ko, en, note, alt: isKo && r.corrected ? [data.query] : undefined, status: "ai" });
    return { ko, en };
  } catch {
    return null; // saving is a convenience — never block the answer
  }
}

// ---------------------------------------------------------------------------
// Rendering results
// ---------------------------------------------------------------------------
function renderResult(data) {
  if (data.type === "scripture") {
    return h(
      "div",
      {},
      h(
        "div",
        { class: "scripture-top" },
        h("div", { class: "source-label scripture" }, `📖 ${data.payload.english?.short ?? "English"} · ${data.payload.korean?.short ?? "Korean"}`),
        passagePinButton(data.query)
      ),
      renderPassages(data.payload, { controls: (p, i) => scriptureControls(data, p, i) })
    );
  }
  if (data.type === "error") return h("div", { class: "note" }, data.message);
  if (data.type !== "lookup") return h("div", {}, data.text ?? "");

  const box = h("div", {});
  const hasGlossary = data.exact.length || data.found.length;
  const sentence = Boolean(data.sentence || data.long);
  if (data.number) {
    box.append(renderNumber(data.number));
    if (!hasGlossary) return box; // nothing else to say (and no AI needed)
  }

  // A sentence: the translation is the main answer, your terms go underneath.
  if (sentence && !data.exact.length) {
    box.append(renderMt(data, { sentence: true }));
    if (data.found.length) {
      box.append(h("div", { class: "source-label glossary", style: "margin-top:12px" }, `✓ Your terms in this sentence (${data.found.length})`));
      box.append(renderFoundTable(data));
      if (data.long) {
        box.append(h("div", { class: "row-actions" }, h("button", { class: "ghost-btn small", onclick: (e) => makeDeck(data, e.target) }, "Make flashcards from these")));
      }
    }
    return box;
  }

  if (data.exact.length) {
    if (data.exact.every((e) => e.ai)) {
      box.append(h("div", { class: "source-label mt" }, "🤖 AI suggestion saved earlier — not reviewed yet"));
      data.exact.forEach((e) => box.append(entryWithPin(e)));
      box.append(reviewButtons(data.exact[0]));
    } else {
      box.append(h("div", { class: "source-label glossary" }, "✓ Your word lists"));
      data.exact.forEach((e) => box.append(entryWithPin(e)));
    }
  } else if (data.found.length > 1 || (data.found.length && data.language === "en")) {
    box.append(h("div", { class: "source-label glossary" }, `✓ ${data.found.length} word${data.found.length > 1 ? "s" : ""} from your lists`));
    box.append(renderFoundTable(data));
  } else if (data.found.length) {
    box.append(h("div", { class: "source-label glossary" }, `✓ Matched “${data.found[0].text}” in your lists`));
    data.found.forEach((f) => box.append(entryWithPin(f.entry)));
  } else {
    box.append(h("div", { class: "source-label none" }, "Not in your word lists"));
  }

  if (data.suggestions.length) {
    box.append(
      h(
        "div",
        { class: "live-suggest", style: "padding:8px 0 0" },
        h("span", { class: "muted small" }, hasGlossary ? "Related:" : "Did you mean:"),
        data.suggestions.map((s) => h("button", { class: "chip", onclick: () => submit(s.ko) }, h("b", {}, s.ko), h("span", { class: "en" }, trim(s.en, 32))))
      )
    );
  }

  if (!data.exact.length) box.append(renderMt(data, { sentence: false }));
  return box;
}

function renderFoundTable(data) {
  return h(
    "table",
    { class: "scan-table" },
    data.found.map((f) =>
      h(
        "tr",
        {},
        h("td", {}, f.entry.ko, f.count > 1 ? h("span", { class: "count" }, ` ×${f.count}`) : null, pinButton(pinItem(f.entry), { compact: true })),
        h(
          "td",
          {},
          f.entry.senses.map((s) => s.en).join(" · "),
          f.entry.ai ? h("span", { class: "badge ai" }, "AI · unreviewed") : null,
          ...[...new Set(f.entry.senses.map((s) => s.note).filter(Boolean))].map((n) => h("div", { class: "note" }, "ⓘ ", n))
        )
      )
    )
  );
}

/** The AI box — always visually separate from your glossary. */
function renderMt(data, { sentence }) {
  const mt = data.mt;
  if (mt?.loading && mtWaiting.has(mt.id)) {
    return h(
      "div",
      { class: "mt-box" },
      h("span", { class: "muted small mt-waiting" }, sentence ? "AI is translating…" : "Asking AI…", mt.slow ? " Taking longer than usual." : ""),
      mt.slow ? h("div", { class: "row-actions" }, retryMtButton(data)) : null
    );
  }
  if (mt?.loading || mt?.error) {
    // Failed, timed out, or cut off (the app was closed or reloaded while waiting).
    return h(
      "div",
      { class: "mt-box mt-failed" },
      h("div", { class: "source-label mt-fail" }, "⚠ AI didn't answer"),
      h("div", { class: "muted small", title: mt.detail || "" }, mt.error ?? "The app was closed or reloaded while waiting."),
      h(
        "div",
        { class: "row-actions" },
        retryMtButton(data),
        sentence ? null : h("button", { class: "ghost-btn small", type: "button", onclick: (e) => e.currentTarget.replaceWith(saveWordControls(data, true)) }, "Add to my words")
      )
    );
  }

  if (mt?.text) {
    const box = h("div", { class: "mt-box" });
    const suggestions = mt.suggestions ?? (mt.corrected ? [{ term: mt.corrected }] : []);
    box.append(
      h(
        "div",
        { class: "source-label mt", title: `AI model: ${mt.provider}` },
        sentence ? "🤖 AI translation (uses your terms) — verify" : "🤖 AI suggestion — verify"
      )
    );
    if (mt.glossaryEntry) {
      // The AI thinks you meant a word that's already in your lists: show YOUR entry.
      box.append(h("div", { class: "muted small" }, "Did you mean ", h("b", {}, mt.glossaryEntry.ko), "? It's in your word lists:"));
      box.append(entryWithPin(mt.glossaryEntry));
      return box;
    }
    if (suggestions.length) {
      box.append(
        h(
          "div",
          { class: "live-suggest", style: "padding:0 0 6px" },
          h("span", { class: "muted small" }, data.language === "ko" ? "Did you mean (AI guess):" : "Did you mean:"),
          suggestions.map((s) =>
            h("button", { class: "chip", onclick: () => submit(s.term) }, h("b", {}, s.term), s.translation ? h("span", { class: "en" }, trim(s.translation, 30)) : null)
          )
        )
      );
    }
    box.append(h("div", { class: "mt-text" }, mt.corrected && data.language === "ko" ? `${mt.corrected}: ${mt.text}` : mt.text));
    if (!sentence) {
      const isKo = data.language === "ko";
      const ko = isKo ? mt.corrected ?? data.query : mt.text.split(" / ")[0].trim();
      box.append(h("div", { class: "row-actions" }, pinButton({ ko, en: isKo ? mt.text : mt.corrected ?? data.query, ai: true })));
    }
    if (mt.saved) {
      box.append(h("div", { class: "muted small", style: "margin-top:6px" }, "Saved to Glossary for review later — or confirm now:"));
      box.append(reviewButtons({ ko: mt.saved.ko, en: mt.saved.en, senses: [{ en: mt.saved.en, note: "" }] }));
    } else if (!sentence) {
      box.append(saveWordControls(data));
    }
    return box;
  }

  return h(
    "div",
    { class: "row-actions" },
    h(
      "button",
      {
        class: "ghost-btn small",
        onclick: (e) => {
          const bubbleEl = e.target.closest(".chat-bubble");
          runMt(data, bubbleEl, findMsgForBubble(bubbleEl) ?? { text: "" });
        },
      },
      sentence ? "Translate sentence (AI)" : "Ask AI"
    ),
    sentence ? null : h("button", { class: "ghost-btn small", onclick: (e) => e.target.replaceWith(saveWordControls(data, true)) }, "Add to my words")
  );
}

function retryMtButton(data) {
  return h(
    "button",
    {
      class: "ghost-btn small",
      type: "button",
      onclick: (e) => {
        const bubbleEl = e.currentTarget.closest(".chat-bubble");
        runMt(data, bubbleEl, findMsgForBubble(bubbleEl) ?? { text: "" });
      },
    },
    "Try again"
  );
}

/** Optional in-the-moment review of an AI word (otherwise review later in the Glossary tab). */
function reviewButtons(entry) {
  const row = h("div", { class: "row-actions" });
  row.append(
    h(
      "button",
      {
        class: "ghost-btn small grade-easy",
        onclick: async () => {
          await confirmAiWord(entry.ko);
          row.replaceWith(h("div", { class: "source-label glossary" }, "✓ Confirmed — permanent in your glossary"));
        },
      },
      "✓ Correct"
    ),
    h(
      "button",
      {
        class: "ghost-btn small",
        onclick: () => row.replaceWith(editWordForm(entry.ko, entry.senses?.[0]?.en ?? entry.en ?? "", "")),
      },
      "Edit"
    )
  );
  return row;
}

function editWordForm(ko, en, note) {
  const form = h(
    "form",
    {
      class: "inline-form",
      onsubmit: async (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        try {
          await addCustomWord({ ko: fd.get("ko"), en: fd.get("en"), note: fd.get("note"), replaces: ko });
          form.replaceWith(h("div", { class: "source-label glossary" }, "✓ Saved — permanent in your glossary"));
        } catch (error) {
          form.append(h("div", { class: "note" }, error.message));
        }
      },
    },
    h("input", { name: "ko", value: ko, placeholder: "한국어", required: true }),
    h("input", { name: "en", value: en, placeholder: "English", required: true }),
    h("input", { name: "note", value: note, placeholder: "note (optional)" }),
    h("button", { class: "pill-btn small", type: "submit" }, "Save")
  );
  return form;
}

function saveWordControls(data, open = false) {
  const isKo = data.language === "ko";
  const form = editWordForm(isKo ? data.mt?.corrected ?? data.query : data.mt?.text ?? "", isKo ? data.mt?.text ?? "" : data.query, "");
  if (open) return form;
  const btn = h("button", { class: "ghost-btn small", type: "button", onclick: () => btn.replaceWith(form) }, "Save as my word");
  return h("div", { class: "row-actions" }, btn);
}

function makeDeck(data, button) {
  const s = activeSession();
  const title = `${s?.title ?? "Scan"} — ${new Date().toLocaleDateString()}`;
  const id = `deck-${Date.now()}`;
  setItem("decks", id, { id, title, words: data.found.map((f) => f.entry.ko) });
  button.textContent = `✓ Deck saved: “${title}” (Flashcards tab)`;
  button.disabled = true;
  document.dispatchEvent(new CustomEvent("decks-changed"));
}

// ---------------------------------------------------------------------------
// Live suggestions while typing (instant, offline, deterministic)
// ---------------------------------------------------------------------------
function updateSuggest() {
  const text = chatInput.value.trim();
  liveSuggest.innerHTML = "";
  if (!text || text.length > 30 || text.includes("\n")) return hideSuggest();
  const parsed = parseReferences(text);
  if (parsed?.refs.length) {
    liveSuggest.append(
      h("span", { class: "chip", onclick: () => submit(text) }, "📖 ", parsed.refs.map((r) => `${formatReference(r)} · ${formatReference(r, "ko")}`).join("; "), h("span", { class: "en" }, "  ↵"))
    );
    liveSuggest.hidden = false;
    return;
  }
  // Same rule as pressing Enter: a word in your lists (셋 = Seth) wins over a number reading.
  const number = getGlossary().get(text) && !/\d/.test(text) ? null : readNumber(text, { wonPerDollar: settings.wonPerDollar });
  if (number) {
    liveSuggest.append(h("button", { class: "chip number-chip", type: "button", onclick: () => submit(text) }, "🔢 ", h("b", {}, number.title), number.lines[0] ? h("span", { class: "en" }, trim(number.lines[0], 40)) : null));
  }
  const results = getGlossary().autocomplete(text, 7);
  if (!results.length && !number) return hideSuggest();
  results.forEach((e) =>
    liveSuggest.append(
      h("button", { class: "chip", type: "button", onclick: () => submit(e.ko) }, h("b", {}, e.ko), h("span", { class: "en" }, trim(e.en, 40)))
    )
  );
  liveSuggest.hidden = false;
}
function hideSuggest() {
  liveSuggest.hidden = true;
  liveSuggest.innerHTML = "";
}

// ---------------------------------------------------------------------------
// Transcript / sessions
// ---------------------------------------------------------------------------
function pushMessage(msg) {
  appendBubble(msg.role, msg.text);
  persist(msg);
  scrollToBottom();
}

function persist(msg) {
  const s = activeSession();
  const stored = { ...msg, timestamp: Date.now() };
  if (s) {
    s.transcript.push(stored);
    saveSession(s);
  }
  return stored;
}

function findMsgForBubble(bubble) {
  const s = activeSession();
  const idx = [...chatLog.querySelectorAll(".chat-bubble")].indexOf(bubble);
  return s?.transcript[idx] ?? null;
}

function appendBubble(role, content) {
  chatLog.querySelector(".chat-empty")?.remove();
  const li = h("li", { class: `chat-bubble ${role}` }, role === "user" ? null : h("div", { class: "chat-meta" }, role === "system" ? "System" : "Helper"));
  const body = h("div", { class: "chat-text" });
  if (content instanceof Node) body.append(content);
  else body.textContent = content;
  li.append(body);
  chatLog.append(li);
  scrollToBottom();
  return li;
}

function fillBubble(bubble, data, { scroll = true } = {}) {
  const body = bubble?.querySelector(".chat-text");
  if (!body) return;
  body.replaceChildren(renderResult(data));
  if (scroll) scrollToBottom();
}

function renderChatLog() {
  chatLog.innerHTML = "";
  const s = activeSession();
  if (!s || s.transcript.length === 0) {
    chatLog.append(
      h(
        "li",
        { class: "chat-empty" },
        h("h2", { class: "empty-title" }, "Type what you hear. ", h("em", {}, "Your lists answer first.")),
        h("p", {}, "Korean or English words and phrases match as you type."),
        h("p", {}, "Scripture: ", h("kbd", {}, "롬 8:28"), " ", h("kbd", {}, "요 3장 16-18절"), " ", h("kbd", {}, "Eph 6:10-18; Jas 4:7")),
        h("p", {}, "Before the service, paste the sermon notes or bulletin to see every glossary word in it and turn them into flashcards.")
      )
    );
    return;
  }
  for (const msg of s.transcript) {
    if (msg.data) appendBubble(msg.role, renderResult(msg.data));
    else appendBubble(msg.role, msg.text);
  }
  scrollToBottom(true);
}

function renderSessionInfo() {
  const s = activeSession();
  $("sessionTitle").textContent = s ? s.title : "No session selected";
  const scr = $("sessionScripture");
  scr.hidden = !s?.scripture;
  scr.textContent = s?.scripture ? `📖 ${s.scripture}` : "";
  scr.title = "Show this passage";
  $("sessionSpeaker").textContent = s?.speaker ? `· ${s.speaker}` : "";
}

function renderAll() {
  renderSessionInfo();
  renderPins();
  renderChatLog();
  if (sessionDialog.open && sessionView === "history") renderHistory();
}

function setActive(id) {
  activeSessionId = id;
  save("cih.activeSession", activeSessionId);
  renderAll();
}

function createSession({ title, scripture = "", speaker = "" }) {
  const s = {
    id: crypto.randomUUID?.() ?? `session-${Date.now()}`,
    title,
    scripture,
    speaker,
    transcript: [],
    // The passage is pinned to the top from the start.
    passages: passageLabels(scripture) ? [scripture] : [],
    createdAt: Date.now(),
  };
  sessions.push(s);
  saveSession(s);
  setActive(s.id);
  return s;
}

// ---------------------------------------------------------------------------
// The Sessions box has three pages: "new" (the form), "history" (past sessions,
// with search, sort and a speaker filter) and "edit" (the same form for one session).
// ---------------------------------------------------------------------------
let sessionView = "new";
let editingId = null;
let editFrom = null; // "history" when Edit was tapped there, so Back goes back to it
let historyQuery = "";
let historySort = load("cih.sessionSort", "newest");
let historySpeaker = load("cih.sessionSpeaker", "");
const EMPTY_AFTER_MS = 7 * 24 * 3600 * 1000;

function initSessionDialog() {
  $("sessionForm").addEventListener("submit", onSaveSession);
  $("sessionCloseBtn").addEventListener("click", () => sessionDialog.close());
  closeOnOutsideTap(sessionDialog);
  closeOnOutsideTap(passageDialog);
  document.addEventListener("speakers-changed", () => sessionDialog.open && sessionView !== "history" && renderSpeakerChoices());
  $("sessionBackBtn").addEventListener("click", () => (sessionView === "edit" ? leaveEdit() : showSessionView("new")));
  $("historyBtn").addEventListener("click", () => (sessionView === "edit" ? leaveEdit() : showSessionView("history")));
  $("newScripture").addEventListener("input", renderScripturePreview);
  $("speakerSelect").addEventListener("change", (e) => {
    const input = $("newSpeaker");
    const someoneNew = e.target.value === NEW_SPEAKER;
    input.value = someoneNew ? "" : e.target.value;
    input.hidden = !someoneNew;
    if (someoneNew) input.focus();
  });
  $("speakerFilter").addEventListener("change", (e) => {
    historySpeaker = e.target.value;
    save("cih.sessionSpeaker", historySpeaker);
    renderHistory();
  });
  const sort = $("sessionSort");
  sort.append(...SORTS.map(([value, label]) => h("option", { value }, label)));
  sort.addEventListener("change", () => {
    historySort = sort.value;
    save("cih.sessionSort", historySort);
    renderHistory();
  });
  $("sessionSearch").addEventListener("input", (e) => {
    historyQuery = e.target.value;
    renderHistory();
  });
  sessionDialog.addEventListener("close", () => {
    resetSessionForm();
    sessionView = "new";
  });
}

function openSessionDialog(view = "new") {
  showSessionView(view);
  if (!sessionDialog.open) sessionDialog.showModal?.();
}

function showSessionView(view) {
  sessionView = view;
  const history = view === "history";
  const editing = view === "edit" ? sessions.find((s) => s.id === editingId) : null;
  $("sessionForm").hidden = history;
  $("sessionHistory").hidden = !history;
  $("sessionCard").classList.toggle("tall", history);
  $("sessionBackBtn").hidden = view === "new" || (view === "edit" && editFrom !== "history");
  $("sessionDialogTitle").textContent = history ? "History" : editing ? "Edit session" : "New session";
  $("sessionDialogHint").textContent = history
    ? "Tap a session to open it."
    : editing
      ? "Rename it, or change its passage or speaker."
      : "One for each service. Its lookups and pins stay with it.";
  $("createSessionBtn").textContent = editing ? "Save changes" : "Create & open";
  $("exportRow").hidden = !editing;
  const historyBtn = $("historyBtn");
  historyBtn.textContent = editing ? "Cancel" : `History · ${sessions.length}`;
  historyBtn.hidden = !editing && !sessions.length;
  if (history) {
    $("sessionSearch").value = historyQuery;
    renderHistory();
  } else {
    renderScripturePreview();
    renderSpeakerChoices();
  }
  sessionDialog.querySelector(".sheet-body").scrollTop = 0;
}

/** Under the passage field: what the app reads it as (and that it will be pinned). */
function renderScripturePreview() {
  const value = $("newScripture").value.trim();
  const labels = value ? passageLabels(value) : null;
  const el = $("scripturePreview");
  el.hidden = !value;
  el.classList.toggle("warn", Boolean(value && !labels));
  el.textContent = labels ? `📖 ${labels.en} · ${labels.ko}. Pinned to the top of the session.` : value ? "Not a passage the app can read. It's kept as a note." : "";
}

/**
 * Speaker: a dropdown of the speakers you've had (most recent first), then the pastors from your sermon videos,
 * and "Someone new…" for a name you haven't used yet, which shows the name box. With nobody yet there's just the box.
 * A session with a speaker adds to their flashcard deck; a new name starts one.
 */
const NEW_SPEAKER = "__someone_new__";
function renderSpeakerChoices() {
  const speakers = allSpeakers(sessions, speakerProfiles());
  const select = $("speakerSelect");
  const input = $("newSpeaker");
  const current = speakerKey(input.value);
  const known = speakers.find((sp) => sp.keys.includes(current));
  const option = (sp) => h("option", { value: sp.name }, speakerLabel(sp));
  const had = speakers.filter((sp) => sp.count);
  const fromVideos = speakers.filter((sp) => !sp.count);
  select.hidden = !speakers.length;
  select.replaceChildren(
    h("option", { value: "" }, "Choose a speaker"),
    ...(had.length && fromVideos.length ? [h("optgroup", { label: "Your sessions" }, ...had.map(option)), h("optgroup", { label: "From your sermon videos" }, ...fromVideos.map(option))] : speakers.map(option)),
    h("option", { value: NEW_SPEAKER }, "Someone new…")
  );
  select.value = known ? known.name : current ? NEW_SPEAKER : "";
  if (known) input.value = known.name; // same spelling as before, so History groups them
  input.hidden = Boolean(speakers.length) && select.value !== NEW_SPEAKER;
}

function renderHistory() {
  $("sessionSort").value = historySort;
  const speakers = allSpeakers(sessions, speakerProfiles()).filter((sp) => sp.count);
  const chosen = historySpeaker ? speakers.find((sp) => sp.key === historySpeaker || sp.keys.includes(historySpeaker)) : null;
  historySpeaker = chosen?.key ?? "";
  const filter = $("speakerFilter");
  filter.hidden = !speakers.length;
  filter.replaceChildren(
    h("option", { value: "" }, `All speakers · ${sessions.length}`),
    ...speakers.map((sp) => h("option", { value: sp.key }, `${speakerLabel(sp)} · ${sp.count}`))
  );
  filter.value = historySpeaker;

  const list = $("sessionList");
  list.replaceChildren();
  if (!sessions.length) return list.append(h("p", { class: "muted small" }, "No sessions yet."));
  const shown = sortSessions(filterSessions(sessions, { query: historyQuery, speaker: chosen?.keys ?? "" }), historySort);
  if (!shown.length) {
    list.append(
      h("p", { class: "muted small" }, "No sessions match."),
      h("button", { class: "ghost-btn small", type: "button", onclick: clearHistoryFilters }, "Show all sessions")
    );
    return;
  }
  if (shown.length < sessions.length) list.append(h("p", { class: "muted small history-count" }, `Showing ${shown.length} of ${sessions.length}`));
  for (const g of groupByMonth(shown, historySort)) {
    if (g.label) list.append(h("h3", { class: "history-month" }, g.label));
    g.items.forEach((s) => list.append(sessionRow(s)));
  }
  // Sessions made by accident pile up: offer to clear the ones that were never used.
  const empty = emptySessions();
  if (empty.length >= 2) {
    list.append(
      h(
        "div",
        { class: "history-foot" },
        h("button", { class: "ghost-btn small", type: "button", onclick: deleteEmptySessions }, `Delete ${empty.length} unused sessions`),
        h("span", { class: "muted small" }, "Nothing looked up or pinned, more than a week old.")
      )
    );
  }
}

function clearHistoryFilters() {
  historyQuery = "";
  historySpeaker = "";
  save("cih.sessionSpeaker", "");
  $("sessionSearch").value = "";
  renderHistory();
}

const emptySessions = () =>
  sessions.filter((s) => s.id !== activeSessionId && !s.transcript.length && !s.pins?.length && Date.now() - createdOf(s) > EMPTY_AFTER_MS);

function deleteEmptySessions() {
  const empty = emptySessions();
  if (!empty.length || !confirm(`Delete ${empty.length} sessions that were never used?`)) return;
  const ids = new Set(empty.map((s) => s.id));
  sessions = sessions.filter((s) => !ids.has(s.id));
  ids.forEach((id) => removeItem("sessions", id));
  renderAll();
  showSessionView("history");
}

const shortDate = (t) => (t ? new Date(t).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(historySort === "title" ? { year: "numeric" } : {}) }) : "");

function sessionRow(s) {
  const labels = passageLabels(s.scripture);
  const n = lookupCount(s);
  const when = historySort === "used" ? `used ${shortDate(lastUsed(s))}` : shortDate(createdOf(s));
  const open = () => {
    setActive(s.id);
    sessionDialog.close();
  };
  return h(
    "div",
    {
      class: `session-item${s.id === activeSessionId ? " active" : ""}`,
      role: "button",
      tabindex: "0",
      onclick: open,
      onkeydown: (e) => e.key === "Enter" && e.target === e.currentTarget && open(),
    },
    h(
      "div",
      { class: "session-meta" },
      h("span", { class: "session-name" }, s.title, s.id === activeSessionId ? h("span", { class: "badge open-badge" }, "Open") : null),
      h("span", { class: "muted small" }, [labels ? `📖 ${labels.en}` : s.scripture, s.speaker, when, n ? `${n} lookup${n === 1 ? "" : "s"}` : "unused"].filter(Boolean).join(" · "))
    ),
    h(
      "div",
      { class: "session-item-actions" },
      h(
        "button",
        {
          class: "edit-btn",
          type: "button",
          title: "Rename, or change the passage or speaker",
          onclick: (e) => {
            e.stopPropagation();
            startEditing(s, "history");
          },
        },
        "Edit"
      ),
      h(
        "button",
        {
          class: "del-btn",
          type: "button",
          title: "Delete session",
          onclick: (e) => {
            e.stopPropagation();
            if (!confirm(`Delete “${s.title}” and its history?`)) return;
            sessions = sessions.filter((x) => x.id !== s.id);
            removeItem("sessions", s.id);
            if (activeSessionId === s.id) setActive(sessions[sessions.length - 1]?.id ?? null);
            else renderAll();
            showSessionView("history");
          },
        },
        "Delete"
      )
    )
  );
}

function startEditing(s, from = null) {
  editingId = s.id;
  editFrom = from;
  $("newTitle").value = s.title ?? "";
  $("newScripture").value = s.scripture ?? "";
  $("newSpeaker").value = s.speaker ?? "";
  openSessionDialog("edit");
  $("newTitle").focus();
  $("newTitle").select();
}

function leaveEdit() {
  const from = editFrom;
  resetSessionForm();
  if (from === "history") showSessionView("history");
  else sessionDialog.close();
}

function resetSessionForm() {
  editingId = null;
  editFrom = null;
  ["newTitle", "newScripture", "newSpeaker"].forEach((id) => ($(id).value = ""));
}

function onSaveSession(e) {
  e.preventDefault();
  const title = $("newTitle").value.trim();
  const scripture = $("newScripture").value.trim();
  const speaker = $("newSpeaker").value.trim().replace(/\s+/g, " ");
  const editing = sessionView === "edit" && sessions.find((s) => s.id === editingId);
  if (editing) {
    if (scripture !== (editing.scripture ?? "")) {
      // A new passage replaces the old one in the pins.
      const old = passageKey(editing.scripture ?? "");
      editing.passages = (editing.passages ?? []).filter((q) => passageKey(q) !== old);
      if (passageLabels(scripture) && !editing.passages.some((q) => passageKey(q) === passageKey(scripture))) editing.passages.unshift(scripture);
    }
    Object.assign(editing, { title: title || editing.title, scripture, speaker });
    saveSession(editing);
    renderAll();
    leaveEdit();
    return;
  }
  createSession({ title: title || `Session ${new Date().toLocaleDateString()}`, scripture, speaker });
  sessionDialog.close();
  if (scripture && looksLikeReference(scripture)) submit(scripture);
}

function exportSession(s = activeSession()) {
  if (!s) return;
  const lines = [`# ${s.title}`, ""];
  if (s.scripture) lines.push(`**Scripture:** ${s.scripture}  `);
  if (s.speaker) lines.push(`**Speaker:** ${s.speaker}  `);
  lines.push(`**Date:** ${new Date(s.createdAt ?? Date.now()).toLocaleString()}`, "");
  if (s.passages?.length) lines.push(`**Pinned passages:** ${s.passages.map((q) => passageLabels(q)?.en ?? q).join("; ")}`, "");
  if (s.pins?.length) lines.push(`**Pinned:** ${s.pins.map((p) => `${p.ko} (${pinMeaning(p).en})`).join(", ")}`, "");
  for (const m of s.transcript) {
    lines.push(m.role === "user" ? `**▸ ${m.text}**` : m.text, "");
  }
  download(`${s.title.replace(/[^\p{L}\p{N}]+/gu, "-")}.md`, lines.join("\n"), "text/markdown");
}

// ---------------------------------------------------------------------------
// Numbers: 3억 5천만 → 350 million (worked out, not AI)
// ---------------------------------------------------------------------------
function renderNumber(n) {
  return h(
    "div",
    { class: "number-box" },
    h("div", { class: "source-label number" }, n.toKorean ? "🔢 In Korean" : "🔢 Number"),
    h("div", { class: "number-title", lang: n.toKorean ? "ko" : "en" }, n.title),
    ...n.lines.map((line) => h("div", { class: "number-line" }, line))
  );
}

// ---------------------------------------------------------------------------
// Scripture: add the next verse, the verse before, or the whole chapter to a passage on screen
// ---------------------------------------------------------------------------
function scriptureControls(data, p, i) {
  const button = (how, label) =>
    extendSegments(p, how) ? h("button", { class: "ghost-btn small", type: "button", onclick: (e) => extendScripture(data, i, how, e.currentTarget) }, label) : null;
  const buttons = [button("next", "＋ Next verse"), button("prev", "＋ Verse before"), button("chapter", "Whole chapter")].filter(Boolean);
  return buttons.length ? h("div", { class: "passage-more" }, ...buttons) : null;
}

async function extendScripture(data, i, how, button) {
  const segments = extendSegments(data.payload.passages[i], how);
  const body = button.closest(".chat-text");
  const row = button.closest(".passage-more");
  if (!segments || !body) return;
  row.querySelectorAll("button").forEach((b) => (b.disabled = true));
  // Keep the verse you were reading where it is on screen while verses are added above it.
  const passageEl = () => body.querySelectorAll(".passage")[i];
  const anchorRef = passageEl()?.querySelector(".verse")?.dataset.ref;
  const anchorTop = passageEl()?.querySelector(".verse")?.getBoundingClientRect().top;
  try {
    const query = passagesQuery(data.payload.passages, i, segments);
    const payload = await fetchScripture(query);
    data.query = query;
    data.payload = payload;
    body.replaceChildren(renderResult(data));
    const el = passageEl();
    if (how === "next") {
      // The new verse and the buttons under it, so you can keep tapping "Next verse".
      (el?.querySelector(".passage-more") ?? el?.querySelector(".verse:last-child"))?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    } else if (anchorRef && anchorTop !== undefined) {
      const same = el?.querySelector(`.verse[data-ref="${anchorRef}"]`);
      if (same) chatLog.scrollTop += same.getBoundingClientRect().top - anchorTop;
    }
    const msg = sessions.flatMap((s) => s.transcript).find((m) => m.data === data);
    if (msg) {
      msg.text = plainScripture(payload);
      saveSession(sessionOf(msg));
    }
  } catch (error) {
    row.querySelectorAll("button").forEach((b) => (b.disabled = false));
    row.querySelector(".note")?.remove();
    row.append(h("span", { class: "note" }, error.message));
  }
}

// ---------------------------------------------------------------------------
// Pinned words: a strip at the top for this session's key words (synced with the session)
// ---------------------------------------------------------------------------
const PIN_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 3.5h5l-.8 6.2 3.3 3.3H7l3.3-3.3z" /><path d="M12 13v7.5" /></svg>';
const icon = (svg) => {
  const span = h("span", { class: "icon" });
  span.innerHTML = svg; // fixed string above
  return span;
};
const pinsOf = () => activeSession()?.pins ?? [];
const isPinned = (ko) => pinsOf().some((p) => p.ko === ko);
const pinItem = (e) => ({ ko: e.ko, en: e.senses.map((s) => s.en).join(" · "), ...(e.ai ? { ai: true } : {}) });

/** A pin's meaning from your lists as they are now (so a word you've since confirmed or fixed shows that). */
function pinMeaning(p) {
  const e = getGlossary().get(p.ko);
  if (e && !(e.ai && !p.ai)) return { en: e.senses.map((s) => s.en).join(" · "), ai: e.ai };
  return { en: p.en, ai: Boolean(p.ai) };
}

function togglePin(item) {
  const s = activeSession() ?? createSession({ title: `Session ${new Date().toLocaleDateString()}` });
  const pins = (s.pins ??= []);
  const at = pins.findIndex((p) => p.ko === item.ko);
  if (at >= 0) pins.splice(at, 1);
  else pins.push({ ko: item.ko, en: item.en, ...(item.ai ? { ai: true } : {}) });
  saveSession(s);
  renderPins();
  if (at < 0) pinBar.querySelector(".pin-scroll")?.scrollTo({ left: 1e6, behavior: "smooth" }); // show the new one
  for (const b of chatLog.querySelectorAll(".pin-btn[data-pin]")) setPinButton(b, isPinned(b.dataset.pin));
}

function setPinButton(b, on) {
  b.setAttribute("aria-pressed", String(on));
  b.title = on ? "Pinned to the top of this session (tap to unpin)" : "Pin to the top of this session";
  const label = b.querySelector(".label");
  if (label) label.textContent = on ? "Pinned" : "Pin";
}

function pinButton(item, { compact = false } = {}) {
  const b = h("button", { class: `pin-btn${compact ? " compact" : ""}`, type: "button", dataset: { pin: item.ko }, onclick: () => togglePin(item) }, icon(PIN_ICON), compact ? null : h("span", { class: "label" }));
  setPinButton(b, isPinned(item.ko));
  return b;
}

const entryWithPin = (e) => renderEntry(e, { head: pinButton(pinItem(e)) });

function renderPins() {
  const pins = pinsOf();
  const passages = passagesOf();
  pinBar.hidden = !pins.length && !passages.length;
  if (pinBar.hidden) return pinBar.replaceChildren();
  const scroll = pinBar.querySelector(".pin-scroll")?.scrollLeft ?? 0;
  const strip = h(
    "div",
    { class: "pin-scroll" },
    passages.map((q) => {
      const labels = passageLabels(q);
      return h(
        "div",
        { class: "pin passage" },
        h(
          "button",
          { class: "pin-word", type: "button", title: `${labels ? `${labels.en} · ${labels.ko}` : q}. Tap to read it.`, onclick: () => openPassage(q) },
          h("b", {}, "📖 ", labels?.en ?? q)
        ),
        h("button", { class: "pin-x", type: "button", "aria-label": `Unpin ${labels?.en ?? q}`, title: "Unpin", onclick: () => togglePassagePin(q) }, "×")
      );
    }),
    pins.map((p) => {
      const { en, ai } = pinMeaning(p);
      return h(
        "div",
        { class: `pin${ai ? " ai" : ""}` },
        h(
          "button",
          { class: "pin-word", type: "button", title: `${p.ko} — ${en}${ai ? " (AI, not reviewed)" : ""}. Tap to show it all.`, onclick: (e) => e.currentTarget.parentElement.classList.toggle("open") },
          h("b", { lang: "ko" }, p.ko),
          h("span", { class: "en" }, en)
        ),
        h("button", { class: "pin-x", type: "button", "aria-label": `Unpin ${p.ko}`, title: "Unpin", onclick: () => togglePin(p) }, "×")
      );
    })
  );
  pinBar.replaceChildren(h("span", { class: "pin-label", title: "Pinned for this session" }, icon(PIN_ICON), String(pins.length + passages.length)), strip);
  strip.scrollLeft = scroll;
}

// ---------------------------------------------------------------------------
// Pinned passages: the session's passage (pinned when the session is made) and any you pin.
// They sit first in the pin strip; tap one to read it without scrolling back through the chat.
// ---------------------------------------------------------------------------
const passageKey = (q) => passageLabels(q)?.en ?? String(q ?? "").trim();
const passagesOf = () => activeSession()?.passages ?? [];
const isPassagePinned = (q) => passagesOf().some((p) => passageKey(p) === passageKey(q));

function togglePassagePin(query) {
  const s = activeSession() ?? createSession({ title: `Session ${new Date().toLocaleDateString()}` });
  const list = (s.passages ??= []);
  const at = list.findIndex((p) => passageKey(p) === passageKey(query));
  if (at >= 0) list.splice(at, 1);
  else list.push(query);
  saveSession(s);
  renderPins();
  for (const b of chatLog.querySelectorAll(".pin-btn[data-passage]")) setPinButton(b, isPassagePinned(b.dataset.passage));
}

function passagePinButton(query) {
  const b = h("button", { class: "pin-btn", type: "button", dataset: { passage: query }, onclick: () => togglePassagePin(query) }, icon(PIN_ICON), h("span", { class: "label" }));
  setPinButton(b, isPassagePinned(query));
  return b;
}

const passageCache = new Map();
/** The passage's text: already on screen in this session, fetched before, or looked up now. */
async function passagePayload(query) {
  if (passageCache.has(query)) return passageCache.get(query);
  const shown = activeSession()?.transcript.find((m) => m.data?.type === "scripture" && passageKey(m.data.query) === passageKey(query));
  const payload = shown?.data.payload ?? (await fetchScripture(query));
  passageCache.set(query, payload);
  return payload;
}

async function openPassage(query) {
  const labels = passageLabels(query);
  const body = h("div", { class: "sheet-body passage-body", tabindex: "-1", autofocus: true }, h("p", { class: "muted small" }, "Loading…"));
  const pinned = isPassagePinned(query);
  passageDialog.replaceChildren(
    h(
      "div",
      { class: "modal-card sheet-card" },
      h(
        "header",
        { class: "sheet-head" },
        h("div", {}, h("h2", {}, labels?.en ?? query), labels ? h("p", { class: "muted small", lang: "ko" }, labels.ko) : null),
        h("button", { class: "cu-close", type: "button", title: "Close", "aria-label": "Close", onclick: () => passageDialog.close() }, "×")
      ),
      body,
      h(
        "footer",
        { class: "sheet-foot" },
        h(
          "button",
          {
            class: "ghost-btn small",
            type: "button",
            onclick: () => {
              togglePassagePin(query);
              passageDialog.close();
            },
          },
          pinned ? "Unpin" : "Pin to the top"
        ),
        h(
          "button",
          {
            class: "ghost-btn small",
            type: "button",
            onclick: () => {
              passageDialog.close();
              submit(query);
            },
          },
          "Show in the chat"
        )
      )
    )
  );
  passageDialog.showModal?.();
  try {
    body.replaceChildren(renderPassages(await passagePayload(query)));
  } catch (error) {
    body.replaceChildren(h("div", { class: "note" }, error.message));
  }
  body.scrollTop = 0;
}

// ---------------------------------------------------------------------------
function plainLookup(data) {
  const rows = [...data.exact, ...data.found.map((f) => f.entry)].map((e) => `${e.ko} — ${e.senses.map((s) => s.en).join(" · ")}`);
  if (data.number) rows.unshift(`${data.number.title}${data.number.lines.length ? ` (${data.number.lines.join("; ")})` : ""}`);
  if (data.mt?.text) rows.push(`(AI) ${data.mt.corrected ? `[did you mean ${data.mt.corrected}?] ` : ""}${data.mt.text}`);
  if (!rows.length) rows.push("Not in word lists." + (data.suggestions.length ? ` Similar: ${data.suggestions.map((s) => s.ko).join(", ")}` : ""));
  return rows.join("\n");
}

function plainScripture(payload) {
  return payload.passages
    .map((p) => [`${p.reference} (${p.referenceKo})`, ...p.verses.map((v) => `${v.verse} ${v.en}\n   ${v.ko}`)].join("\n"))
    .join("\n\n");
}

function trim(s, n) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function autoResize() {
  chatInput.style.height = "auto";
  chatInput.style.height = `${Math.min(chatInput.scrollHeight, 200)}px`;
}

function scrollToBottom(instant = false) {
  requestAnimationFrame(() => chatLog.scrollTo({ top: chatLog.scrollHeight, behavior: instant ? "auto" : "smooth" }));
}

