import { describe, expect, it } from "vitest";
import { buildGlossary } from "../lib/glossary.js";
import { buildTermPrompt, buildTranslatePrompt } from "../lib/mt-prompt.js";
import { filterSessions } from "../lib/sessions.js";
import { allSpeakers, deckFor, profileFor, speakerHints, speakerLabel } from "../lib/speakers.js";
import { parseTranslateRequest } from "../server/core/ai.js";
import { parseSyncItems } from "../server/core/user-data.js";

// Made-up profiles and sessions (real ones are personal data and never in the repo).
const ji = { id: "박은혜 목사", name: "Pastor Park", ko: "박은혜 목사", aliases: ["Pastor Grace Park"], sermons: 20, words: ["칭의", "성화"], phrases: [{ ko: "영적 문제", en: "spiritual problems" }, { ko: "렘넌트", en: "remnants" }] };
const kim = { id: "김요셉 목사", name: "김요셉 목사", ko: "김요셉 목사", aliases: [], sermons: 5, words: ["성화"], phrases: [] };
const lee = { id: "이한나 목사", name: "이한나 목사", ko: "이한나 목사", aliases: [], sermons: 9, words: [], phrases: [] };
const profiles = [kim, ji, lee];
const sessions = [
  { id: "a", speaker: "Pastor Park", createdAt: 1, transcript: [{ role: "user", text: "심방" }, { role: "user", text: "언약을" }, { role: "assistant", text: "covenant" }], pins: [{ ko: "기업", en: "inheritance" }] },
  { id: "b", speaker: "박은혜 목사", createdAt: 2, transcript: [] },
  { id: "c", speaker: "Pastor Choi", createdAt: 3, transcript: [{ role: "user", text: "성화" }] },
];
const glossary = buildGlossary(
  [{ id: "t", title: "Test", entries: [["칭의", "justification"], ["성화", "sanctification"], ["언약", "covenant"], ["기업", "inheritance"], ["렘넌트", "remnant"]] }],
  [
    { ko: "심방", en: "home visitation", status: "ai" },
    // the import puts a pastor's phrases in the Glossary's "needs review" list
    { ko: "영적 문제", en: "spiritual problems", status: "ai" },
    { ko: "상담", en: "counseling", status: "ai" },
    { ko: "상담사", en: "counselors", status: "ai" },
  ]
);
const rejected = { ...ji, phrases: [...ji.phrases, { ko: "대부분", en: "children" }] }; // ✗ in review: no longer a word

