import { describe, expect, it } from "vitest";
import { TOPICS } from "../data/topics.js";
import { WORD_LISTS } from "../data/word-lists.js";
import { BIBLE_NAMES } from "../data/bible-names.js";
import { buildGlossary } from "../lib/glossary.js";

const g = buildGlossary([...WORD_LISTS, BIBLE_NAMES], []);

describe("flashcard topics (data/topics.js)", () => {
  it("has unique ids and titles", () => {
    expect(new Set(TOPICS.map((t) => t.id)).size).toBe(TOPICS.length);
    expect(TOPICS.every((t) => t.title && t.words.length)).toBe(true);
  });

  it("only names words that are in the word lists (no typos)", () => {
    const unknown = TOPICS.flatMap((t) => t.words.filter((ko) => !g.get(ko)).map((ko) => `${t.id}: ${ko}`));
    expect(unknown).toEqual([]);
  });

  it("doesn't list a word twice in one topic", () => {
    const dupes = TOPICS.flatMap((t) => t.words.filter((ko, i) => t.words.findIndex((x) => g.get(x)?.id === g.get(ko)?.id) !== i).map((ko) => `${t.id}: ${ko}`));
    expect(dupes).toEqual([]);
  });

  it("puts every word from the word lists in at least one topic (add new words to a topic)", () => {
    const sorted = new Set(TOPICS.flatMap((t) => t.words.map((ko) => g.get(ko)?.id)));
    expect(g.entries.filter((e) => !sorted.has(e.id)).map((e) => e.ko)).toEqual([]);
  });
});

describe("topics for words you add", async () => {
  const { upsertWord } = await import("../server/core/custom-words.js");

  it("saves a topic, keeps it on later edits, clears it with []", () => {
    let { words } = upsertWord([], { ko: "새말", en: "new word", topics: ["salvation"] }, "t1");
    expect(words[0].topics).toEqual(["salvation"]);
    ({ words } = upsertWord(words, { ko: "새말", en: "new word (edited)" }, "t2"));
    expect(words[0].topics).toEqual(["salvation"]);
    ({ words } = upsertWord(words, { ko: "새말", en: "new word", topics: [] }, "t3"));
    expect(words[0]).not.toHaveProperty("topics");
  });

  it("keeps the topic when the Korean spelling is fixed, and ignores junk ids", () => {
    let { words } = upsertWord([], { ko: "구재", en: "relief", topics: ["life", "Not An Id!", 5] }, "t1");
    expect(words[0].topics).toEqual(["life"]);
    ({ words } = upsertWord(words, { ko: "구제", en: "relief", replaces: "구재" }, "t2"));
    expect(words).toMatchObject([{ ko: "구제", topics: ["life"] }]);
  });

  it("carries the topic into the glossary entry", () => {
    const g2 = buildGlossary(WORD_LISTS, [{ ko: "새말", en: "new word", topics: ["worship"], status: "confirmed" }]);
    expect(g2.get("새말").topics).toEqual(["worship"]);
    expect(g2.get("구원").topics).toEqual([]); // built-in words get theirs from data/topics.js
  });
});
