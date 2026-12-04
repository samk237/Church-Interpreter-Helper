/**
 * Korean numbers → English, for live interpreting (deterministic, no AI).
 *
 *   3억 5천만        → 350 million (350,000,000)
 *   1만 2천 원       → 12,000 won ≈ $9 (rate is a setting)
 *   삼천 명 · 오천여 명 → 3,000 people · over 5,000 people
 *   스무 살 · 열두 시 반 → 20 years old · 12:30
 *   서른여섯 · 서른여석 (typo) → 36 · 첫째 · 세 번째 → first · third
 *   30평 · 170센티 · 30도 → m² / sq ft · 5 ft 7 in · °F
 *   11월 30일 · 오후 3시 → November 30 · 3:00 PM
 *   수천 명          → thousands of people
 *   350 million (English) → 3억 5천만
 *
 * readNumber(text) returns null unless the WHOLE text is a number (plus an optional unit), so ordinary
 * words that happen to start with a number syllable (백성, 천국, 구원, 만세…) are left alone.
 */

import { toJamo } from "./korean.js";

const SINO_DIGIT = { 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 륙: 6, 칠: 7, 팔: 8, 구: 9 };
const SMALL = { 십: 10, 백: 100, 천: 1000 };
const BIG = { 만: 1e4, 억: 1e8, 조: 1e12, 경: 1e16 };

const NATIVE_TENS = [["스물", 20], ["스무", 20], ["서른", 30], ["마흔", 40], ["예순", 60], ["일흔", 70], ["여든", 80], ["아흔", 90], ["열", 10], ["쉰", 50]];
const NATIVE_ONES = [["하나", 1], ["다섯", 5], ["여섯", 6], ["일곱", 7], ["여덟", 8], ["아홉", 9], ["한", 1], ["둘", 2], ["두", 2], ["셋", 3], ["세", 3], ["석", 3], ["넷", 4], ["네", 4], ["넉", 4]];

// Native numbers typed on their own (no counter after them): compounds like 서른여섯, and these.
// 열 (fever), 쉰 (hoarse), 한 / 두 / 세 / 네 (also ordinary words) only count before a counter: 열 명, 세 번.
const BARE_NATIVE = new Set(["하나", "둘", "셋", "넷", "다섯", "여섯", "일곱", "여덟", "아홉", "스물", "서른", "마흔", "예순", "일흔", "여든", "아흔"]);
// Every two-part native number (스물하나 … 아흔아홉) as jamo, for reading a one-letter typo: 서른여석 → 서른여섯.
const NATIVE_COMPOUNDS = NATIVE_TENS.filter(([t]) => t !== "스무").flatMap(([t, tv]) =>
  NATIVE_ONES.map(([o, ov]) => ({ word: t + o, value: tv + ov, jamo: toJamo(t + o) }))
);
const ORDINAL_WORDS = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth"];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Words that read as numbers but almost always mean something else when typed on their own.
const NOT_NUMBERS = new Set(["오만", "이만", "천사", "십일조", "사천", "이천", "억만", "삼천리"]);

const group = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const plural = (n, one, many = `${one}s`) => (n === 1 ? one : many);
const tidy = (n) => (Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 100) / 100);

/** A number that's easy to say: 350000000 → "350 million"; 123456789 → "about 123.5 million". */
export function sayNumber(n) {
  for (const [scale, name] of [[1e12, "trillion"], [1e9, "billion"], [1e6, "million"]]) {
    if (n >= scale) {
      const x = n / scale;
      const exact = Math.abs(x * 100 - Math.round(x * 100)) < 1e-6;
      return exact ? `${group(Math.round(x * 100) / 100)} ${name}` : `about ${group(Math.round(x * 10) / 10)} ${name}`;
    }
  }
  return group(tidy(n));
}

/** Korean reading of a number: 350000000 → "3억 5천만", 12340000 → "1,234만". */
export function koreanNumber(n) {
  let rest = Math.round(n);
  if (rest === 0) return "0";
  const parts = [];
  for (const [u, name] of [[1e12, "조"], [1e8, "억"], [1e4, "만"]]) {
    const q = Math.floor(rest / u);
    if (q) {
      parts.push(`${smallKorean(q)}${name}`);
      rest -= q * u;
    }
  }
  if (rest) parts.push(group(rest));
  return parts.join(" ");
}
function smallKorean(q) {
  if (q % 1000 === 0) return `${q / 1000}천`;
  if (q >= 1000 && q % 100 === 0) return `${Math.floor(q / 1000)}천${(q % 1000) / 100}백`;
  return group(q);
}

