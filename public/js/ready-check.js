// "Ready for Sunday?" (Settings): runs the real thing end to end, the way a service would use it, so you
// don't have to test-run the app yourself. Also watches for a newer published version of the app.
import { getGlossary, getCustomWords, load, loadCustomWords, machineTranslate, save } from "./state.js";
import { lookupScripture } from "./scripture.js";
import { flush, getAll, pull, setItem, syncStatus } from "./sync.js";
import { h } from "./dom.js";

const $ = (id) => document.getElementById(id);
const LAST_KEY = "cih.readyCheck";
const appVersion = () => document.querySelector('meta[name="app-version"]')?.content ?? "dev";
const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const when = (ms) => new Date(ms).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });

async function timed(fn, ms = 20000) {
  const start = performance.now();
  let t;
  const result = await Promise.race([fn(), new Promise((_, reject) => (t = setTimeout(() => reject(new Error("took too long")), ms)))]).finally(() => clearTimeout(t));
  return { result, secs: ((performance.now() - start) / 1000).toFixed(1) };
}

/** The newest published version, or null (Mac mode, or can't tell). */
async function publishedVersion() {
  if (appVersion() === "dev") return null;
  const r = await fetch("/version.json", { cache: "no-store" });
  if (!r.ok) throw new Error(`status ${r.status}`);
  return (await r.json()).version ?? null;
}

/** The passage of the session that's open (else John 3:16). */
function todaysPassage() {
  const id = load("cih.activeSession", null);
  const s = getAll("sessions")[id];
  return s?.scripture?.trim() || null;
}

// Each check: { title, run } → run() returns { ok: true|"warn"|false, text, action? }
function checks(state) {
  return [
    {
      title: "Connection",
      run: async () => {
        const r = await fetch("/api/health", { cache: "no-store" });
        if (r.status === 401) return { ok: false, text: "You're signed out. Reload the page and sign in.", action: reloadButton() };
        if (!r.ok) return { ok: false, text: `The server answered ${r.status}.` };
        state.health = await r.json();
        return { ok: true, text: state.health.mode === "web" ? "Website reached and signed in." : "This Mac's helper is running." };
      },
    },
    {
      title: "App version",
      run: async () => {
        const latest = await publishedVersion();
        if (latest === null) return { ok: true, text: "Mac mode: the app runs straight from this Mac's files. Reload the page after an update." };
        if (latest !== appVersion()) return { ok: "warn", text: "A newer version is published. Reload to get it.", action: reloadButton() };
        return { ok: true, text: "Up to date." };
      },
    },
    {
      title: "Your data is saved",
      run: async () => {
        setItem("prefs", "ready-check", { at: Date.now() }); // a real save, round trip
        const saved = await flush();
        const reached = await pull();
        const s = syncStatus();
        if (!saved || !reached) return { ok: false, text: `Couldn't reach the server, so ${s.pending || "some"} change(s) are only on this device. They'll be saved when the connection is back.` };
        const site = s.website;
        if (site?.state === "paused") return { ok: "warn", text: `Saved on this Mac, but merging with your website is paused: ${site.message}` };
        const extra = site?.state === "synced" ? ` Merged with your website at ${time(site.at)}.` : "";
        return { ok: true, text: `Everything is saved (${time(Date.now())}). Your other devices will see it.${extra}` };
      },
    },
    {
      title: "Your words",
      run: async () => {
        await loadCustomWords();
        const g = getGlossary();
        const lookup = g.lookup("은혜");
        const scan = g.lookup("중보기도를 드립니다");
        if (!lookup.exact.length || !scan.found.length) return { ok: false, text: "Word lookups aren't answering. Reload the page." };
        const mine = getCustomWords().filter((w) => w.status !== "ai").length;
        return { ok: true, text: `${g.size.toLocaleString()} words answer instantly, ${mine} of them added by you. These work without a connection.` };
      },
    },
    {
      title: "Bible",
      run: async () => {
        const q = todaysPassage() ?? "John 3:16";
        let payload;
        try {
          ({ result: payload } = await timed(() => lookupScripture(q)));
        } catch (error) {
          if (q === "John 3:16") throw error;
          return { ok: "warn", text: `Couldn't read this session's passage “${q}” (${error.message}). Check it under Sessions → Edit.` };
        }
        const ref = payload.passages.map((p) => p.reference).join("; ");
        const esv = payload.english?.short === "ESV";
        const note = q === "John 3:16" ? "" : " It's loaded now, so it shows even if the signal drops.";
        if (!esv) return { ok: "warn", text: `${ref}: ESV isn't answering, so English comes from the offline WEB. ${payload.warnings.join(" ")}` };
        return { ok: true, text: `ESV and 개역한글 working (${ref}).${note}` };
      },
    },
    {
      title: "AI for new words",
      run: async () => {
        if (state.health && !state.health.ai?.available) return { ok: "warn", text: "No AI is set up. Your lists and verses still work." };
        try {
          const { result, secs } = await timed(() => machineTranslate("평안", "ko"), 25000);
          return { ok: true, text: `${result.provider} answered in ${secs} s.` };
        } catch (error) {
          return { ok: "warn", text: `The AI isn't answering right now (${error.message}). Your lists and verses still work.` };
        }
      },
    },
    {
      title: "This device",
      run: async () => {
        const key = "cih.ready.probe";
        try {
          localStorage.setItem(key, "1");
          const ok = localStorage.getItem(key) === "1";
          localStorage.removeItem(key);
          if (!ok) throw new Error();
        } catch {
          return { ok: "warn", text: "This browser won't keep a copy of your data (private browsing?). It still works while connected." };
        }
        const web = state.health?.mode === "web";
        return {
          ok: true,
          text: web
            ? "Keeps a copy of your data, so lookups and saving carry on if the signal drops. Leave the app open: reopening it needs a connection."
            : "Keeps a copy of your data, so lookups and saving carry on if the Wi-Fi drops.",
        };
      },
    },
  ];
}

