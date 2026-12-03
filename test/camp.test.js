import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { campBatch, campChoices, campMark, campScope, readCamp } from "../docs/camp.js";

const bank = JSON.parse(await readFile(new URL("../docs/events.json", import.meta.url), "utf8"));
const scope = campScope(bank);

test("camp covers all 62 scope cards in bounded nonrepeating sets", () => {
  assert.equal(scope.length, 62);
  assert.ok(scope.every((item) => item.year <= 700));
  assert.ok(scope.some((item) => item.year < 0));
  const records = {};
  const learned = new Set();
  while (learned.size < scope.length) {
    const next = campBatch(scope, records, false, 100);
    assert.ok(next.length <= 5);
    let newCards = 0;
    for (const item of next) {
      if (!learned.has(item.id)) newCards++;
      learned.add(item.id);
      records[item.id] = campMark(records[item.id], "correct", 100);
    }
    assert.ok(newCards > 0);
  }
  assert.equal(campBatch(scope, records, false, 100).length, 0);
  assert.equal(campBatch(scope, records, true, 101).length, 5);
});

test("recognition alone isn't a clean input and previously covered weak cards are available", () => {
  const a = scope[0], b = scope[1];
  const records = { [a.id]: campMark(null, "seen", 100), [b.id]: campMark(null, "correct", 100) };
  assert.equal(records[a.id].solved, undefined);
  assert.deepEqual(campBatch(scope, records, true, 100).map((event) => event.id), [a.id]);
  records[b.id] = campMark(records[b.id], "pass", 100);
  assert.equal(records[b.id].missed, true);
  assert.equal(campBatch(scope, records, true, 100)[0].id, b.id);
});

test("each question has four distinct authentic years including the correct answer", () => {
  for (const item of scope) {
    const choices = campChoices(item, scope);
    assert.equal(choices.length, 4);
    assert.equal(new Set(choices.map(({ year }) => year)).size, 4);
    assert.ok(choices.includes(item));
    assert.ok(choices.every((choice) => scope.includes(choice)));
  }
});

test("invalid local histories don't prevent entry", () => {
  assert.deepEqual(readCamp({ getItem: () => "{" }), { records: {}, mock: {} });
  const raw = JSON.stringify({records: {invalid: null}, mock: {5: {total: 20, correct: 25}}});
  assert.deepEqual(readCamp({ getItem: () => raw }), { records: {}, mock: {} });
});
