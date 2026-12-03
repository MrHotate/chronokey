import test from "node:test";
import assert from "node:assert/strict";
import { queueRetry, readStudy, reviewRecord, saveStudy, selectStudy, studyCounts, studyDay } from "../docs/study.js";

test("successful recalls extend the next review; repeats today do not", () => {
  const first = reviewRecord(undefined, true, 100);
  assert.deepEqual(first, { level: 1, due: 101, lastDay: 100, misses: 0 });
  assert.equal(reviewRecord(first, true, 100), first);
  const second = reviewRecord(first, true, 101);
  assert.equal(second.due, 104);
  const third = reviewRecord(second, true, 104);
  assert.equal(third.due, 111);
  const failed = reviewRecord(third, false, 111);
  assert.deepEqual(failed, { level: 0, due: 112, lastDay: 111, misses: 1 });
  assert.deepEqual(reviewRecord(failed, true, 111), { ...failed, level: 1 });
});

test("overdue/weak questions precede new ones and cards not due stay out", () => {
  const events = ["fresh", "scheduled", "due", "old", "fresh2", "weak"].map((id) => ({ id }));
  const state = { due: { due: 10, level: 3, misses: 0 }, old: { due: 8, level: 2, misses: 0 },
    scheduled: { due: 11, level: 0, misses: 1 }, weak: { due: 10, level: 0, misses: 1 } };
  assert.deepEqual(selectStudy(events, state, { day: 10, limit: 5, newLimit: 1, random: () => .99 }).map((e) => e.id), ["old", "weak", "due", "fresh"]);
  assert.deepEqual(studyCounts(events, state, 10), { due: 3, fresh: 2 });
});

test("same-session retries are spaced, capped and never recursively queued", () => {
  const deck = Array.from({ length: 6 }, (_, id) => ({ id }));
  for (const index of [0, 1, 2]) assert.ok(queueRetry(deck, index, 6));
  assert.equal(queueRetry(deck, 3, 6), false);
  assert.equal(queueRetry(deck, 6, 6), false);
  assert.equal(queueRetry([{ id: 1 }, { id: 2 }], 0, 2), false);
  assert.deepEqual(deck.slice(6).map((e) => e.id), [0, 1, 2]);
});

test("local persistence handles malformed storage and private browsing", () => {
  const storage = new Map();
  const mock = { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  const state = { sample: reviewRecord(undefined, false, 99) };
  assert.equal(saveStudy(mock, state), true);
  assert.deepEqual(readStudy(mock), state);
  assert.deepEqual(readStudy({ getItem: () => "{" }), {});
  assert.deepEqual(readStudy({ getItem: () => '{"bad":{"level":-1}}' }), {});
  assert.equal(saveStudy(undefined, state), false);
  assert.equal(studyDay(new Date(2026, 11, 4)) - studyDay(new Date(2026, 11, 3, 23, 59)), 1);
});