function reloadButton() {
  return h("button", { class: "ghost-btn small", type: "button", onclick: () => location.reload() }, "Reload now");
}

const MARK = { true: "✓", warn: "!", false: "✕" };

export async function runReadyCheck() {
  const btn = $("readyBtn");
  const box = $("readyResults");
  btn.disabled = true;
  btn.textContent = "Checking…";
  box.hidden = false;
  box.replaceChildren();
  const state = {};
  let worst = true;
  for (const c of checks(state)) {
    const row = h("div", { class: "ready-item running" }, h("span", { class: "ready-mark", "aria-hidden": "true" }, "…"), h("div", {}, h("b", {}, c.title), h("span", { class: "muted" }, " checking…")));
    box.append(row);
    let r;
    try {
      r = await c.run();
    } catch (error) {
      r = { ok: false, text: error instanceof TypeError ? "Can't reach the server. Check the Wi-Fi or phone signal." : error.message };
    }
    if (r.ok === false || (r.ok === "warn" && worst === true)) worst = r.ok;
    row.className = `ready-item ${r.ok === true ? "ok" : r.ok === "warn" ? "warn" : "bad"}`;
    row.replaceChildren(h("span", { class: "ready-mark", "aria-hidden": "true" }, MARK[String(r.ok)]), h("div", {}, h("b", {}, c.title), " ", h("span", {}, r.text), r.action ? h("div", { class: "ready-action" }, r.action) : null));
  }
  const issues = box.querySelectorAll(".ready-item.warn, .ready-item.bad").length;
  box.prepend(
    h(
      "p",
      { class: `ready-verdict ${worst === true ? "ok" : worst === "warn" ? "warn" : "bad"}` },
      worst === true ? "✓ Ready for Sunday." : `${issues} thing${issues === 1 ? "" : "s"} to look at${worst === "warn" ? " (the app still works)" : ""}.`
    )
  );
  save(LAST_KEY, { at: Date.now(), ok: worst === true, issues });
  showLast();
  btn.disabled = false;
  btn.textContent = "✓ Ready for Sunday? Run the check";
}

function showLast() {
  const last = load(LAST_KEY, null);
  $("readyLast").textContent = last ? `Last check on this device: ${when(last.at)} ${last.ok ? "✓" : `(${last.issues} to look at)`}` : "Checks the connection, saving, Bible, AI and app version for real.";
}

/** A "New version · Reload" button in the top bar when a newer version has been published (website only). */
export function watchForUpdates() {
  if (appVersion() === "dev") return;
  let lastLook = 0;
  const look = async () => {
    if (Date.now() - lastLook < 10 * 60 * 1000) return;
    lastLook = Date.now();
    try {
      const latest = await publishedVersion();
      $("updateBtn").hidden = !latest || latest === appVersion();
    } catch {
      /* offline: try again later */
    }
  };
  $("updateBtn").addEventListener("click", () => location.reload());
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && look());
  setTimeout(look, 5000);
}

export function initReadyCheck() {
  $("readyBtn").addEventListener("click", runReadyCheck);
  showLast();
  watchForUpdates();
}
