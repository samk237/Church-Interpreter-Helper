import { describe, expect, it } from "vitest";
import { filterSessions, groupByMonth, lastUsed, lookupCount, passageLabels, sortSessions, speakersOf } from "../lib/sessions.js";

const day = (iso) => new Date(`${iso}T12:00:00`).getTime();
const sessions = [
  { id: "a", title: "Faith", scripture: "요 15:1-11", speaker: "Pastor Kim", createdAt: day("2026-11-01"), transcript: [{ role: "user", text: "은혜", timestamp: day("2026-12-02") }] },
  { id: "b", title: "Hope", scripture: "Rom 8:28", speaker: "pastor  kim", createdAt: day("2026-11-15"), transcript: [] },
  { id: "c", title: "Love", scripture: "", speaker: "Pastor Lee", createdAt: day("2026-12-01"), updatedAt: day("2026-12-01"), transcript: [] },
  { id: "d", title: "Advent", scripture: "사 9:6", speaker: "", createdAt: day("2025-12-07"), transcript: [] },
];

describe("Sessions history", () => {
  it("sorts by date made, last used, or title", () => {
    expect(sortSessions(sessions, "newest").map((s) => s.id)).toEqual(["c", "b", "a", "d"]);
    expect(sortSessions(sessions, "oldest").map((s) => s.id)).toEqual(["d", "a", "b", "c"]);
    expect(sortSessions(sessions, "used").map((s) => s.id)).toEqual(["a", "c", "b", "d"]); // "a" was used most recently
    expect(sortSessions(sessions, "title").map((s) => s.id)).toEqual(["d", "a", "b", "c"]);
  });

  it("knows when a session was last used and how much was looked up", () => {
    expect(lastUsed(sessions[0])).toBe(day("2026-12-02"));
    expect(lastUsed(sessions[3])).toBe(day("2025-12-07"));
    expect(lookupCount(sessions[0])).toBe(1);
  });

  it("lists speakers most recent first, ignoring case and spacing", () => {
    expect(speakersOf(sessions)).toEqual([
      { key: "pastor lee", name: "Pastor Lee", count: 1, last: day("2026-12-01") },
      { key: "pastor kim", name: "pastor kim", count: 2, last: day("2026-11-15") },
    ]);
  });

  it("filters by speaker and by search words (title, passage either language, speaker, date)", () => {
    const ids = (o) => filterSessions(sessions, o).map((s) => s.id);
    expect(ids({ speaker: "pastor kim" })).toEqual(["a", "b"]);
    expect(ids({ query: "john" })).toEqual(["a"]); // typed as 요 15:1-11
    expect(ids({ query: "로마서" })).toEqual(["b"]); // typed as Rom 8:28
    expect(ids({ query: "lee" })).toEqual(["c"]);
    expect(ids({ query: "december 2025" })).toEqual(["d"]);
    expect(ids({ query: "faith kim" })).toEqual(["a"]);
    expect(ids({ query: "hope", speaker: "pastor lee" })).toEqual([]);
  });

  it("groups by month in the chosen order", () => {
    const groups = groupByMonth(sortSessions(sessions, "newest"), "newest");
    expect(groups.map((g) => [g.label, g.items.map((s) => s.id)])).toEqual([
      ["December 2026", ["c"]],
      ["November 2026", ["b", "a"]],
      ["December 2025", ["d"]],
    ]);
    expect(groupByMonth(sortSessions(sessions, "title"), "title")).toHaveLength(1);
  });

  it("labels a passage in both languages", () => {
    expect(passageLabels("요 15:1-11; 롬 8:28")).toEqual({ en: "John 15:1-11; Romans 8:28", ko: "요한복음 15:1-11; 로마서 8:28" });
    expect(passageLabels("Sunday notes")).toBeNull();
  });
});
