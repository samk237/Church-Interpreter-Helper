#!/usr/bin/env node
/** Assemble dist/ for Cloudflare Pages: the app (public/), shared browser modules (lib/), and the word lists. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(path.join(root, "public"), dist, { recursive: true });
fs.cpSync(path.join(root, "lib"), path.join(dist, "lib"), { recursive: true });
fs.mkdirSync(path.join(dist, "data"), { recursive: true });
for (const file of ["word-lists.js", "topics.js", "bible-names.js"]) fs.copyFileSync(path.join(root, "data", file), path.join(dist, "data", file));
// Bible books rarely change: let the browser keep them; everything else revalidates.
fs.writeFileSync(
  path.join(dist, "_headers"),
  ["/bible/*", "  Cache-Control: private, max-age=604800", "/fonts/*", "  Cache-Control: public, max-age=2592000", "/*", "  X-Content-Type-Options: nosniff", "  Referrer-Policy: same-origin", ""].join("\n")
);
// A version stamp, so the app can tell you when it's out of date (Settings → Ready for Sunday, and the
// "New version" button): a hash of everything published.
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : [path.join(dir, d.name)]));
const hash = crypto.createHash("sha256");
for (const f of files(dist).sort()) hash.update(path.relative(dist, f)).update(fs.readFileSync(f));
const version = hash.digest("hex").slice(0, 12);
fs.writeFileSync(path.join(dist, "version.json"), JSON.stringify({ version, built: new Date().toISOString() }));
const indexFile = path.join(dist, "index.html");
const page = fs.readFileSync(indexFile, "utf8");
if (!page.includes('<meta name="app-version" content="dev" />')) throw new Error("index.html is missing the app-version tag");
fs.writeFileSync(indexFile, page.replace('<meta name="app-version" content="dev" />', `<meta name="app-version" content="${version}" />`));
console.log(`built dist/ (version ${version})`);
