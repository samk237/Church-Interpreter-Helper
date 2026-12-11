import { listBadge, settings } from "./state.js";

/** Tiny element builder: h("div", { class: "x", onclick }, "text", child) — text is always escaped. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/**
 * Tap or click outside a dialog's box to close it, like its ×. A drag that starts inside (selecting text,
 * scrolling) and ends outside doesn't count. Before closing, `dialog.beforeOutsideClose()` can say no
 * (e.g. "discard your changes?"). Safe to call more than once.
 */
export function closeOnOutsideTap(dialog) {
  if (dialog.dataset.outsideTap) return;
  dialog.dataset.outsideTap = "1";
  let startedOutside = false;
  dialog.addEventListener("pointerdown", (e) => (startedOutside = e.target === dialog));
  dialog.addEventListener("click", (e) => {
    const outside = e.target === dialog && startedOutside;
    startedOutside = false;
    if (outside && dialog.open && (dialog.beforeOutsideClose?.() ?? true)) dialog.close();
  });
}

/**
 * A "⋯" button with a short menu of less-used tools (.more > .more-btn + .more-menu). It closes when you pick
 * something, tap anywhere else, or press Escape.
 */
export function initMenu(root) {
  const btn = root.querySelector(".more-btn");
  const menu = root.querySelector(".more-menu");
  const set = (open) => {
    menu.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  };
  btn.addEventListener("click", () => set(menu.hidden));
  menu.addEventListener("click", (e) => e.target.closest("[role=menuitem]") && set(false));
  document.addEventListener("pointerdown", (e) => !menu.hidden && !root.contains(e.target) && set(false));
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || menu.hidden) return;
    set(false);
    btn.focus();
  });
}

/** Plain snapshot of an entry, safe to store in session transcripts. */
export function snapshot(entry) {
  return {
    ko: entry.ko,
    alts: entry.alts,
    star: entry.star,
    ai: Boolean(entry.ai),
    senses: entry.senses.map((s) => ({ en: s.en, note: s.note, lists: s.lists })),
  };
}

/** One glossary word with all its meanings. `head` = extra controls next to the word (e.g. a Pin button). */
export function renderEntry(entry, { head = null } = {}) {
  const notes = entry.senses.map((s) => s.note).filter(Boolean);
  return h(
    "div",
    { class: "entry" },
    h(
      "div",
      { class: "entry-head" },
      h("span", { class: "entry-ko" }, entry.ko),
      entry.star ? h("span", { class: "star", title: "Marked important" }, "★") : null,
      entry.alts?.length ? h("span", { class: "entry-alt" }, `also: ${entry.alts.join(", ")}`) : null,
      head
    ),
    h(
      "ul",
      { class: "senses" },
      entry.senses.map((s) => h("li", {}, s.en, ...s.lists.map((l) => h("span", { class: l === "ai" ? "badge ai" : "badge" }, listBadge(l)))))
    ),
    ...[...new Set(notes)].map((n) => h("div", { class: "note" }, "ⓘ ", n))
  );
}

/** Bible passages side by side. `controls(passage, i)` adds buttons under each passage (Interpret tab). */
export function renderPassages(payload, { compact = false, controls = null } = {}) {
  const wrap = h("div", { class: "passages" });
  for (const [i, p] of payload.passages.entries()) {
    const verses = h(
      "div",
      { class: `verses lang-${settings.verseLang}` },
      p.verses.map((v) =>
        h(
          "div",
          { class: "verse", dataset: { ref: `${v.chapter}:${v.verse}` } },
          h("span", { class: "vnum" }, p.segments.length > 1 || p.verses.some((x) => x.chapter !== p.verses[0].chapter) ? `${v.chapter}:${v.verse}` : v.verse),
          h("span", { class: "en" }, v.en || "—"),
          h("span", { class: "ko" }, v.ko || "—")
        )
      )
    );
    const copyBtn = compact
      ? null
      : h(
          "button",
          {
            class: "ghost-btn small",
            onclick: async (e) => {
              const btn = e.currentTarget;
              const lines = [settings.verseLang === "ko" ? p.referenceKo : p.reference];
              for (const v of p.verses) {
                if (settings.verseLang !== "ko" && v.en) lines.push(`${v.verse} ${v.en}`);
                if (settings.verseLang !== "en" && v.ko) lines.push(`${settings.verseLang === "both" ? "   " : `${v.verse} `}${v.ko}`);
              }
              btn.textContent = (await copyText(lines.join("\n"))) ? "Copied" : "Copy failed";
              setTimeout(() => (btn.textContent = "Copy"), 1400);
            },
          },
          "Copy"
        );
    wrap.append(
      h(
        "div",
        { class: "passage" },
        compact
          ? null
          : h(
              "div",
              { class: "passage-head" },
              h("span", { class: "passage-ref" }, p.reference, h("span", { class: "ko" }, p.referenceKo)),
              copyBtn
            ),
        verses,
        controls ? controls(p, i) : null
      )
    );
  }
  if (!compact) {
    for (const w of payload.warnings ?? []) wrap.append(h("div", { class: "note" }, w));
    const credits = [payload.english, payload.korean].filter(Boolean);
    wrap.append(
      h(
        "div",
        { class: "credit" },
        credits.flatMap((t, i) => [
          i ? "  ·  " : null,
          `${t.short}: ${t.credit}`,
          t.url ? " " : null,
          t.url ? h("a", { href: t.url, target: "_blank", rel: "noopener" }, t.url.replace(/^https?:\/\//, "")) : null,
        ])
      )
    );
  }
  return wrap;
}

/** Copy text; works on phones opened over plain http (where navigator.clipboard is unavailable). */
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  // Fallback for plain-http (phone over Wi-Fi): select a hidden textarea and use execCommand.
  const ta = h("textarea", { style: "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px" });
  ta.value = text;
  ta.contentEditable = "true";
  document.body.append(ta);
  const range = document.createRange();
  range.selectNodeContents(ta);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

export function download(filename, text, type = "text/plain") {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
