/**
 * Website login: one password (APP_PASSWORD), long-lived signed session cookie.
 * Uses Web Crypto (available in Cloudflare Workers and Node 20+).
 */
const enc = new TextEncoder();

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function equalHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Constant-time password check (compares HMACs, so length differences don't leak). */
export async function passwordMatches(given, actual) {
  if (!actual) return false;
  const [a, b] = await Promise.all([hmacHex("pw-check", String(given ?? "")), hmacHex("pw-check", String(actual))]);
  return equalHex(a, b);
}

/** Token = "<expiryMs>.<hmac>". Changing the password (secret) logs every device out. */
export async function makeSessionToken(secret, now = Date.now(), days = 365) {
  const exp = String(now + days * 86400000);
  return `${exp}.${await hmacHex(`session:${secret}`, exp)}`;
}

export async function verifySessionToken(token, secret, now = Date.now()) {
  const [exp, sig] = String(token ?? "").split(".");
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < now) return false;
  return equalHex(sig, await hmacHex(`session:${secret}`, exp));
}

export function readCookie(cookieHeader, name) {
  for (const part of String(cookieHeader ?? "").split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return "";
}

/** Styles for the sign-in pages (website password, Mac phone-mode code): same look as the app. */
export const GATE_PAGE_CSS = `@font-face{font-family:"Hanken Grotesk";src:url(/fonts/hanken-grotesk.woff2) format("woff2");font-weight:400 700;font-display:swap}
@font-face{font-family:"Newsreader";src:url(/fonts/newsreader.woff2) format("woff2");font-weight:400 600;font-display:swap}
@font-face{font-family:"Newsreader";src:url(/fonts/newsreader-italic.woff2) format("woff2");font-weight:400 600;font-style:italic;font-display:swap}
:root{color-scheme:light;--bg:#f6f3ea;--text:#1e1f1a;--muted:#676253;--border:#cfc6b0;--field:#fbf9f3;--accent:#985a2c;--on-accent:#fffaf1;--err:#a8321f}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#1b1c18;--text:#f0eddf;--muted:#b4af9f;--border:#4b4d42;--field:#22241e;--accent:#d7a47d;--on-accent:#1b1c18;--err:#e8937f}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;background:var(--bg);color:var(--text);font:16px/1.55 "Hanken Grotesk",-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;padding:24px;-webkit-font-smoothing:antialiased}
form{width:min(380px,100%)}
.brand{font-family:Newsreader,Georgia,serif;font-size:1.15rem;margin:0 0 32px}
.brand span{font-style:italic;color:var(--accent)}
h1{font-family:Newsreader,Georgia,serif;font-weight:400;font-size:2.4rem;line-height:1.1;letter-spacing:-.02em;margin:0 0 10px}
p{color:var(--muted);margin:0 0 22px}
input{width:100%;font:inherit;font-size:16px;padding:12px 14px;border-radius:4px;border:1px solid var(--border);background:var(--field);color:var(--text)}
input:focus{outline:none;border-color:var(--accent)}
button{margin-top:12px;width:100%;font:inherit;font-weight:600;padding:12px;min-height:46px;border:0;border-radius:4px;background:var(--accent);color:var(--on-accent);cursor:pointer}
.err{color:var(--err);margin:14px 0 0}`;

export function loginPage({ error = "" } = {}) {
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="apple-mobile-web-app-capable" content="yes"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<meta name="theme-color" content="#f6f3ea" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#1b1c18" media="(prefers-color-scheme: dark)">
<title>Interpreter Helper — sign in</title>
<style>${GATE_PAGE_CSS}</style></head><body>
<form method="post" action="/login">
<div class="brand">Interpreter <span>Helper</span></div>
<h1>Welcome back.</h1>
<p>Enter your password. This device stays signed in.</p>
<input type="password" name="password" autocomplete="current-password" required autofocus>
<button type="submit">Sign in</button>
${error ? `<p class="err">${esc(error)}</p>` : ""}
</form></body></html>`;
}
