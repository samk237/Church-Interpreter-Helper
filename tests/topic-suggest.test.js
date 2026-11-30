import { describe, expect, it } from "vitest";
import { BIBLE_NAMES } from "../data/bible-names.js";
import { TOPICS } from "../data/topics.js";
import { WORD_LISTS } from "../data/word-lists.js";
import { buildGlossary } from "../lib/glossary.js";
import { englishWords, topicSuggester } from "../lib/topic-suggest.js";

const g = buildGlossary([...WORD_LISTS, BIBLE_NAMES]);
const suggest = topicSuggester(TOPICS.map((t) => ({ id: t.id, title: t.title, words: t.words.map((ko) => g.get(ko)).filter(Boolean) })));
const first = (ko, en) => suggest({ ko, en })[0];

describe("topic suggestions for your own words (no AI)", () => {
  it("puts a word with the words it contains or shares", () => {
    expect(first("중보기도자", "intercessor")).toMatchObject({ id: "worship", like: "중보기도" });
    expect(first("부흥회", "revival meeting")).toMatchObject({ id: "ministry", like: "부흥" });
    expect(first("세례식", "baptism ceremony")).toMatchObject({ id: "sacraments", like: "세례" });
    expect(first("장로교", "Presbyterian church")).toMatchObject({ id: "church", like: "장로" });
  });
  it("offers a close second choice", () => {
    expect(suggest({ ko: "회개기도", en: "prayer of repentance" }).map((s) => s.id)).toEqual(["sin", "worship"]);
  });
  it("says nothing rather than guess", () => {
    expect(suggest({ ko: "금식", en: "fasting" })).toEqual([]);
  });
  it("matches related English forms", () => {
    expect(englishWords("missions")).toEqual(englishWords("mission"));
    expect(englishWords("intercessory prayer")).toEqual(englishWords("intercessor prayers"));
  });
});
