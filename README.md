# Church Interpreter Helper

A Korean ↔ English companion for live church interpreting. It is **deterministic first**: your own word lists decide the answer, the same input always gives the same output, and anything that comes from machine translation is clearly labelled.

> [!IMPORTANT]
> ## 🔄 Changed the code? Update the website:
> ```bash
> npm run web:deploy
> ```
> **Pushing to GitHub does not update the website. This command is the only thing that publishes it.** Run it in this project folder after any change to the code. It takes about 30 seconds. Phones get the update the next time the app is opened (close and reopen the home-screen app). Saved words, flashcards and sessions are never touched by an update.
>
> **Open the website only at https://interpreter-helper.pages.dev** (bookmark it, or Add to Home Screen from it). Publishing also prints a longer address like `https://1a2b3c4d.interpreter-helper.pages.dev`. That is a frozen copy of one version, so a device saved there never gets updates and doesn't share sessions. Copies published from now on send you to the main address automatically.

## What to run, and when

Nothing needs to run on a schedule, and nothing needs to be stopped. The website runs on Cloudflare by itself. Anything added **in the app** saves automatically and shows up on your other devices within about a minute (right away when you switch to them), including words, AI words waiting for review, flashcards, decks, sessions and settings. Mac mode (`npm start`) merges with the website by itself while it runs.

| Run in this folder | When |
|---|---|
| **`npm run web:deploy`** | After **any change to the code**, including hand edits to the built-in word lists in `data/word-lists.js`, the Bible names in `data/bible-names.js`, or the flashcard topics in `data/topics.js`. Words added through the app don't need it. |
| `npm run sync` | Rarely. Mac mode merges with the website automatically while it runs. Use this to merge without starting the app, or `npm run sync -- --dry-run` to preview. |
| `npm run web:setup` | To change the website password, or to swap in a new Gemini or ESV key. It publishes the site too. |
| `npm start` / `npm run phone` | Runs Mac mode (see below). |

If a command opens a browser asking you to log in to Cloudflare, log in and it carries on. Cloudflare asks again now and then.

**Editing the code (people or AI assistants):** run `npm test`, then `npm run web:deploy`. Until that second step, the live site keeps running the old code.

## Two ways to run it

You can use either, or both. They share the same app and your same word lists.

| | **Mac mode** (`npm start` / `npm run phone`) | **Website** (Cloudflare, free) |
|---|---|---|
| Needs the Mac on | Yes | No — works anywhere on your phone |
| Your word lists, flashcards, Korean Bible | ✓ | ✓ |
| ESV | ✓ (your key in `.env.local`) | ✓ (your key stored on Cloudflare) |
| AI for new words | Local EXAONE on the Mac (private); Gemini first if you add a key | Gemini (free) → Cloudflare's free Gemma 4 as backup |
| Korean "did you mean (AI guess)" | Only with a Gemini key | ✓ (Gemini, or Gemma 4 when Gemini is busy) |
| Your words, AI words to review, flashcard progress, decks, sessions, settings | Saved on the Mac (`data/my-data.json`) and merged with the website automatically while it runs (once the website is set up) | Saved on Cloudflare, shared by every device you sign in on |
| Privacy | Lookups stay on the Mac, unless you add a Gemini key. Your saved data is merged with your website; add `SYNC_WITH_WEBSITE=off` to `.env.local` to keep it on the Mac only. | Password-protected; Gemini's free tier may use lookups to improve Google's products |

