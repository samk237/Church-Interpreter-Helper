import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BIBLE_NAMES } from "../data/bible-names.js";
import { WORD_LISTS } from "../data/word-lists.js";
import { buildGlossary } from "../lib/glossary.js";

const g = buildGlossary([...WORD_LISTS, BIBLE_NAMES]);
const compact = (s) => s.replace(/\s+/g, "");
// Names that aren't in the 개역한글 text itself (it translates them, or they come from hymns).
const NOT_IN_KRV = new Set(["마라나타", "갈보리"]);

describe("Bible names & places (data/bible-names.js)", () => {
  it("spells every name the way the Korean Bible does", () => {
    const dir = path.join(import.meta.dirname, "..", "public", "bible", "krv");
    const text = compact(Array.from({ length: 66 }, (_, i) => JSON.parse(fs.readFileSync(path.join(dir, `${i}.json`), "utf8")).flat().join(" ")).join(" "));
    const missing = BIBLE_NAMES.entries
      .filter(([ko, , o]) => !NOT_IN_KRV.has(ko) && ![ko, ...(o?.alt ?? [])].some((f) => text.includes(compact(f))))
      .map(([ko]) => ko);
    expect(missing).toEqual([]);
  });

  it("has no duplicates and an English name for each", () => {
    const keys = BIBLE_NAMES.entries.map(([ko]) => compact(ko));
    expect(new Set(keys).size).toBe(keys.length);
    expect(BIBLE_NAMES.entries.every(([, en]) => en && en.trim() === en)).toBe(true);
  });

  it("looks names up, including the modern spellings", () => {
    expect(g.lookup("브엘세바").exact[0].en).toBe("Beersheba");
    expect(g.lookup("이집트").exact[0].en).toBe("Egypt");
    expect(g.lookup("바로").exact[0].en).toBe("Pharaoh"); // typed on its own
  });

  it("finds names in sermon text, but not everyday words that look like names", () => {
    const found = (t) => g.scan(t).map((m) => m.entry.ko);
    expect(found("아브라함이 브엘세바에서 이삭을")).toEqual(["아브라함", "브엘세바", "이삭"]);
    expect(found("바로 그 때 누가 왔는지 아이가 다소 놀랐다")).toEqual([]);
    expect(found("목이 마르다")).not.toContain("마르다");
  });
});
