import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRecapShare, buildYearRecap, isYearRecapAvailable, type YearRecap } from "./year-recap";

const source: YearRecap = {
  asOf: "2026-12-17",
  recentFrom: "2026-09-19",
  collectionFrom: 202608,
  months: [[202608, 8, 3000, 35], [202611, 10, 6000, 52], [202612, 6, 2000, 26]],
  modes: [[202608, "kor", "short", 35], [202611, "kor", "short", 12], [202611, "eng", "news", 40], [202612, "eng", "news", 26]],
  days: [["2026-12-07", 5, 3, 100], ["2026-12-08", 20, 15, 500], ["2026-12-12", 33, 24, 900], ["2026-12-13", 12, 10, 320]],
  hours: [[10, 20], [22, 45], [23, 5]],
  keys: [["Space", 20], ["KeyD", 12], ["KeyF", 9]],
  peers: [41, 30, 20],
};

test("the recap closes at midnight after Sunday January 10 in Korea", () => {
  assert.equal(isYearRecapAvailable(Date.parse("2026-11-30T14:59:59.999Z")), false);
  assert.equal(isYearRecapAvailable(Date.parse("2026-11-30T15:00:00Z")), true);
  assert.equal(isYearRecapAvailable(Date.parse("2027-01-10T14:59:59.999Z")), true);
  assert.equal(isYearRecapAvailable(Date.parse("2027-01-10T15:00:00Z")), false);
});

test("the recap surfaces 10+ habits and relative comparisons for substantial history", () => {
  const { chapters, chars, activeDays } = buildYearRecap(source, "ko", (ko) => ko);
  const stories = new Map(chapters.flatMap(({ stories }) => stories).map((story) => [story.id, story]));
  assert.ok(stories.size >= 10);
  assert.equal(chars, 11000);
  assert.equal(activeDays, 24);
  assert.equal(stories.get("peak-month")?.value, "11월");
  assert.equal(stories.get("taste-shift")?.value, "한국어 단문 → 영어 뉴스");
  assert.equal(stories.get("comeback")?.value, "3일 쉬고");
  assert.equal(stories.get("streak")?.value, "2일 연속");
  assert.equal(stories.get("attendance-position")?.value, "75%");
  assert.equal(stories.get("volume-position")?.value, "50%");
});

test("sparse history never fabricates a trend or comparison", () => {
  const recap = buildYearRecap({
    ...source, months: [[202612, 1, 100, 1]], modes: [[202612, "kor", "short", 1]],
    days: [], hours: [[22, 1]], keys: [], peers: null,
  }, "en", (_, en) => en);
  assert.deepEqual(recap.chapters.flatMap(({ stories }) => stories.map(({ id }) => id)), ["peak-month", "favorite"]);
});

test("the repeated favorite caption reads naturally for each Korean mode name", () => {
  for (const [mode, label] of [["short", "단문"], ["long", "장문"], ["word", "단어"], ["news", "뉴스"]]) {
    const data: YearRecap = {
      ...source,
      modes: [[202608, "kor", mode, 35], [202611, "kor", mode, 52]],
    };
    const { chapters } = buildYearRecap(data, "ko", (ko) => ko);
    const loyalty = chapters.find(({ id }) => id === "tastes")?.stories.find(({ id }) => id === "loyalty");
    assert.equal(loyalty?.caption, `20회 이상 완주한 달 중 2개월은 한국어 ${label} 모드가 1위였어요.`);
  }
});

test("same-mode trends require comparable months and typing concentration uses active days only", () => {
  const data: YearRecap = {
    ...source,
    modes: [[202608, "kor", "short", 35, 14_000, 3325],
      [202611, "kor", "short", 32, 14_720, 3136],
      [202612, "kor", "short", 3, 3000, 300],
      [202612, "eng", "news", 100, 78_000, 9800]],
    days: Array.from({ length: 11 }, (_, i) => [
      `2026-12-${String(i + 1).padStart(2, "0")}`, 3, 3, i === 10 ? 0 : i === 9 ? 1000 : 100,
    ]),
    keys: [["KeyA", 60], ["KeyJ", 40], ["Space", 100]],
    peers: [41, 30, 20, 10],
  };
  const recap = buildYearRecap(data, "ko", (ko) => ko);
  const stories = new Map(recap.chapters.flatMap(({ stories }) => stories).map((story) => [story.id, story]));
  assert.equal(recap.comparison?.mode, "한국어 단문");
  assert.equal(stories.get("pace-change")?.value, "400 → 460 CPM");
  assert.equal(stories.get("accuracy-change")?.value, "95% → 98%");
  assert.equal(stories.get("typical-day")?.value, "10배");
  assert.equal(stories.get("three-days")?.value, "63.2%");
  assert.equal(stories.get("key-sides")?.value, "60% : 40%");
  assert.equal(stories.get("daily-position")?.value, "25%");
});

test("the share card carries totals plus selected highlights with their real reporting period", () => {
  const t = (ko: string) => ko;
  const share = buildRecapShare(source, buildYearRecap(source, "ko", t), "ko", t);
  assert.equal(share.total.value, "11,000");
  assert.equal(share.facts[0].value, "113회");
  assert.equal(share.facts[1].value, "24일");
  assert.equal(share.facts.length, 6);
  assert.equal(share.facts.find(({ id }) => id === "streak")?.note, "2026.09.19 – 2026.12.17");
  assert.equal(share.notable?.value, "한국어 단문 → 영어 뉴스");
});