Mac mode and the website share your data automatically. See [Your data](#your-data).

**Costs, free limits, and how the AIs compare:** see [LIMITS.md](LIMITS.md). It costs $0 as long as you never add a card or turn on billing.

## Mac mode

```bash
npm install
npm start            # this Mac only → http://localhost:5173
npm run phone        # also open it on your phone (same Wi-Fi), protected by an access code
npm test
```

Optional: copy `.env.local.example` to `.env.local` to add your ESV key and/or a Gemini key.

### Using it on your phone during a service

1. On the Mac, run `npm run phone`. The terminal shows a QR code and an 8-character access code. The same QR code is in the app's settings (the slider icon, top right) on the Mac.
2. Make sure the phone is on the **same Wi-Fi** as the Mac, then scan the QR code with the phone's camera. The phone stays unlocked after that.
3. Optional: use Share → **Add to Home Screen** so it opens full-screen like an app.

Things to know:
- Everything still runs on the Mac (your lists, ESV, the AI), so keep the Mac awake with the helper and Ollama running.
- Other people on the Wi-Fi can't open the app without your access code. Wrong guesses are rate-limited. To change the code, delete the `.phone-code` file.
- Some church Wi-Fi networks block devices from reaching each other. If the phone can't connect, turn on the phone's **Personal Hotspot** and join it from the Mac. ESV still works through the phone's data.
- `npm start` (the default) can only be opened on the Mac itself.

## Website (Mac off)

One-time setup:
1. Optional: get a free Gemini key at **https://aistudio.google.com/apikey** → **Create API key**. You can also add it to `.env.local` as `GEMINI_API_KEY=…`, and setup will offer to reuse it.
2. Run `npm run web:setup`. It will:
   - open a browser so you can sign in to Cloudflare (or create a free account)
   - create the database and the website
   - ask for a **website password**, plus your ESV and Gemini keys
   - publish the site and print its address (`https://interpreter-helper.pages.dev`)
   - offer to merge this Mac's saved data with the website (`npm run sync`)
3. On your phone, open **https://interpreter-helper.pages.dev** (not the longer address with a code in front), sign in once, then Share → **Add to Home Screen**.

After any code change (including hand edits to `data/word-lists.js` or `data/topics.js`), publish again with **`npm run web:deploy`**. See [What to run, and when](#what-to-run-and-when). To test the website locally: `npm run web:dev` (needs a `.dev.vars` file with `APP_PASSWORD=…`).

Everything sits behind your password, including the page, your lists, and the APIs. Wrong passwords are rate-limited.

**Forgot the password, or want a new one?** Run `npm run web:setup` again, type the new password, and press Enter at each of the other questions. It reuses your saved keys, republishes the site, and merges data without deleting anything. Every device is signed out and signs in again with the new password.

### Light / dark mode
The app follows your device's theme by default. Settings → Theme picks System, Light, or Dark. The look: warm charcoal (dark) or warm paper (light), a copper accent, Newsreader for headings and Bible text, and Hanken Grotesk for everything else. Both fonts are bundled in `public/fonts/` under the SIL Open Font License, so they work offline.

## What it does

### Interpret tab
- **Instant matches while you type.** Glossary chips appear under the input before you press Enter. You can type 초성 too (`ㅈㅂㄱㄷ` → 중보기도).
- **Particles and conjugations are handled.** 중보기도를, 시기했다, 망설였다, and 애통하며 all find your entry.
- **Your original spellings still work.** 맹새 → 맹세, 귀복주의 → 기복주의. Close misspellings get "Did you mean" suggestions (compared letter by letter, using jamo).
- **Every meaning is kept.** When a word appears in several lists (감동, 마음이 아프다, 고민…), all meanings are shown, each with the list it came from.
- **English → Korean** works too (`jealous` → 질투 / 시기 / 시기하다).
- **Paste sermon notes or a bulletin** to see every glossary word in them, then press **Make flashcards from these** to study before the service.
- **Words that aren't in your lists** are shown as *Not in your word lists*, with "Did you mean" suggestions from your glossary. Below that, in a separate box labelled **🤖 AI — verify**, the local AI gives its translation. For English typos, the AI also offers a spelling "Did you mean" (providance → providence).
- **The AI never leaves you hanging.** If it hasn't answered after 6 seconds, it says *Taking longer than usual* with a **Try again** button (which usually answers at once). After 30 seconds it stops and shows **⚠ AI didn't answer** with the reason, **Try again** and **Add to my words**. On the server each AI gets about 9 seconds for a word (16 for a sentence) before the next one is tried.
- **AI words are saved for review automatically.** Each AI answer for a single word is saved as *AI · unreviewed*, so you don't have to judge it mid-service. Next time it matches instantly, still flagged. You can tap **✓ Correct** or **Edit** right away, or review later: the **Glossary** tab shows a count badge, and its *🤖 AI — needs review* filter has ✓ (keep), Edit (fix), and ✗ (delete) for each word. Confirmed words become permanent. Unreviewed words stay out of flashcard decks.
- **Phrases up to about a sentence** (≤ 200 characters) are translated automatically. The AI translation of the sentence comes first, using your glossary terms, with *Your terms in this sentence* listed underneath. For longer text you get a button; for full paragraphs, use Claude.
- **English → Korean is automatic.** Type English and it does a reverse lookup in your lists, or uses the AI if the word isn't there.
- **Numbers, worked out exactly (no AI).** `3억 5천만` → *350 million*, `1만 2천 원` → *12,000 won ≈ $8.57*, `오천여 명` → *over 5,000 people*, `수천 명` → *thousands of people*, `스무 살`, `서른여섯` → *36* (one-letter typos like `서른여석` still read, and it says what it read), `첫째` / `세 번째` → *first* / *third*, `세 시 반` → *3:30*, `11월 30일` → *November 30*, `30평` → m² and sq ft, `170센티` → 5 ft 7 in, `30도` → °F, plus Bible units (달란트, 데나리온, 규빗, 리). The answer shows as a chip while you type, before you press Enter. `350 million` turns into `3억 5천만` the other way. The exchange rate for won is in settings (**₩ per $1**). Words that only look like numbers (구원, 천사, 만세, 십일조, 백성) are left alone.
- **Bible names and places.** About 360 people, places, peoples and names of God in 개역한글 spellings with the ESV's English: 브엘세바 → Beersheba, 아하수에로 → Ahasuerus, 여호와 이레 → The LORD will provide. Modern spellings work too (이집트, 아테네, 메시아). Names that are also everyday words (바로, 누가, 사라, 마르다, 입다, 아이, 다소…) only match when you type them on their own, never inside a sentence you paste. Each name is checked against the bundled 개역한글 text by the tests.
- **Pin words for this service.** Every answer has a **Pin** button, AI answers included. Pinned words stay in a strip at the top of the session with their meanings. The strip scrolls sideways when there are many (a mouse wheel works too). Tap a pin to see a long meaning in full, and × to unpin it. Pins belong to the session, so next week starts clean, and they're shared by your devices. A session's export includes them.
- **Bigger text** for reading at arm's length (a phone on a music stand): Settings → Text size (Normal, Large, Larger). This is per device, so your phone can be big while your laptop stays normal.

### Scripture
Type references the way you'd jot them down:

`Jn 3:16` · `Mt 16:16 -20` · `1Jn 3:8` · `롬 10:17` · `요한복음 3장 16-18절` · `시편 23편` · `Rom 8:1-2, 28` · `Eph 6:10-18; Jas 4:7` · `Matthew 4:23-5:2` · `Jude 3`

All 66 books are supported, with English and Korean names and abbreviations. Verses appear side by side in English (ESV) and Korean (개역한글); you can switch to one language in settings (the slider icon, top right), with a Copy button. Lookups are instant and work offline, up to 200 verses per request.

**Pin a passage:** a scripture answer has its own **Pin** button. Pinned passages come first in the pin strip (📖 John 15:1-11); tap one to read it in a box over the chat, without scrolling back, and × to unpin it. A new session's passage is pinned by itself, and the 📖 under the session's name opens it the same way.

**Keep reading along:** under each passage, **＋ Next verse** adds the following verse to the ones already showing, so you can keep tapping it as the pastor reads on (it carries on into the next chapter). **＋ Verse before** adds the one before, and **Whole chapter** shows the whole chapter. The verse you were reading stays where it is on screen, and the longer passage is saved in the session.

| Bible | Source | License |
|---|---|---|
| 개역한글 (Korean, 1961) | bundled `public/bible/krv/` (one file per book) | public domain |
| World English Bible (Updated) | bundled `public/bible/webu/` — **emergency fallback only** (no key / no internet), labelled when used | public domain |
| **ESV** — the English shown | real ESV text fetched live from Crossway's official API (set `ESV_API_KEY`) | free for non-commercial use, with the required copyright notice (shown automatically) |

NIV, 개역개정, and BibleGateway text are copyrighted, and there is no free API that permits bundling them, so they are not included. Rebuild the bundled files with `npm run build:bibles -- <download-dir>` (see `scripts/build-bibles.mjs`).

### Flashcards tab
Decks, grouped in the Deck menu:
- **Practice:** ★ Starred, Needs review (words you missed before), and All words.
- **Pastors:** one deck per speaker, to run through before they preach. It has the glossary words they use far more than other speakers (Bible names and basic church words left out), the words you looked up or pinned in their sessions (so each session adds to it, and a new name starts a deck), and phrases of theirs that aren't in your glossary yet, labelled *what you said live*. Tap × in a card's corner to take it out of that pastor's deck; the word stays in your glossary. The profiles come from your sermon recordings (made on the Mac, kept in your private data, never in this repo). In a pastor's session, their phrases also go to the AI as hints; your glossary still wins.
- **Topics:** every word sorted by subject. The topics are God, Jesus & the Holy Spirit · Salvation & grace · Sin & spiritual warfare · Christian life & character · Worship, prayer & offerings · Sacraments, feasts & ceremonies · The Bible & preaching · Bible phrases (with verses) · Bible people & places · Church offices & organization · Missions, evangelism & ministry · Death, heaven & the end times · Theology, doctrine & church history · Other religions, shamanism & the occult · Darakbang terms · Emotions, personality & family · Health, illness & mental health · Society, work & news · Everyday words · Korean idioms, sayings & jokes. Words you add in the app appear in **Not sorted yet** until they're placed in a topic.
- **Scripture** lists, **Saved decks** from a sermon scan, and the **Original word lists** (Word List #1, #2, …) plus My added words.

Each card shows its topic at the top. To move a built-in word to another topic, edit [`data/topics.js`](data/topics.js), then run `npm run web:deploy`.

**Your own topics:** tap **⋯ → ＋ New topic** (in Flashcards or the Glossary). Name it, search for words (Korean or English) and tap to add them. It appears under **My topics** at the top of the Deck menu, on every device. Choose it and tap **⋯ → Edit this topic** to rename it, change its words, or delete it. Deleting a topic never deletes the words.
Direction: KO→EN, EN→KO, or mixed. **Tap the card (or press Space) to flip it, and tap again to flip it back**, as often as you like. Then grade it with the buttons at the bottom (or **1 / 2 / 3**): Again / Good / Easy. You can grade without flipping if you already know it. Spaced repetition uses Leitner boxes, and missed cards come back within the same round. Scripture cards show the full passage on the back. Progress is saved with your data, so it carries over between your phone and PC. On a phone, everything fits on one screen with no scrolling.

- **Swipe to grade**, like Quizlet: swipe the card right for **Good** or left for **Again** (the card says which as you drag; a short drag springs back). On a keyboard, → and ← do the same. Tapping still flips the card.
- **⏱ Speed drill** (under ⋯) trains the instant recall you need while interpreting. Tap it to choose 2, 3 or 5 seconds per word (keep tapping to turn it off). A line along the top of the card runs out. Flip the card before it does and grade as usual. If time runs out, the card turns over by itself and counts as Again. Scripture cards are never timed.
- **Progress** (under ⋯) shows how many words you've mastered, are learning, and haven't seen yet, your streak and how many cards you did today, a bar for each of the last two weeks, your hardest words right now (with **Study these**), and every topic with its own bar (tap one to study it). **Back to cards** returns to where you were.

### Glossary tab
Search Korean, English, notes, or 초성 (the search bar stays at the top while you scroll). Filter by topic or list, or tap **★ only**. Add your own words here. Under **⋯** you can also **Download CSV** (it imports into Anki) or **Print a cheat sheet** (two columns).

- **Sort your words into topics.** When some of your words aren't in a flashcard topic, a note at the top says so: tap **Sort them**. Each word gets a suggested topic to tap, worked out from the words already in each topic and shown with the word it's based on, e.g. **＋ Worship, prayer & offerings** *like 중보기도* for 중보기도자. Or **choose any topic** (including your own), or **＋ New topic…** to make one with the word already in it. For words with no suggestion, **🤖 Ask AI** suggests one (labelled, so you can check it before you tap).
- **＋ New topic** (under ⋯) is here as well as in Flashcards.
- **Clean-up report** (under ⋯): run it whenever you like. Once a week, after 2–3 services, works well, and a dot appears on ⋯ when it's been a week. It lists:
  - words you looked up in recent services that aren't in your lists, with **Add**
  - AI words waiting for review, with ✓ to keep one and ✗ to delete it
  - words that need a topic, with the suggested topic one tap away
  - possible typos (one letter away from a word you have)
  - words you added that a list already has
  - words you keep missing in Flashcards
  - deleted words still listed in your topics

  Nothing changes until you press a button. **×** on any item means no or not needed (for example, a lookup where the AI was just wrong): it hides the item for good. **Hide all** does a whole section. **Show hidden items** at the bottom brings everything back. The × at the top closes the report, and so does tapping outside it.

### Ready for Sunday? (settings)
Open settings (the slider icon, top right; it opens as its own page, and **Done** or any tab takes you back) and tap **✓ Ready for Sunday? Run the check**, so you don't have to test-run the app yourself. It does each thing for real and says plainly what's wrong:
- the connection and your sign-in
- whether this device has the newest version of the app (if not, **Reload now**)
- that saving works: it saves a change and reads it back
- that your words load and answer instantly
- the Bible: ESV and 개역한글 for this session's passage, which also loads the passage so it shows if the signal drops
- that the AI answers, and how fast
- that this device keeps an offline copy

On the website, a small **↻ Update** button also appears at the top whenever a newer version has been published; tap it to reload.

## Adding words

- **From the app:** use *Save as my word*, Glossary → *Add a word*, or confirm AI words. They're saved with the rest of [your data](#your-data); `"status": "ai"` means not reviewed yet.
- **A whole new list:** copy a block in [`data/word-lists.js`](data/word-lists.js):
  ```js
  { id: "wl14", title: "Word List #14", entries: [
    ["희년", "Year of Jubilee"],
    ["맹세", "oath", { alt: ["맹새"], note: "…", star: true }],
  ]},
  ```
  `alt` holds other spellings to accept, `note` holds nuance shown in yellow, and `star` adds the word to the Starred deck.
  Then add each new word to a topic in [`data/topics.js`](data/topics.js), so it shows up in that topic's flashcard deck.
- **A Bible name or place:** add it to [`data/bible-names.js`](data/bible-names.js) in the same format, spelled as in 개역한글 (put modern spellings in `alt`). Add `noScan: true` if it's also an everyday word. It joins the *Bible people & places* topic by itself.

## AI for words not in your lists (fallback only)

The AI is used only when your lists don't answer, and its answers are always labelled **🤖 AI suggestion — verify**. Single words are saved to the Glossary as *AI · unreviewed* for you to confirm later.

The app tries these in order, skipping any that aren't set up (change the order with `AI_PROVIDERS`):
1. **Gemini** (`GEMINI_API_KEY`, free): the best Korean. It also gives the Korean **"Did you mean (AI guess)"** chips when you type a word by ear and misspell it. If one of its guesses is already in your lists, your entry is shown instead. On the free tier, Google sometimes answers "busy" (about 1 lookup in 8 when tested). The app then moves straight on to the next AI.
2. **Claude** (`ANTHROPIC_API_KEY`, optional and paid): the highest quality.
3. **On the Mac:** the local model through Ollama (free, private). Run `ollama pull exaone3.5:7.8b` and the app picks it automatically. It doesn't make Korean spelling guesses; it got them wrong too often in testing.
4. **On the website:** Cloudflare's **Gemma 4** (free daily allowance), with "thinking" turned off for speed. It also makes Korean spelling guesses. It replaced Llama 3.3 after a side-by-side test (see [LIMITS.md](LIMITS.md#how-the-ais-compare)). Choose another model with `WORKERS_AI_MODEL`.

If no AI is available, you still get *Not in your word lists*, the glossary's own "Did you mean" suggestions, and **Save as my word**.

## Your data

Your **words, AI words waiting for review, flashcard progress, saved decks, sessions (transcripts), and settings** are all saved on the server. On the website that's Cloudflare, so **every phone, tablet and PC you sign in on shares the same data.** The theme, the open tab, and which session is open stay per device.

- **Changes save instantly.** They go to Cloudflare right away. Your other devices show them within about a minute while the app is open, and right away when you switch back to it.
- **It works offline too.** Each device keeps a copy, so a dropped signal mid-service doesn't stop you. Changes made offline are saved as soon as the connection is back. Settings (the slider icon, top right) shows the status.
- **Changes don't overwrite each other.** Each item remembers when it last changed, and the newest change wins. A phone that's been asleep can't wipe out newer progress from the PC, and deleted items stay deleted.
- **Mac mode keeps its own copy** in `data/my-data.json`, so it works without internet. While it runs, it merges that copy with the website automatically: when it starts, when the app refreshes, and a couple of seconds after each change. The terminal shows each merge (`↕ Synced: …`). If the website can't be reached, the Mac carries on from its own copy and catches up later. This uses your Cloudflare sign-in from setup; if it ever asks, run `npx wrangler login`. To turn it off, add `SYNC_WITH_WEBSITE=off` to `.env.local`.
- **`npm run sync`** does the same merge by hand, without starting the app. Nothing is deleted, and it's safe to run any time. `npm run sync -- --dry-run` shows what would change without changing anything.
- **Sessions:** **Sessions** opens the New session page: title, passage (it shows how it reads it) and speaker (a dropdown of your past speakers, then the pastors from your sermon recordings, or **Someone new…** to type a name; the same pastor typed two ways, e.g. an English and a Korean name, counts as one). **History** on that page lists every session by month, with search (title, passage in either language, speaker, date), sort (newest, oldest, last used, A–Z) and a speaker dropdown; tap one to open it. Sessions made by accident (nothing looked up or pinned, over a week old) can be deleted in one go at the bottom. Tap a session's name at the top, or **Edit** in History, to rename it, change its passage and speaker, or **⤓ Export** it. Tap outside any box (or ×) to close it.
- An AI word you reject (✗) isn't auto-saved again the next time the AI suggests it. You can still add it yourself.

Your data is never committed to git. This repository is public; only the built-in word lists in `data/word-lists.js` are in it.

## Project layout

```
server.js                  Mac server (Express): static app, /api/esv, /api/translate, /api/suggest-topics, /api/custom-words, /api/sync, phone mode
functions/                 the same APIs for the website (Cloudflare Pages Functions) + password gate (_middleware.js)
server/core/               shared by both: ai.js (Gemini/Claude/Workers AI), esv.js, auth.js,
                           user-data.js + user-data-api.js (your data: items, newest change wins), custom-words.js (word rules)
server/web/                website-only: d1-store.js (Cloudflare database), providers.js; server/schema.sql
server/file-store.js       Mac storage (data/my-data.json)
server/website-link.js     Mac ↔ website merging (automatic in Mac mode, and npm run sync)
server/phone-access.js     Mac phone mode: access code, unlock page, rate limiting
lib/glossary.js            deterministic lookup / scan / fuzzy / reverse lookup (runs in the browser)
lib/korean.js              Hangul helpers (jamo, 초성, particles, conjugation forms)
lib/reference.js           scripture reference parser (EN + KO)
lib/scripture-service.js   passage assembly + ESV alignment (browser); lib/verse-counts.js
lib/mt-prompt.js           AI prompts
lib/numbers.js             Korean numbers, units and dates → English (and English amounts → Korean)
lib/sessions.js            Sessions history: sort, search, speaker filter, month groups
lib/speakers.js            pastors: profiles + session speakers, their flashcard decks, AI hints
lib/topic-suggest.js       suggested flashcard topics for your words (no AI)
data/word-lists.js         YOUR word lists (incl. Darakbang terms) + scripture lists
data/bible-names.js        Bible people, places and names of God (개역한글 spellings, ESV English)
data/topics.js             which words go in which flashcard topic deck
data/my-data.json          your data on the Mac (not committed — the repo is public)
public/                    the app (index.html, styles.css, js/ — js/sync.js keeps devices in step, js/cleanup.js the
                           clean-up report, js/ready-check.js the Ready for Sunday check, icons/, bible/…)
scripts/                   build-bibles, build-web, web-setup, sync (npm run sync)
tests/                     vitest
```
