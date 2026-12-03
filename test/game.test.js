import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { WebSocket } from "ws";
import { createChronokeyServer } from "../server.js";
import { ANSWER, CHAPTERS, ROOM_CODE, drawQuestions, isCorrect, yearLabel } from "../docs/game.js";

const events = JSON.parse(await readFile(new URL("../docs/events.json", import.meta.url)));
const byId = new Map(events.map((event) => [event.id, event]));

test("question bank has unique IDs, supported year values and source links", () => {
  assert.equal(events.length, 516);
  assert.equal(byId.size, events.length);
  assert(events.some(({ year }) => year < 0));
  for (const { year, source, title, region, period, chapter, page, mnemonic } of events) {
    assert(Number.isInteger(year) && ANSWER.test(String(Math.abs(year))));
    assert(title && region && period && mnemonic);
    assert(Number.isInteger(page) && page >= 13 && page <= 24);
    assert(Number.isInteger(chapter) && chapter >= 1 && chapter < CHAPTERS.length);
    assert.match(source, /^https:\/\/www\.y-history\.net\/appendix\/[\w-]+\.html(?:#\d+c-(?:bc|ad))?$/);
  }
  const deck = drawQuestions(events);
  assert.equal(new Set(deck).size, 10);
  const chapter = drawQuestions(events, 10, 1);
  assert.equal(chapter.length, events.filter((event) => event.chapter === 1).length);
  assert(chapter.every((event) => event.chapter === 1));
  const lateChapter = drawQuestions(events, 10, 19);
  assert.equal(lateChapter.length, 10);
  assert(lateChapter.every((event) => event.chapter === 19 && event.page >= 23));
  assert.equal(drawQuestions(events, 10, CHAPTERS.length).length, 0);
  assert.equal(yearLabel(-221), "紀元前221年");
  assert.equal(isCorrect(-221, "221", "bce"), true);
  assert.equal(isCorrect(-221, "221", "ce"), false);
  assert.equal(isCorrect(-221, "-221", "bce"), false);
  assert.equal(isCorrect(622, "622", "ce"), true);
  assert.equal(isCorrect(622, "622", "bce"), false);
  assert.equal(isCorrect(622, "0622", "ce"), false);
});

async function setup(t, options) {
  const http = createChronokeyServer({ countdownMs: 12, revealMs: 12, ...options });
  await new Promise((resolve, reject) => {
    http.once("error", reject);
    http.listen(0, "127.0.0.1", resolve);
  });
  const address = `http://127.0.0.1:${http.address().port}`;
  const openClients = [];
  t.after(async () => {
    for (const client of openClients) client.terminate();
    await new Promise((resolve) => http.close(resolve));
  });

  async function connect() {
    const client = new WebSocket(address.replace("http", "ws") + "/play", { origin: address });
    openClients.push(client);
    const messages = [];
    client.on("message", (buffer) => messages.push(JSON.parse(buffer.toString())));
    await once(client, "open");
    return {
      send: (message) => client.send(JSON.stringify(message)),
      next: (type) => new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          clearInterval(poll);
          reject(new Error(`Missing ${type}: ${messages.map((message) => message.type).join(", ")}`));
        }, 7000);
        const poll = setInterval(() => {
          const index = messages.findIndex((message) => message.type === type);
          if (index < 0) return;
          clearInterval(poll);
          clearTimeout(timeout);
          resolve(messages.splice(index, 1)[0]);
        }, 4);
      }),
      close: async () => { client.close(); await once(client, "close"); }
    };
  }
  return { address, connect };
}

async function enter(connect, name, code) {
  const client = await connect();
  client.send(code ? { type: "join", name, code } : { type: "create", name });
  const entered = await client.next("entered");
  await client.next("roster");
  return { ...client, ...entered };
}

function answerFor(question) {
  const { year } = byId.get(question.event.id);
  return { type: "answer", digits: String(Math.abs(year)), era: year < 0 ? "bce" : "ce", round: question.round };
}

test("host serves the same public files and LAN metadata over HTTP", async (t) => {
  const { address } = await setup(t);
  const responses = await Promise.all(["/", "/styles.css", "/app.js", "/game.js", "/study.js", "/chronology.js", "/camp.js", "/events.json", "/favicon.png", "/lan-info", "/server.js"].map((path) => fetch(address + path)));
  assert.deepEqual(responses.map((response) => response.status), [200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 404]);
  assert.match(await responses[0].text(), /\.\/styles\.css/);
  assert.equal((await responses[7].json()).length, events.length);
  assert.equal((await responses[9].json()).playerLimit, 6);
});

