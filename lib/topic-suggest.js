/**
 * Which flashcard topic does a new word belong in? (deterministic — no AI)
 *
 * A word goes with the words it shares the most with: Korean pieces (중보기도자 contains 중보기도) and
 * English meaning words (revival meeting ~ revival). Rare shared pieces count for more than common ones.
 * Each suggestion says which word it's based on, so you can judge it: "like 중보기도".
 */

const STOP = new Set(
  "the of to and a an in on for with by at from or as is be are was one's oneself someone something somebody it its this that very not no do does make get have has god's".split(" ")
);

const compact = (s) => String(s ?? "").normalize("NFC").replace(/[\s.,!?·~\-_'"“”‘’()[\]{}<>/\\|:;]/g, "").toLowerCase();

/** A rough English stem, the same for related forms: missions/mission → miss, prayers/prayer → pray. */
function stem(w) {
  let s = w;
  if (s.length > 4 && s.endsWith("ies")) s = `${s.slice(0, -3)}y`;
  else if (/(ss|sh|ch|x)es$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
  for (const [suffix, min] of [["ing", 6], ["ied", 5], ["ed", 5], ["er", 5], ["ory", 7], ["or", 7], ["ion", 7]]) {
    if (s.length >= min && s.endsWith(suffix)) return s.slice(0, -suffix.length);
  }
  return s;
}

/** English meaning → content words: "intercessory prayer (for others)" → ["intercess", "prayer"] */
export function englishWords(en) {
  return [
    ...new Set(
      String(en ?? "")
        .toLowerCase()
        .replace(/\([^)]*\)/g, " ")
        .split(/[^a-z']+/)
        .filter((w) => w.length > 2 && !STOP.has(w))
        .map(stem)
    ),
  ];
}

/** Korean pieces: every 2-syllable chunk ("중보기도자" → 중보, 보기, 기도, 도자). */
export function koreanPieces(ko) {
  const c = compact(ko).replace(/[^가-힣]/g, "");
  if (c.length < 2) return c ? [c] : [];
  const out = new Set();
  for (let i = 0; i + 2 <= c.length; i += 1) out.add(c.slice(i, i + 2));
  return [...out];
}

/**
 * @param {Array<{ id, title, words: Array<{ ko, en }> }>} topics  the topics to choose from, with their words
 * @returns {(word: { ko, en }) => Array<{ id, title, like, score }>}  best first (at most 2)
 */
export function topicSuggester(topics) {
  const prepared = topics.map((t) => ({
    ...t,
    members: t.words.map((w) => ({ ko: w.ko, key: compact(w.ko), pieces: koreanPieces(w.ko), en: englishWords(w.en) })),
  }));
  // How many topics use a piece / an English word: the fewer, the more it tells us.
  const df = new Map();
  for (const t of prepared) {
    const seen = new Set(t.members.flatMap((m) => [...m.pieces.map((p) => `k:${p}`), ...m.en.map((w) => `e:${w}`)]));
    for (const k of seen) df.set(k, (df.get(k) ?? 0) + 1);
  }
  const weight = (k) => Math.log(1 + prepared.length / (df.get(k) ?? prepared.length));

  return function suggest(word) {
    const key = compact(word.ko);
    const pieces = koreanPieces(word.ko);
    const en = englishWords(word.en);
    const scored = [];
    for (const t of prepared) {
      let best = { score: 0, like: null };
      for (const m of t.members) {
        if (m.key === key) continue;
        let score = 0;
        // One contains the other: 중보기도자 ⊃ 중보기도, 성찬식 ⊃ 성찬
        if (m.key.length >= 2 && key.length >= 2 && (key.includes(m.key) || m.key.includes(key))) score += 2 + Math.min(m.key.length, key.length) / 2;
        for (const p of pieces) if (m.pieces.includes(p)) score += weight(`k:${p}`);
        for (const w of en) if (m.en.includes(w)) score += 1.3 * weight(`e:${w}`);
        if (score > best.score) best = { score, like: m.ko };
      }
      if (best.score >= 1.2) scored.push({ id: t.id, title: t.title, like: best.like, score: Math.round(best.score * 100) / 100 });
    }
    scored.sort((a, b) => b.score - a.score);
    // A clear runner-up is worth showing too.
    return scored.filter((s, i) => i === 0 || (i === 1 && s.score >= scored[0].score * 0.7)).slice(0, 2);
  };
}