/**
 * Sino-Korean numbers, in digits, Hangul or both: "3억 5천만", "삼천", "1.5억", "2,500만", "이십오".
 * Returns { value, syllables, digits } or null.
 */
export function parseSino(raw) {
  const s = String(raw ?? "").replace(/(\d),(?=\d{3})/g, "$1").replace(/\s+/g, "");
  if (!s) return null;
  let i = 0;
  let total = 0;
  let section = 0;
  let cur = null;
  let lastSmall = Infinity;
  let lastBig = Infinity;
  let syllables = 0;
  let digits = false;
  while (i < s.length) {
    const m = /^\d+(?:\.\d+)?/.exec(s.slice(i));
    if (m) {
      if (cur !== null) return null;
      cur = Number.parseFloat(m[0]);
      digits = true;
      i += m[0].length;
      continue;
    }
    const ch = s[i];
    if (ch in SINO_DIGIT) {
      if (cur !== null) return null; // 삼사 isn't a number
      cur = SINO_DIGIT[ch];
    } else if (ch in SMALL) {
      const u = SMALL[ch];
      if (u >= lastSmall) return null; // 십백 is backwards
      section += (cur ?? 1) * u;
      lastSmall = u;
      cur = null;
    } else if (ch in BIG) {
      const u = BIG[ch];
      if (u >= lastBig) return null;
      total += (section + (cur ?? 0) || 1) * u;
      section = 0;
      cur = null;
      lastSmall = Infinity;
      lastBig = u;
    } else {
      return null;
    }
    syllables += 1;
    i += 1;
  }
  total += section + (cur ?? 0);
  return { value: tidy(total), syllables, digits };
}

/** Native Korean 1–99 (used with counters): 한, 두, 세, 열두, 스무, 스물다섯, 마흔아홉. */
export function parseNative(raw) {
  const s = String(raw ?? "").replace(/\s+/g, "");
  if (!s) return null;
  let value = 0;
  let rest = s;
  const tens = NATIVE_TENS.find(([w]) => rest.startsWith(w));
  if (tens) {
    value += tens[1];
    rest = rest.slice(tens[0].length);
  }
  if (rest) {
    const ones = NATIVE_ONES.find(([w]) => rest === w);
    if (!ones) return null;
    if (tens && tens[0] === "스무") return null; // 스무 only stands alone
    value += ones[1];
  }
  return value ? { value, compound: Boolean(tens && rest) } : null;
}

/** Edit distance between two jamo arrays (letters added, dropped or swapped). */
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/**
 * A native number with one letter wrong: 서른여석 → 서른여섯 (36), 마은아홉 → 마흔아홉.
 * Only for three syllables or more, so short words are never "corrected" into numbers.
 * Returns { value, word } or null (also null when two different numbers are equally close).
 */
export function nearNative(raw) {
  const s = String(raw ?? "").replace(/\s+/g, "");
  if (!/^[가-힣]{3,5}$/.test(s)) return null;
  const jamo = toJamo(s);
  const close = NATIVE_COMPOUNDS.filter((c) => Math.abs(c.jamo.length - jamo.length) <= 1 && editDistance(jamo, c.jamo) === 1);
  const values = new Set(close.map((c) => c.value));
  return values.size === 1 ? { value: close[0].value, word: close[0].word } : null;
}