describe("Pastors and other speakers", () => {
  it("finds a profile by any name it goes by", () => {
    expect(profileFor("pastor  park", profiles)).toBe(ji);
    expect(profileFor("Pastor Grace Park", profiles)).toBe(ji);
    expect(profileFor("박은혜 목사", profiles)).toBe(ji);
    expect(profileFor("Pastor Choi", profiles)).toBeNull();
    expect(profileFor("", profiles)).toBeNull();
  });

  it("lists your session speakers first (one entry per person), then pastors from the videos by sermons", () => {
    const list = allSpeakers(sessions, profiles);
    expect(list.map((sp) => [sp.key, sp.count])).toEqual([
      ["pastor choi", 1],
      ["박은혜 목사", 2], // "Pastor Park" and "박은혜 목사" are the same person
      ["이한나 목사", 0],
      ["김요셉 목사", 0],
    ]);
    const park = list[1];
    expect(park.profile).toBe(ji);
    expect(park.keys).toEqual(expect.arrayContaining(["박은혜 목사", "pastor park", "pastor grace park"]));
    expect(speakerLabel(park)).toBe("박은혜 목사"); // the name last typed already is the Korean one
    expect(speakerLabel({ name: "Pastor Park", profile: ji })).toBe("Pastor Park · 박은혜 목사");
    expect(speakerLabel(list[2])).toBe("이한나 목사");
  });

  it("filters History by every spelling of one person", () => {
    const park = allSpeakers(sessions, profiles)[1];
    expect(filterSessions(sessions, { speaker: park.keys }).map((s) => s.id)).toEqual(["a", "b"]);
  });

  it("builds a deck from their sessions, their profile, and their phrases that aren't in the glossary", () => {
    const park = allSpeakers(sessions, profiles)[1];
    const deck = deckFor(park, { sessions, glossary });
    // 언약 (looked up as 언약을) and 기업 (pinned) from sessions; 심방 is an unreviewed AI word, so not yet
    // 렘넌트 is in the glossary now, so its English comes from there
    expect(deck.entries.map((e) => e.ko)).toEqual(["언약", "기업", "칭의", "성화", "렘넌트"]);
    expect(deck.live).toEqual([{ ko: "영적 문제", en: "spiritual problems" }]);
  });

  it("drops a phrase you rejected in review, and from the AI hints too", () => {
    const park = { ...allSpeakers(sessions, profiles)[1], profile: rejected };
    expect(deckFor(park, { sessions, glossary }).live.map((p) => p.ko)).toEqual(["영적 문제"]);
    expect(speakerHints("대부분 영적 문제", rejected, glossary)).toEqual([{ ko: "영적 문제", en: "spiritual problems" }]);
  });

  it("leaves out words you took out of the deck", () => {
    const park = allSpeakers(sessions, profiles)[1];
    const deck = deckFor(park, { sessions, glossary, hidden: ["성화", "영적 문제"] });
    expect(deck.entries.map((e) => e.ko)).not.toContain("성화");
    expect(deck.live).toEqual([]);
  });

  it("gives a speaker typed for the first time a deck from their sessions", () => {
    const choi = allSpeakers(sessions, profiles)[0];
    expect(deckFor(choi, { sessions, glossary }).entries.map((e) => e.ko)).toEqual(["성화"]);
  });

  it("sends the speaker's own phrases in the text to the AI, as softer hints than the glossary", () => {
    expect(speakerHints("아이들의 영적 문제를 진단하는", ji, glossary)).toEqual([{ ko: "영적 문제", en: "spiritual problems" }]);
    expect(speakerHints("렘넌트", ji, glossary)).toEqual([]); // a glossary word: sent as a normal hint already
    const counselor = { phrases: [{ ko: "상담", en: "counseling" }, { ko: "상담사", en: "counselors" }] };
    expect(speakerHints("영적 상담사", counselor, glossary)).toEqual([{ ko: "상담사", en: "counselors" }]); // not 상담 as well
    expect(speakerHints("영적 문제", null, glossary)).toEqual([]);

    const prompt = buildTranslatePrompt("영적 문제를 진단", "ko", [{ ko: "진단", en: "diagnosis" }], [{ ko: "영적 문제", en: "spiritual problems" }]);
    expect(prompt).toMatch(/EXACTLY these glossary translations where they appear:\n- 진단 = diagnosis/);
    expect(prompt).toMatch(/Phrases from this speaker's messages.*\n- 영적 문제 = spiritual problems/);
    expect(buildTermPrompt("영적 문제", "ko", [{ ko: "영적 문제", en: "spiritual problems" }])).toMatch(/- 영적 문제 = spiritual problems/);
    expect(buildTranslatePrompt("영적 문제", "ko")).not.toMatch(/this speaker/i);
    // every prompt just says it's from a message (sermon)
    for (const p of [buildTranslatePrompt("x", "ko"), buildTermPrompt("x", "ko"), buildTermPrompt("x", "en")]) expect(p).toContain("Context: this is from a church message (a sermon).");
  });

  it("accepts speaker hints in a translate request, within limits", () => {
    const r = parseTranslateRequest({ text: "영적 문제", sourceLang: "ko", speakerHints: [{ ko: "영적 문제", en: "spiritual problems" }, { ko: 3 }, ...Array(20).fill({ ko: "x", en: "y" })] });
    expect(r.speakerHints[0]).toEqual({ ko: "영적 문제", en: "spiritual problems" });
    expect(r.speakerHints).toHaveLength(10);
    expect(parseTranslateRequest({ text: "x", sourceLang: "ko" }).speakerHints).toEqual([]);
  });

  it("syncs pastor profiles like the rest of your data", () => {
    const items = [{ c: "speakers", id: "박은혜 목사", v: JSON.stringify(ji), t: 5 }];
    expect(parseSyncItems({ items })).toEqual({ items });
  });
});