test("room filters chapters, reveals the whole round for 1.5 seconds, times out and rematches", async (t) => {
  const { address, connect } = await setup(t, { roundCount: 2, revealMs: undefined });
  const host = await enter(connect, "ホスト");
  assert.match(host.code, ROOM_CODE);
  assert.equal(host.inviteUrl, `${address}/#room=${host.code}`);
  assert.match(host.inviteQr, /^data:image\/gif;base64,R0lGOD/);
  const guest = await enter(connect, "ゲスト", host.code);
  assert.equal(guest.inviteUrl, host.inviteUrl);
  assert.equal(guest.inviteQr, host.inviteQr);
  await host.next("roster");
  const outside = await enter(connect, "別ルーム");
  guest.send({ type: "start", seconds: 10 });
  host.send({ type: "start", seconds: 10, chapter: CHAPTERS.length });
  host.send({ type: "start", seconds: 5, chapter: 1 });
  const starts = await Promise.all([host.next("countdown"), guest.next("countdown")]);
  assert.equal(starts[0].seconds, 5);
  assert.equal(starts[0].chapter, 1);
  assert.equal(starts[0].total, 2);
  assert.deepEqual(...starts);
  const [one, peerOne] = await Promise.all([host.next("question"), guest.next("question")]);
  assert.deepEqual(one, peerOne);
  assert.equal(one.durationMs, 5000);
  assert.equal(byId.get(one.event.id).chapter, 1);
  assert(!("year" in one.event) && !("era" in one.event) && !("source" in one.event) && !("mnemonic" in one.event));
  const correctAnswer = answerFor(one);
  const wrongEra = correctAnswer.era === "ce" ? "bce" : "ce";
  host.send({ ...correctAnswer, round: 2 });
  host.send({ ...correctAnswer, era: "invalid" });
  host.send(correctAnswer);
  host.send({ ...correctAnswer, era: wrongEra });
  outside.send(correctAnswer);
  guest.send({ ...correctAnswer, era: wrongEra });
  const [first, peerFirst] = await Promise.all([host.next("reveal"), guest.next("reveal")]);
  const revealAt = performance.now();
  assert.deepEqual(first, peerFirst);
  assert.deepEqual(first.responses.map(({ correct }) => correct), [true, false]);
  assert.deepEqual(first.responses.map(({ era }) => era), [correctAnswer.era, wrongEra]);
  assert.equal(first.event.mnemonic, byId.get(one.event.id).mnemonic);

  const [two, peerTwo] = await Promise.all([host.next("question"), guest.next("question")]);
  const elapsed = performance.now() - revealAt;
  assert(elapsed >= 1350 && elapsed < 4000);
  assert.deepEqual(two, peerTwo);
  assert.equal(byId.get(two.event.id).chapter, 1);
  assert.notEqual(two.event.id, one.event.id);
  host.send(answerFor(two));
  const [last, peerLast] = await Promise.all([host.next("reveal"), guest.next("reveal")]);
  assert.deepEqual(last, peerLast);
  assert.equal(last.responses[1].digits, null);
  const [result, peerResult] = await Promise.all([host.next("results"), guest.next("results")]);
  assert.deepEqual(result, peerResult);
  assert.equal(result.history.length, 2);
  assert.deepEqual(result.players.map(({ score }) => score), [2, 0]);

  host.send({ type: "start", seconds: 10, chapter: 19 });
  const [rematch, peerRematch] = await Promise.all([host.next("countdown"), guest.next("countdown")]);
  assert.deepEqual(rematch, peerRematch);
  assert.equal(rematch.seconds, 10);
  assert.equal(rematch.chapter, 19);
  assert.deepEqual(rematch.players.map(({ score }) => score), [0, 0]);
  const rematchQuestion = await guest.next("question");
  assert.equal(rematchQuestion.durationMs, 10000);
  assert.equal(byId.get(rematchQuestion.event.id).chapter, 19);
});

test("disconnect hands over the room and discards a departed player's submitted answer", async (t) => {
  const { connect } = await setup(t, { roundCount: 1 });
  const host = await enter(connect, "ホスト");
  const guest = await enter(connect, "ゲスト", host.code);
  await host.next("roster");
  const other = await enter(connect, "参加者", host.code);
  await Promise.all([host.next("roster"), guest.next("roster")]);
  host.send({ type: "start", seconds: 5 });
  const [question] = await Promise.all([host.next("question"), guest.next("question"), other.next("question")]);
  const answer = answerFor(question);
  host.send(answer);
  await host.next("accepted");
  await host.close();
  const roster = await guest.next("roster");
  assert.equal(roster.hostId, guest.id);
  assert.equal(roster.players.length, 2);
  guest.send(answer);
  await guest.next("accepted");
  other.send(answer);
  const result = await guest.next("results");
  assert.deepEqual(result.players.map(({ score }) => score), [1, 1]);
});