// ---------------------------------------------------------------------------
// Units and counters. Each: [Korean forms], English, (n, opts, ctx) => extra lines.
// ---------------------------------------------------------------------------
const UNITS = [
  { ko: ["원"], en: (n) => `${say(n)} won`, more: (n, o) => [`≈ ${dollars(n / o.wonPerDollar)} (at ₩${group(o.wonPerDollar)} = $1; change it in Settings)`] },
  { ko: ["달러", "불"], en: (n) => `$${say(n)}`, more: (n, o) => [`≈ ₩${koreanNumber(n * o.wonPerDollar)} (${say(n * o.wonPerDollar)} won)`] },
  { ko: ["명", "사람", "인"], en: (n) => `${say(n)} ${plural(n, "person", "people")}` },
  { ko: ["분"], en: (n, o, ctx) => (ctx.native ? `${say(n)} ${plural(n, "person", "people")} (honorific)` : `${say(n)} ${plural(n, "minute")}`) },
  { ko: ["살"], en: (n) => `${say(n)} ${plural(n, "year")} old` },
  { ko: ["세"], digitsOnly: true, en: (n) => `${say(n)} ${plural(n, "year")} old` },
  { ko: ["년"], en: (n) => (Number.isInteger(n) && n >= 1000 && n <= 2200 ? `the year ${n} (or ${group(n)} years)` : `${say(n)} ${plural(n, "year")}`) },
  { ko: ["개월", "달"], en: (n) => `${say(n)} ${plural(n, "month")}` },
  { ko: ["주", "주일", "주간"], en: (n) => `${say(n)} ${plural(n, "week")}` },
  { ko: ["일"], en: (n) => (Number.isInteger(n) && n <= 31 ? `${say(n)} ${plural(n, "day")} (or the ${ordinal(n)})` : `${say(n)} ${plural(n, "day")}`) },
  { ko: ["시간"], en: (n) => `${say(n)} ${plural(n, "hour")}` },
  { ko: ["번", "회", "차례"], en: (n) => (n === 1 ? "once" : n === 2 ? "twice" : `${say(n)} times`) },
  { ko: ["배"], en: (n) => `${say(n)} times (${say(n)}-fold)`, more: (n) => (n === 100 ? ["“a hundredfold”"] : n === 30 || n === 60 ? [`“${n}-fold”`] : []) },
  { ko: ["개"], en: (n) => `${say(n)} ${plural(n, "item")}` },
  { ko: ["권"], en: (n) => `${say(n)} ${plural(n, "book")} / ${plural(n, "volume")}` },
  { ko: ["장"], en: (n) => `${say(n)} ${plural(n, "chapter")} (or ${plural(n, "sheet")})` },
  { ko: ["절"], en: (n) => `${say(n)} ${plural(n, "verse")}` },
  { ko: ["마리"], en: (n) => `${say(n)} (animals / fish)` },
  { ko: ["가지"], en: (n) => `${say(n)} ${plural(n, "kind")} / ${plural(n, "way")}` },
  { ko: ["곳", "군데"], en: (n) => `${say(n)} ${plural(n, "place")}` },
  { ko: ["층"], en: (n) => `${ordinal(n)} floor (${say(n)} ${plural(n, "floor")})` },
  { ko: ["교회"], en: (n) => `${say(n)} ${plural(n, "church", "churches")}` },
  { ko: ["퍼센트", "프로", "%"], en: (n) => `${say(n)} percent` },
  { ko: ["도"], en: (n) => `${say(n)} degrees`, more: (n) => [`${group(tidy(n))}°C ≈ ${group(Math.round(n * 1.8 + 32))}°F (if it's a temperature)`] },
  { ko: ["평"], en: (n) => `${say(n)} pyeong`, more: (n) => [`≈ ${group(Math.round(n * 3.3058))} m² ≈ ${group(Math.round(n * 35.58))} sq ft`] },
  { ko: ["킬로미터", "km"], en: (n) => `${say(n)} km`, more: (n) => [`≈ ${group(tidy(n * 0.6214))} miles`] },
  { ko: ["킬로그램", "kg"], en: (n) => `${say(n)} kg`, more: (n) => [`≈ ${group(Math.round(n * 2.2046))} lb`] },
  { ko: ["킬로", "키로"], en: (n) => `${say(n)} kilos`, more: (n) => [`≈ ${group(Math.round(n * 2.2046))} lb (if kg) · ≈ ${group(tidy(n * 0.6214))} miles (if km)`] },
  { ko: ["센티미터", "센티", "cm"], en: (n) => `${say(n)} cm`, more: (n) => [feetInches(n)] },
  { ko: ["미터", "m"], en: (n) => `${say(n)} meters`, more: (n) => [n < 3 ? feetInches(n * 100) : `≈ ${group(Math.round(n * 3.2808))} ft`] },
  { ko: ["그램", "g"], en: (n) => `${say(n)} grams`, more: (n) => [`≈ ${group(tidy(n / 28.35))} oz`] },
  { ko: ["근"], en: (n) => `${say(n)} geun`, more: (n) => [`meat: ${group(n * 600)} g ≈ ${group(tidy(n * 1.3228))} lb`] },
  { ko: ["리"], en: (n) => `${say(n)} li`, more: (n) => [`≈ ${group(tidy(n * 0.393))} km ≈ ${group(tidy(n * 0.244))} miles (old Korean li; in Bible verses usually “miles”)`] },
  { ko: ["달란트"], en: (n) => `${say(n)} ${plural(n, "talent")}` },
  { ko: ["데나리온"], en: (n) => `${say(n)} ${plural(n, "denarius", "denarii")}`, more: () => ["1 denarius = a day's wage"] },
  { ko: ["세겔"], en: (n) => `${say(n)} ${plural(n, "shekel")}` },
  { ko: ["규빗"], en: (n) => `${say(n)} ${plural(n, "cubit")}`, more: (n) => [`≈ ${group(tidy(n * 0.457))} m ≈ ${group(tidy(n * 1.5))} ft`] },
  { ko: ["스타디온"], en: (n) => `${say(n)} stadia`, more: (n) => [`≈ ${group(tidy(n * 0.185))} km ≈ ${group(tidy(n * 0.115))} miles`] },
];
const UNIT_FORMS = UNITS.flatMap((u) => u.ko.map((k) => [k, u])).sort((a, b) => b[0].length - a[0].length);
// Native numbers only go with counters.
const NATIVE_COUNTERS = new Set(["명", "사람", "분", "살", "시", "시간", "번", "개", "권", "장", "마리", "가지", "곳", "군데", "달", "주", "차례", "배", "교회", "층"]);

