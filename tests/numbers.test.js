import { describe, expect, it } from "vitest";
import { koreanNumber, nearNative, parseNative, parseSino, readNumber, sayNumber } from "../lib/numbers.js";

const title = (t, o) => readNumber(t, o)?.title ?? null;

describe("Korean numbers", () => {
  it("reads Sino-Korean numbers in digits, Hangul or both", () => {
    expect(parseSino("3억 5천만").value).toBe(350_000_000);
    expect(parseSino("1억2천3백만").value).toBe(123_000_000);
    expect(parseSino("삼천").value).toBe(3000);
    expect(parseSino("이십오").value).toBe(25);
    expect(parseSino("1.5억").value).toBe(150_000_000);
    expect(parseSino("2,500만").value).toBe(25_000_000);
    expect(parseSino("만 오천").value).toBe(15_000);
    expect(parseSino("삼사")).toBeNull();
    expect(parseSino("십백")).toBeNull();
  });

  it("reads native numbers 1–99", () => {
    expect(parseNative("열두").value).toBe(12);
    expect(parseNative("스무").value).toBe(20);
    expect(parseNative("스물다섯").value).toBe(25);
    expect(parseNative("마흔아홉").value).toBe(49);
    expect(parseNative("스무다섯")).toBeNull();
  });

  it("reads native numbers typed on their own", () => {
    expect(readNumber("서른여섯")).toEqual({ title: "36", lines: [] });
    expect(title("서른 여섯")).toBe("36");
    expect(title("스물세")).toBe("23"); // not 스물 + 세 (years old)
    expect(title("열하나")).toBe("11");
    expect(title("다섯")).toBe("5");
    expect(title("서른쯤")).toBe("about 30");
    expect(title("마흔 정도")).toBe("about 40");
    // Short words that are also ordinary words need a counter after them.
    for (const word of ["열", "쉰", "한", "두", "세", "네", "스무"]) expect(readNumber(word), word).toBeNull();
  });

  it("reads a native number with a one-letter typo, and says so", () => {
    expect(readNumber("서른여석")).toEqual({ title: "36", lines: ["Read as 서른여섯 (you typed 서른여석)"] });
    expect(title("서른여석 살")).toBe("36 years old");
    expect(nearNative("마은아홉")).toEqual({ value: 49, word: "마흔아홉" });
    expect(nearNative("여석")).toBeNull(); // too short to guess
    expect(nearNative("서른여섯")).toBeNull(); // nothing to correct
  });

  it("reads ordinals", () => {
    expect(readNumber("첫째")).toEqual({ title: "first", lines: ["1st", "also “the eldest (child)”"] });
    expect(title("둘째")).toBe("second");
    expect(title("세 번째")).toBe("third");
    expect(title("두번째")).toBe("second");
    expect(title("스물한 번째")).toBe("21st");
    expect(title("3번째")).toBe("third");
    expect(readNumber("몇 번째")).toBeNull();
    expect(readNumber("통째")).toBeNull();
  });

  it("says big numbers the English way", () => {
    expect(sayNumber(350_000_000)).toBe("350 million");
    expect(sayNumber(3_500_000_000)).toBe("3.5 billion");
    expect(sayNumber(123_456_789)).toBe("about 123.5 million");
    expect(sayNumber(32_500)).toBe("32,500");
    expect(koreanNumber(350_000_000)).toBe("3억 5천만");
    expect(koreanNumber(1_500_000)).toBe("150만");
  });

  it("turns whole inputs into English", () => {
    expect(readNumber("3억 5천만")).toEqual({ title: "350 million", lines: ["350,000,000"] });
    expect(title("삼천 명")).toBe("3,000 people");
    expect(title("오천여 명")).toBe("over 5,000 people");
    expect(title("100명 이상")).toBe("100 people or more");
    expect(title("약 3억")).toBe("about 300 million");
    expect(title("수천 명")).toBe("thousands of people");
    expect(title("스무 살")).toBe("20 years old");
    expect(title("한 번")).toBe("once");
    expect(title("두 분")).toBe("2 people (honorific)");
    expect(title("30분")).toBe("30 minutes");
    expect(title("일만 달란트")).toBe("10,000 talents");
  });

  it("converts money and units", () => {
    expect(readNumber("3억5천만 원").lines).toContain("≈ $250,000 (at ₩1,400 = $1; change it in Settings)");
    expect(readNumber("3억5천만 원", { wonPerDollar: 1250 }).lines[1]).toMatch(/^≈ \$280,000 \(at ₩1,250/);
    expect(readNumber("30평").lines).toEqual(["≈ 99 m² ≈ 1,067 sq ft"]);
    expect(readNumber("170센티").lines).toEqual(["≈ 5 ft 7 in"]);
    expect(readNumber("30도").lines[0]).toMatch(/86°F/);
  });

  it("reads dates and times", () => {
    expect(title("11월 30일")).toBe("November 30");
    expect(title("2026년 11월 30일")).toBe("November 30, 2026");
    expect(title("유월")).toBe("June");
    expect(title("오후 3시 30분")).toBe("3:30 PM");
    expect(title("세 시 반")).toBe("3:30");
    expect(title("열두시")).toBe("12:00");
  });

  it("leaves ordinary words alone", () => {
    for (const word of ["만세", "구원", "사원", "백성", "천국", "천사", "십일조", "오만", "이 사람", "이 장", "세시", "한시", "오리", "삼일", "십자가", "만군", "삼위일체", "만"]) {
      expect(readNumber(word), word).toBeNull();
    }
  });

  it("reads English amounts in Korean", () => {
    expect(title("350 million")).toBe("3억 5천만");
    expect(title("$2.5 million")).toBe("250만 달러");
    expect(title("350,000,000")).toBe("3억 5천만");
    expect(readNumber("hello")).toBeNull();
  });
});
