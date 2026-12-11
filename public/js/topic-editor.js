// Make a flashcard topic of your own, or edit / delete one you made (Flashcards → "＋ New topic").
import { deleteMyTopic, getGlossary, myTopics, saveMyTopic } from "./state.js";
import { closeOnOutsideTap, h } from "./dom.js";

const $ = (id) => document.getElementById(id);
const MAX_RESULTS = 30;

/** Opens the topic box. onDone(topicId) after saving, onDone(null) after deleting. A new topic can start with `words`. */
export function openTopicEditor(id, onDone = () => {}, { words: startWords = [] } = {}) {
  const dialog = $("topicDialog");
  const form = $("topicForm");
  const existing = id ? myTopics().find((t) => t.id === id) : null;
  const g = getGlossary();
  let words = (existing?.words ?? startWords).filter((ko) => g.get(ko));
  const has = (e) => words.some((ko) => g.get(ko)?.id === e.id);

  const name = h("input", { id: "topicName", maxlength: 60, placeholder: "e.g. Easter sermon, Romans 8", value: existing?.title ?? "", autocomplete: "off" });
  const count = h("span", { class: "muted" });
  const chips = h("div", { class: "topic-chips" });
  const search = h("input", { id: "topicSearch", type: "search", placeholder: "Search words — Korean or English", autocomplete: "off" });
  const results = h("div", { class: "topic-results" });

  const setWords = (next) => {
    words = next;
    renderChips();
    renderResults();
  };
  function renderChips() {
    count.textContent = ` · ${words.length}`;
    chips.replaceChildren(
      ...words.map((ko) =>
        h("button", { type: "button", class: "chip", title: `Remove ${ko}`, onclick: () => setWords(words.filter((w) => w !== ko)) }, ko, h("span", { class: "chip-x", "aria-hidden": "true" }, "×"))
      )
    );
    if (!words.length) chips.append(h("span", { class: "muted small" }, "No words yet. Search below to add some."));
  }
  function renderResults() {
    const q = search.value.trim();
    if (!q) return results.replaceChildren();
    const found = g.search(q, { list: "all" }).filter((e) => !e.ai).slice(0, MAX_RESULTS);
    results.replaceChildren(
      ...found.map((e) =>
        h(
          "button",
          {
            type: "button",
            class: `topic-result${has(e) ? " added" : ""}`,
            onclick: () => setWords(has(e) ? words.filter((ko) => g.get(ko)?.id !== e.id) : [...words, e.ko]),
          },
          h("span", { class: "topic-result-text" }, h("strong", {}, e.ko), h("span", { class: "muted" }, e.en)),
          h("span", { class: "topic-result-mark" }, has(e) ? "Added" : "Add")
        )
      )
    );
    if (!found.length) results.append(h("p", { class: "muted small" }, "No matching words."));
  }

  form.replaceChildren(
    h(
      "header",
      {},
      h("button", { type: "button", class: "modal-x", title: "Close", "aria-label": "Close", onclick: () => dialog.close() }, "×"),
      h("h2", {}, existing ? "Edit topic" : "New topic"), h("p", { class: "muted small" }, "Group any words to practise together. It's saved with your data, so it's on all your devices.")),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "Name"), name),
    h("div", { class: "field" }, h("span", { class: "field-label" }, "Words", count), chips),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "Add words"), search),
    results,
    h(
      "menu",
      { class: "modal-actions" },
      existing
        ? h(
            "button",
            {
              type: "button",
              class: "del-btn topic-delete",
              onclick: () => {
                if (!confirm(`Delete the topic “${existing.title}”? The words stay in your lists.`)) return;
                deleteMyTopic(existing.id);
                dialog.close();
                onDone(null);
              },
            },
            "Delete topic"
          )
        : null,
      h("button", { type: "button", class: "ghost-btn", onclick: () => dialog.close() }, "Cancel"),
      h("button", { type: "submit", class: "pill-btn" }, existing ? "Save" : "Create topic")
    )
  );
  form.onsubmit = (ev) => {
    ev.preventDefault();
    if (!name.value.trim()) {
      name.focus();
      name.placeholder = "Give it a name first";
      return;
    }
    const topic = saveMyTopic({ id: existing?.id, title: name.value, words });
    dialog.close();
    onDone(topic.id);
  };
  search.addEventListener("input", renderResults);
  search.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter") return;
    ev.preventDefault(); // Enter adds the first match instead of saving
    results.querySelector(".topic-result:not(.added)")?.click();
  });
  renderChips();
  renderResults();
  // Tap outside to close, but don't lose a half-made topic by accident.
  const before = JSON.stringify([existing?.title ?? "", words]);
  dialog.beforeOutsideClose = () => JSON.stringify([name.value, words]) === before || confirm("Close without saving this topic?");
  closeOnOutsideTap(dialog);
  dialog.showModal();
  (existing ? search : name).focus();
}