// Words around a number that make it approximate: [Korean, word before, word after].
const APPROX_BEFORE = [["대략", "about"], ["약", "about"], ["거의", "almost"]];
const APPROX_AFTER = [
  ["정도", "about"], ["쯤", "about"], ["가량", "about"], ["남짓", "a little over"], ["미만", "under"], ["이내", "within"],
  ["이상", null, "or more"], ["이하", null, "or fewer"], ["여", "over"],
];

const say = (n) => sayNumber(n);
function dollars(x) {
  if (x >= 1e6) return `$${sayNumber(x)}`.replace("$about ", "about $");
  const r = x >= 100 ? Math.round(x / 10) * 10 : x >= 10 ? Math.round(x) : Math.round(x * 100) / 100;
  return `$${group(r)}`;
}
function feetInches(cm) {
  const inches = Math.round(cm / 2.54);
  return inches >= 24 ? `≈ ${Math.floor(inches / 12)} ft ${inches % 12} in` : `≈ ${group(tidy(cm / 2.54))} in`;
}
export function ordinal(n) {
  const v = n % 100;
  const suffix = v >= 11 && v <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${suffix}`;
}

/** Read a number (digits, Sino-Korean or native) that must be the whole of `s`. */
function readAmount(s, { allowNative }) {
  const sino = parseSino(s);
  if (sino) return { ...sino, native: false };
  if (allowNative) {
    const native = parseNative(s);
    if (native) return { value: native.value, syllables: s.length, digits: false, native: true, compound: native.compound, word: s.replace(/\s+/g, "") };
    const near = nearNative(s);
    if (near) return { value: near.value, syllables: s.length, digits: false, native: true, compound: true, word: near.word, typo: true };
  }
  return null;
}

/** A number of something: "3억 5천만 원", "오천여 명", "100명 이상", "30평", "스무 살", "수천 명", "서른여섯". */
function readCounted(text, opts) {
  let s = text;
  let before = null;
  for (const [w, en] of APPROX_BEFORE) {
    if (s.startsWith(w) && s.length > w.length) {
      before = en;
      s = s.slice(w.length).trim();
      break;
    }
  }
  const takeAfter = (str, allowed) => {
    for (const [w, pre, post] of APPROX_AFTER) {
      if (allowed(w) && str.endsWith(w) && str.length > w.length) return { rest: str.slice(0, -w.length).trim(), after: { pre, post } };
    }
    return { rest: str, after: null };
  };
  const outer = takeAfter(s, (w) => w !== "여"); // 100명 정도, 3억 이상
  s = outer.rest;
  const counter = UNIT_FORMS.find(([form]) => s.endsWith(form) && s.length > form.length);
  // With the counter at the end first; then the whole thing as a number (스물세 is 23, not 스물 + 세).
  return (counter && readAs(counter[0], counter[1])) || readAs("", null);

  function readAs(unitForm, unit) {
    let core = unit ? s.slice(0, -unitForm.length) : s;
    const spaced = /\s$/.test(core);
    core = core.trim();
    let after = outer.after;
    if (!after) ({ rest: core, after } = takeAfter(core, () => true)); // 오천여 명, 3억가량
    const phrase = (said) => {
      const pre = [before, after?.pre].filter(Boolean).filter((w, i, a) => a.indexOf(w) === i);
      const t = /^about /.test(said) && pre.includes("about") ? said.replace(/^about /, "") : said;
      return [...pre, t, after?.post].filter(Boolean).join(" ");
    };

    // 수천 명 = "thousands of people"
    const many = /^수(십|백|천|만|십만|백만|천만|억|십억|백억|천억|조)$/.exec(core.replace(/\s+/g, ""));
    if (many) {
      const words = { 십: "dozens", 백: "hundreds", 천: "thousands", 만: "tens of thousands", 십만: "hundreds of thousands", 백만: "millions", 천만: "tens of millions", 억: "hundreds of millions", 십억: "billions", 백억: "tens of billions", 천억: "hundreds of billions", 조: "trillions" };
      return { title: phrase(unit ? `${words[many[1]]} of ${nounOf(unit, opts)}` : words[many[1]]), lines: [] };
    }

    // Native numbers go with counters (세 명, 스무 살); on their own only the clear ones (서른여섯, 다섯).
    const amount = readAmount(core, { allowNative: unit ? NATIVE_COUNTERS.has(unitForm) : true });
    if (!amount) return null;
    if (unit?.digitsOnly && !amount.digits) return null;
    if (amount.native && !unit && !amount.compound && !BARE_NATIVE.has(amount.word)) return null;
    // Hangul-only numbers need to look like numbers: 구원, 사원, 일명, 오일 are words, not 9 won / 4 won…
    if (!amount.digits && !amount.native) {
      const magnitude = /[십백천만억조]/.test(core);
      if (!unit && (amount.syllables < 2 || !magnitude)) return null;
      if (unit && amount.syllables === 1 && !spaced && !magnitude) return null;
      if (core === "이") return null; // 이 사람, 이 장, 이 곳 = "this person / chapter / place"
    }
    if (!unit && !amount.digits && NOT_NUMBERS.has(text.replace(/\s+/g, ""))) return null;

    const n = amount.value;
    const typo = amount.typo ? [`Read as ${amount.word} (you typed ${core.replace(/\s+/g, "")})`] : [];
    if (!unit) {
      if (amount.digits && !/[십백천만억조경]/.test(core)) return null; // plain digits: not a Korean number
      const said = sayNumber(n);
      return { title: phrase(said), lines: [...typo, ...(said !== group(tidy(n)) ? [group(tidy(n))] : [])] };
    }
    const digitsLine = n >= 1e4 && sayNumber(n) !== group(tidy(n)) ? group(tidy(n)) : null;
    return { title: phrase(unit.en(n, opts, { native: amount.native })), lines: [...typo, digitsLine, ...(unit.more ? unit.more(n, opts) : [])].filter(Boolean) };
  }
}

/** 첫째 · 둘째 · 세 번째 · 스물한 번째 · 3번째 → first · second · third · 21st · 3rd */
function readOrdinal(s) {
  const m = /^(.+?)\s*(번째|째)$/.exec(s);
  if (!m) return null;
  const word = m[1].replace(/\s+/g, "");
  const n = word === "첫" ? 1 : /^\d{1,3}$/.test(word) ? Number(word) : parseNative(word)?.value ?? nearNative(word)?.value;
  if (!Number.isInteger(n) || n < 1) return null;
  const lines = n <= 20 ? [ordinal(n)] : [];
  if (m[2] === "째") {
    const child = { 1: "the eldest (child)", 2: "the second child", 3: "the third child" }[n];
    if (child) lines.push(`also “${child}”`);
  }
  return { title: n <= 20 ? ORDINAL_WORDS[n] : ordinal(n), lines };
}

function nounOf(unit, opts) {
  const t = unit.en(2, opts, { native: false }).replace(/\s*\(.*\)$/, "");
  return t.startsWith("$") ? "dollars" : t.replace(/^2\s+/, "");
}

/** 11월 30일 · 2026년 11월 30일 · 유월 · 3월 */
function readDate(s) {
  const m = /^(?:(\S+?)년\s*)?(\S+?)월(?:\s*(\S+?)일)?$/.exec(s);
  if (!m) return null;
  const monthWord = m[2].replace(/\s+/g, "");
  const month = monthWord === "유" ? 6 : monthWord === "시" ? 10 : parseSino(monthWord)?.value;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  const year = m[1] ? parseSino(m[1])?.value : null;
  const day = m[3] ? parseSino(m[3])?.value : null;
  if (m[1] && !Number.isInteger(year)) return null;
  if (m[3] && (!Number.isInteger(day) || day < 1 || day > 31)) return null;
  const parts = [MONTHS[month - 1], day ? ` ${day}` : "", year ? `, ${year}` : ""].join("");
  return { title: parts, lines: [] };
}

/** 오후 3시 30분 · 세 시 반 · 열두 시 */
function readTime(s) {
  const m = /^(오전|오후|아침|낮|저녁|밤|새벽)?\s*(\S+?)(\s*)시(?:\s*(?:(\S+?)\s*분|(반)))?$/.exec(s);
  if (!m) return null;
  const hour = parseSino(m[2])?.value ?? parseNative(m[2])?.value;
  // 세시, 한시, 오시, 일시 are words; "세 시", "3시", "열두시", "오후 세시" are times.
  if (!/\d/.test(m[2]) && m[2].length === 1 && !m[3] && !m[1] && !m[4] && !m[5]) return null;
  if (!Number.isInteger(hour) || hour < 0 || hour > 24) return null;
  const min = m[5] ? 30 : m[4] ? parseSino(m[4])?.value : 0;
  if (!Number.isInteger(min) || min < 0 || min > 59) return null;
  const period = m[1];
  const pm = ["오후", "저녁", "밤"].includes(period) || (period === "낮" && hour >= 1 && hour <= 6);
  const am = ["오전", "아침", "새벽"].includes(period);
  const label = `${hour}:${String(min).padStart(2, "0")}${pm ? " PM" : am ? " AM" : ""}`;
  return { title: label, lines: [] };
}

/** English → Korean reading: "350 million" → 3억 5천만, "$2.5 million" → 250만 달러. */
function readEnglish(s, opts) {
  // A long plain number: 350,000,000 → 3억 5천만
  if (/^\d{1,3}(?:,\d{3})+$|^\d{5,15}$/.test(s)) {
    const n = Number(s.replace(/,/g, ""));
    return { title: koreanNumber(n), lines: [sayNumber(n)], toKorean: true };
  }
  const m =/^(\$)?\s*(\d[\d,]*(?:\.\d+)?)\s*(thousand|million|billion|trillion)\s*(won|dollars?|people)?$/i.exec(s);
  if (!m) return null;
  const scale = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 }[m[3].toLowerCase()];
  const n = Number.parseFloat(m[2].replace(/,/g, "")) * scale;
  const unit = m[1] || /^dollar/i.test(m[4] ?? "") ? " 달러" : /^won$/i.test(m[4] ?? "") ? " 원" : /^people$/i.test(m[4] ?? "") ? " 명" : "";
  const lines = [group(tidy(n))];
  if (unit === " 달러") lines.push(`≈ ₩${koreanNumber(n * opts.wonPerDollar)}`);
  return { title: `${koreanNumber(n)}${unit}`, lines, toKorean: true };
}

/**
 * The whole text as a number, or null.
 * @returns {{ title: string, lines: string[], toKorean?: boolean } | null}
 */
export function readNumber(text, { wonPerDollar = 1400 } = {}) {
  const s = String(text ?? "").normalize("NFKC").trim().replace(/\s+/g, " ");
  if (!s || s.length > 40 || /\n/.test(s)) return null;
  const opts = { wonPerDollar: Number(wonPerDollar) > 0 ? Number(wonPerDollar) : 1400 };
  if (!/[가-힣]/.test(s)) return readEnglish(s, opts);
  return readDate(s) ?? readTime(s) ?? readOrdinal(s) ?? readCounted(s, opts);
}
