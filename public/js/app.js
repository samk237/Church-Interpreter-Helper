import { aiReviewCount, load, loadCustomWords, onGlossaryChange, save, saveSettings, settings } from "./state.js";
import { initInterpret } from "./interpret.js";
import { initStudy, refreshStudy, setStudyActive } from "./study.js";
import { initGlossaryView, renderGlossary } from "./glossary-view.js";
import { h } from "./dom.js";
import { onSyncStatus, startSync, syncStatus } from "./sync.js";
import { initReadyCheck } from "./ready-check.js";

const $ = (id) => document.getElementById(id);
const VIEWS = ["interpret", "study", "glossary"];

// ---------- tabs ----------
function showView(name) {
  setSettingsOpen(false);
  document.querySelectorAll(".tab").forEach((t) => {
    const on = t.dataset.view === name;
    t.classList.toggle("active", on);
    t.setAttribute("aria-selected", String(on));
  });
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
  setStudyActive(name === "study");
  save("cih.view", name);
  // Don't pop the phone keyboard open just by switching tabs.
  if (name === "interpret" && !matchMedia("(pointer: coarse)").matches) $("chatInput").focus();
}

// ---------- theme: system (default) / light / dark ----------
const THEME_KEY = "cih.theme";
// Line icons for the theme button (fixed strings, safe to set as HTML).
const svg = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">${body}</svg>`;
const themeIcon = {
  system: svg('<circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none" />'),
  light: svg('<circle cx="12" cy="12" r="3.6" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />'),
  dark: svg('<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z" />'),
};

