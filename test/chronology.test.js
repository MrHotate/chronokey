import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { drawTimeline, timelineYear } from "../docs/chronology.js";

test("timeline samples up to five distinguishable years for every chapter", async () => {
  const events = JSON.parse(await readFile(new URL("../docs/events.json", import.meta.url), "utf8"));
  for (const chapter of new Set(events.map((e) => e.chapter))) {
    const candidates = events.filter((e) => e.chapter === chapter);
    const count = Math.min(5, new Set(candidates.map((e) => e.year)).size);
    for (let i = 0; i < 20; i++) {
      const question = drawTimeline(candidates);
      assert.equal(question.length, count);
      assert.equal(new Set(question.map((e) => e.year)).size, count);
      assert.ok(question.every((e) => e.chapter === chapter));
      if (count > 1) assert.ok(question.some((e, index) => index > 0 && question[index - 1].year > e.year));
    }
  }
});

test("prioritizes a missed card and keeps related events when possible", () => {
  const history = Array.from({ length: 20 }, (_, i) => ({ chapter: 1 + i % 2, id: String(i), year: i - 30 }));
  const question = drawTimeline(history, 5, { priorityIds: ["3"], random: () => 0.999 });
  assert.ok(question.some(({ id }) => id === "3"));
  assert.ok(question.every(({ chapter }) => chapter === 2));
  assert.equal(timelineYear(-221), "紀元前221年");
});
