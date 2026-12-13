import { describe, it, expect } from "vitest";
import { isShortTerm, parseTermResponse, cleanModelOutput, buildTermPrompt, buildTranslatePrompt, soundsLike } from "../lib/mt-prompt.js";
import { buildGlossary } from "../lib/glossary.js";
import { WORD_LISTS } from "../data/word-lists.js";

describe("mt prompt helpers", () => {
  it("detects single terms vs sentences", () => {
    expect(isShortTerm("심방")).toBe(true);
    expect(isShortTerm("home visitation")).toBe(true);
    expect(isShortTerm("우리가 낙심하지 말고 끝까지 인내합시다")).toBe(false);
    expect(isShortTerm("우리가 인내합시다")).toBe(false);
    expect(isShortTerm("시기하다")).toBe(true);
  });
  it("parses English spelling corrections", () => {
    expect(parseTermResponse('{"term":"providence","korean":"섭리"}', "providance", "en")).toMatchObject({ translation: "섭리", corrected: "providence" });
    expect(parseTermResponse('{"term":"jubilee","korean":"희년"}', "jubilee", "en")).toMatchObject({ translation: "희년", corrected: null, suggestions: [] });
    expect(parseTermResponse("not json", "x", "en")).toBeNull();
  });
  it("parses Korean did-you-mean suggestions", () => {
    const r = parseTermResponse(
      'Sure: ```json\n{"english": "relief", "korean": "구제", "korean_means": "almsgiving / relief", "others": [{"korean":"구재","english":"x"},{"korean":"은혜","english":"grace"}]}\n```',
      "구재",
      "ko"
    );
    expect(r).toEqual({ translation: "almsgiving / relief", corrected: "구제", suggestions: [{ term: "구제", translation: "almsgiving / relief" }], typedIsStandard: false });
  });
  it("treats a standard Korean word as-is", () => {
    const r = parseTermResponse('{"english": "home visitation", "korean": "심방", "korean_means": "home visitation", "others": []}', "심방", "ko");
    expect(r).toMatchObject({ translation: "home visitation", corrected: null, suggestions: [], typedIsStandard: true });
  });
  it("shows the meaning of the corrected word, not of the slip", () => {
    const r = parseTermResponse('{"english": "unlikely", "korean": "언약", "korean_means": "covenant"}', "언냑", "ko");
    expect(r).toMatchObject({ translation: "covenant", corrected: "언약" });
  });
  it("only believes a did-you-mean that sounds like what was typed", () => {
    for (const [typed, meant] of [["궁휼", "긍휼"], ["맹새", "맹세"], ["귀복주의", "기복주의"], ["방사션과", "방사선과"], ["할레", "할례"], ["중보기또", "중보기도"], ["방산성과", "방사선과"], ["나한자촌", "나병환자촌"], ["하인처", "하인처럼"]]) expect(soundsLike(typed, meant), typed).toBe(true);
    // real wrong guesses the AI made for words that were typed correctly
    for (const [typed, meant] of [["방사선과", "방과후"], ["방사선과", "방향성"], ["산부인과", "성부와"], ["마취과", "마지막과"], ["세탁기", "세례기"]]) expect(soundsLike(typed, meant), typed).toBe(false);
    expect(parseTermResponse('{"english": "after school", "korean": "방과후"}', "방사선과", "ko")).toBeNull();
  });
  it("doesn't push single words toward church meanings: a sermon mentions hospitals too", () => {
    for (const p of [buildTermPrompt("방사선과", "ko"), buildTermPrompt("radiology", "en"), buildTranslatePrompt("방사선과", "ko")]) {
      expect(p).toMatch(/hospitals, work, news (and|or) daily life/);
      expect(p).not.toContain("Context: this is from a church message");
    }
    expect(buildTermPrompt("기업", "ko")).toMatch(/give the church meaning first/);
    expect(buildTranslatePrompt("우리가 낙심하지 말고 끝까지 인내합시다", "ko")).toContain("Context: this is from a church message (a sermon).");
  });
  it("cleans model output", () => {
    expect(cleanModelOutput('English: "Home visitation"')).toBe("Home visitation");
    expect(cleanModelOutput("희년 (희년은 종교적 의미에서 주로 사용되며 성경에서)")).toBe("희년");
  });
  it("forbids verse substitution in sentence prompts", () => {
    expect(buildTranslatePrompt("우리가 인내합시다", "ko")).toMatch(/Do NOT replace it with a Bible verse/);
  });
});

describe("AI-suggested words in the glossary", () => {
  const g = buildGlossary(WORD_LISTS, [
    { ko: "심방", en: "home visitation", status: "ai" },
    { ko: "희년", en: "Year of Jubilee", status: "confirmed" },
    { ko: "감동", en: "deeply moved", status: "ai" },
  ]);
  it("marks unreviewed AI words", () => {
    expect(g.get("심방").ai).toBe(true);
    expect(g.get("심방").lists).toEqual(["ai"]);
    expect(g.lookup("심방").exact[0].ko).toBe("심방"); // instant next time, no model call
  });
  it("confirmed words are normal custom words", () => {
    expect(g.get("희년").ai).toBe(false);
    expect(g.get("희년").custom).toBe(true);
  });
  it("an AI sense on a word you already have doesn't make it an AI word", () => {
    expect(g.get("감동").ai).toBe(false);
  });
});