function currentTheme() {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

function applyTheme(choice) {
  if (choice === "light" || choice === "dark") document.documentElement.dataset.theme = choice;
  else delete document.documentElement.dataset.theme;
  try {
    if (choice === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    /* ignore */
  }
  $("themeBtn").innerHTML = themeIcon[choice];
  $("themeBtn").title = `Theme: ${choice} (tap to change)`;
  document.querySelectorAll("[data-theme-choice]").forEach((b) => {
    const on = b.dataset.themeChoice === choice;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", String(on));
  });
}

function initTheme() {
  applyTheme(currentTheme());
  $("themeBtn").addEventListener("click", () => {
    const order = ["system", "light", "dark"];
    applyTheme(order[(order.indexOf(currentTheme()) + 1) % order.length]);
  });
  document.querySelectorAll("[data-theme-choice]").forEach((b) => b.addEventListener("click", () => applyTheme(b.dataset.themeChoice)));
}

// ---------- settings ----------
// Settings is a page of its own: it covers the tab you were on, and Done (or any tab) takes you back.
function setSettingsOpen(open) {
  const panel = $("settingsPanel");
  if (panel.hidden === !open) return;
  panel.hidden = !open;
  document.body.classList.toggle("settings-open", open);
  $("settingsBtn").setAttribute("aria-expanded", String(open));
  if (open) {
    panel.scrollTop = 0;
    refreshPhonePanel();
  }
}

async function initSettings() {
  const panel = $("settingsPanel");
  $("settingsBtn").addEventListener("click", () => setSettingsOpen(panel.hidden));
  $("settingsDoneBtn").addEventListener("click", () => setSettingsOpen(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !panel.hidden && !document.querySelector("dialog[open]")) setSettingsOpen(false);
  });

  const verseLang = $("verseLangSelect");
  verseLang.value = settings.verseLang;
  verseLang.addEventListener("change", () => {
    settings.verseLang = verseLang.value;
    saveSettings();
    document.querySelectorAll(".verses").forEach((el) => (el.className = `verses lang-${settings.verseLang}`));
  });

  const autoMt = $("autoMtToggle");
  autoMt.checked = settings.autoMt;
  autoMt.addEventListener("change", () => {
    settings.autoMt = autoMt.checked;
    saveSettings();
  });

  const wonRate = $("wonRateInput");
  wonRate.value = settings.wonPerDollar;
  wonRate.addEventListener("change", () => {
    const n = Math.round(Number(wonRate.value));
    if (n >= 100 && n <= 100000) {
      settings.wonPerDollar = n;
      saveSettings();
    }
    wonRate.value = settings.wonPerDollar;
  });

  // Changed on another device.
  document.addEventListener("settings-changed", () => {
    verseLang.value = settings.verseLang;
    autoMt.checked = settings.autoMt;
    wonRate.value = settings.wonPerDollar;
    document.querySelectorAll(".verses").forEach((el) => (el.className = `verses lang-${settings.verseLang}`));
  });

  try {
    const health = await fetch("/api/health").then((r) => r.json());
    dataHome = health.mode === "web" ? "web" : "mac";
    renderSyncLine();
    $("healthLine").textContent =
      `English: ${health.esv ? "ESV" : "ESV not set up — add ESV_API_KEY to .env.local (offline WEB meanwhile)"}` +
      ` · Korean: 개역한글 (offline)` +
      ` · AI for new words: ${
        health.ai?.available
          ? health.ai.label
          : health.mode === "web"
            ? "not set up (run npm run web:setup and add a Gemini key)"
            : "not set up (add GEMINI_API_KEY to .env.local, or open the Ollama app)"
      }`;
  } catch {
    $("healthLine").textContent = "Can't reach the helper server right now.";
  }
}

// ---------- where your data lives ----------
let dataHome = null;
function renderSyncLine() {
  const s = syncStatus();
  const when = s.at ? new Date(s.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  const where =
    dataHome === "web"
      ? "Your words, AI words to review, flashcards, decks and sessions are saved on your website and shared by every device you sign in on."
      : dataHome === "mac"
        ? "Your words, AI words to review, flashcards, decks and sessions are saved on this Mac (data/my-data.json)" +
          (s.website?.state === "synced"
            ? `, and merged with your website automatically (last ${new Date(s.website.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}).`
            : s.website?.state === "paused"
              ? `. Merging with your website is paused: ${s.website.message}`
              : s.website?.state === "off"
                ? `. Website sync is ${s.website.message}.`
                : ".")
        : "";
  const state =
    s.state === "synced"
      ? `✓ Up to date${when ? ` (${when})` : ""}`
      : s.state === "offline"
        ? `Offline — ${s.pending ? `${s.pending} change(s) will be saved` : "changes will be saved"} when the connection is back.`
        : "";
  $("syncLine").textContent = [where, state].filter(Boolean).join(" ");
}
onSyncStatus(renderSyncLine);

/** "Use on your phone" section — only the Mac itself can see the code/QR. */
async function refreshPhonePanel() {
  const panel = $("phonePanel");
  try {
    const r = await fetch("/api/phone");
    if (!r.ok) {
      panel.hidden = true; // on the phone already, or on the website (no phone pairing needed)
      return;
    }
    const info = await r.json();
    panel.innerHTML = "";
    panel.hidden = false;
    if (!info.enabled) {
      panel.append(
        h(
          "div",
          { class: "phone-info" },
          h("strong", {}, "📱 Use on your phone"),
          h("span", { class: "muted small" }, "Quit this and start it with ", h("code", {}, "npm run phone"), " instead of ", h("code", {}, "npm start"), ". Your phone must be on the same Wi-Fi as this Mac.")
        )
      );
      return;
    }
    const qr = h("div", { class: "qr", "aria-label": "QR code to open on phone" });
    qr.innerHTML = info.qrSvg; // generated by the server's QR library (trusted)
    panel.append(
      qr,
      h(
        "div",
        { class: "phone-info" },
        h("strong", {}, "📱 Scan with your phone's camera"),
        h("span", { class: "muted small" }, "Same Wi-Fi as this Mac. Then use Share → Add to Home Screen to open it like an app."),
        h("span", { class: "small" }, "Or type the address and code:"),
        ...info.urls.map((u) => h("code", {}, u.replace(/\?key=.*/, ""))),
        h("span", { class: "phone-code" }, info.code)
      )
    );
  } catch {
    panel.hidden = true;
  }
}

// ---------- AI review badge on the Glossary tab ----------
function updateReviewBadge() {
  const n = aiReviewCount();
  const tab = document.querySelector('.tab[data-view="glossary"]');
  tab.textContent = "Glossary";
  if (n) tab.append(h("span", { class: "tab-badge", title: `${n} AI word(s) to review` }, n));
}

document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => showView(t.dataset.view)));

onGlossaryChange(() => {
  renderGlossary();
  refreshStudy();
  updateReviewBadge();
});

initTheme();
initSettings();
initReadyCheck();
initInterpret();
initStudy();
initGlossaryView();
loadCustomWords();
startSync(loadCustomWords); // also refreshes words when the app comes back to the front

const initialView = load("cih.view", "interpret");
showView(VIEWS.includes(initialView) ? initialView : "interpret");
