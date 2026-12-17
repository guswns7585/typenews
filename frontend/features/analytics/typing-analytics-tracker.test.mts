import assert from "node:assert/strict";
import { test } from "node:test";
import type { Alignment } from "../typing-engine/alignment";
import { typingAnalyticsTracker as tracker } from "./typing-analytics-tracker";

const context = {
  sentence: { id: "1", sentenceId: 1, text: "한" },
  mode: "short",
  language: "kor",
  newsSectors: [],
} as const;
const typingContext = { ...context, newsSectors: [] };
const metrics = { cpm: 90, accuracy: 50, typedCount: 1, elapsedSeconds: 3 };
const mistake: Alignment = {
  cells: [{ char: "한", display: "하", state: "incorrect" }],
  correctCount: 0,
  inputToTargetMap: [0],
  cursorAfterIndex: 0,
  isComplete: false,
};

test("a tab open across idle dates sends only records accepted in the Seoul date windows", ({ mock }) => {
  tracker.resetSession();
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-12T15:00:00Z") });
  for (const localDay of [13, 15, 16, 17]) {
    mock.timers.setTime(Date.UTC(2026, 11, localDay - 1, 15));
    tracker.noteKey("KeyA", false);
    tracker.noteInput("하", mistake, typingContext);
    tracker.noteComplete(metrics, false, typingContext);
  }

  const snapshot = tracker.snapshot(0);
  assert.deepEqual(snapshot.buckets.map(({ day }) => day), ["2026-12-16", "2026-12-17"]);
  assert.deepEqual(snapshot.weaknesses.map(({ day }) => day), ["2026-12-16", "2026-12-17"]);
  assert.deepEqual(snapshot.keyUsage.map(({ day }) => day), ["2026-12-15", "2026-12-16", "2026-12-17"]);
  assert.equal(snapshot.completions, 4);
});

test("an acknowledged snapshot omits unchanged rows while changed rows keep cumulative values", ({ mock }) => {
  tracker.resetSession();
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-16T15:00:00Z") });
  tracker.noteKey("KeyA", false);
  tracker.noteInput("하", mistake, typingContext);
  tracker.noteComplete(metrics, false, typingContext);
  const first = tracker.snapshot(0);

  tracker.noteKey("KeyB", false);
  let next = tracker.snapshot(first.revision);
  assert.deepEqual(next.buckets, []);
  assert.deepEqual(next.weaknesses, []);
  assert.deepEqual(next.keyUsage[0].counts, { KeyA: 1, KeyB: 1 });

  tracker.noteInput("하", mistake, typingContext);
  tracker.noteComplete(metrics, false, typingContext);
  next = tracker.snapshot(next.revision);
  assert.equal(next.sessionKey, first.sessionKey);
  assert.equal(next.buckets[0].completions, 2);
  assert.equal(next.weaknesses[0].mistakeCount, 2);
  assert.deepEqual(next.keyUsage, []);
  assert.equal(first.buckets[0].completions, 1);
  assert.equal(first.weaknesses[0].mistakeCount, 1);
});
