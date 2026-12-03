import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { randomInt, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import qrcode from "qrcode-generator";
import { WebSocket, WebSocketServer } from "ws";
import { ANSWER, CHAPTERS, ROOM_CODE, ROUND_COUNT, TIME_LIMITS, drawQuestions, isCorrect } from "./docs/game.js";

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/game.js", ["game.js", "text/javascript; charset=utf-8"]],
  ["/study.js", ["study.js", "text/javascript; charset=utf-8"]],
  ["/camp.js", ["camp.js", "text/javascript; charset=utf-8"]],
  ["/chronology.js", ["chronology.js", "text/javascript; charset=utf-8"]],
  ["/events.json", ["events.json", "application/json; charset=utf-8"]],
  ["/favicon.png", ["favicon.png", "image/png"]]
]);
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const playerLimit = 6;
const events = JSON.parse(await readFile(new URL("./docs/events.json", import.meta.url), "utf8"));

function addresses(port) {
  const interfaces = Object.entries(networkInterfaces());
  const preferred = ([name]) => /^(en0|wi-fi|wlan\d*|wlp\w*)$/i.test(name);
  const ordered = [...interfaces.filter(preferred), ...interfaces.filter((entry) => !preferred(entry))];
  return [...new Set(ordered.flatMap(([, entries]) => entries ?? [])
    .filter(({ family, internal }) => family === "IPv4" && !internal)
    .map(({ address }) => `http://${address}:${port}`))];
}

function roomInvite(origin, boundAddress, code) {
  const { hostname } = new URL(origin);
  const loopback = ["localhost", "127.0.0.1", "0.0.0.0", "[::1]"].includes(hostname);
  const lanAddress = loopback && boundAddress.address === "0.0.0.0" && addresses(boundAddress.port)[0];
  const inviteUrl = new URL(`/#room=${code}`, lanAddress || origin).href;
  const qr = qrcode(0, "M");
  qr.addData(inviteUrl);
  qr.make();
  return { inviteUrl, inviteQr: qr.createDataURL(7, 28) };
}

function write(response, status, type, body) {
  response.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(body);
}

export function createChronokeyServer({ countdownMs = 3000, revealMs = 1500, roundCount = ROUND_COUNT } = {}) {
  const rooms = new Map();
  const http = createServer(async (request, response) => {
    const path = request.url?.split("?")[0];
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.setHeader("allow", "GET, HEAD");
      return write(response, 405, "text/plain", "Method not allowed");
    }
    if (path === "/lan-info") {
      return write(response, 200, "application/json", JSON.stringify({
        addresses: addresses(http.address().port),
        playerLimit
      }));
    }
    const asset = assets.get(path === "/index.html" ? "/" : path);
    if (!asset) return write(response, 404, "text/plain", "Not found");
    try {
      const [filename, type] = asset;
      const data = await readFile(new URL(`./docs/${filename}`, import.meta.url));
      write(response, 200, type, data);
    } catch {
      write(response, 500, "text/plain", "File could not be read");
    }
  });

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  http.on("upgrade", (request, socket, head) => {
    const origin = request.headers.origin;
    if (request.url !== "/play" || !request.headers.host ||
        origin !== `http://${request.headers.host}` || origin.length > 300 || !URL.canParse(origin) ||
        origin !== new URL(origin).origin || sockets.clients.size >= 128) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => sockets.emit("connection", client, origin));
  });

  function send(client, type, payload = {}) {
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify({ type, ...payload }));
  }

  function broadcast(room, type, payload) {
    for (const player of room.players.values()) send(player.client, type, payload);
  }

  function publicPlayers(room) {
    return [...room.players.values()].map(({ id, name, score }) => ({ id, name, score }));
  }

  function roster(room) {
    broadcast(room, "roster", { players: publicPlayers(room), hostId: room.hostId });
  }

  function schedule(room, delay, callback) {
    clearTimeout(room.timer);
    room.timer = setTimeout(callback, delay);
  }

  function reveal(room) {
    room.phase = "reveal";
    const { round } = room;
    const event = room.deck[round - 1];
    const responses = [...room.players.values()].map((player) => {
      const { digits, era } = room.answers.get(player.id) ?? { digits: null, era: null };
      const correct = isCorrect(event.year, digits, era);
      if (correct) player.score++;
      return { id: player.id, digits, era, correct };
    });
    room.history.push({ event, responses });
    broadcast(room, "reveal", { round, event, responses, players: publicPlayers(room) });
    schedule(room, revealMs, () => {
      if (room.round < room.deck.length) return openQuestion(room);
      room.phase = "results";
      broadcast(room, "results", { history: room.history, players: publicPlayers(room) });
    });
  }

  function openQuestion(room) {
    const { id, title, region, period } = room.deck[room.round++];
    room.phase = "question";
    room.answers = new Map();
    const durationMs = room.seconds * 1000;
    room.deadline = performance.now() + durationMs;
    broadcast(room, "question", {
      round: room.round,
      total: room.deck.length,
      durationMs,
      event: { id, title, region, period }
    });
    schedule(room, Math.max(0, Math.ceil(room.deadline - performance.now())), () => reveal(room));
  }

  function start(room, seconds, chapter) {
    const deck = drawQuestions(events, roundCount, chapter);
    if (!deck.length) return;
    for (const player of room.players.values()) player.score = 0;
    room.seconds = seconds;
    room.round = 0;
    room.history = [];
    room.phase = "countdown";
    room.deck = deck;
    broadcast(room, "countdown", {
      durationMs: countdownMs,
      seconds,
      chapter,
      total: room.deck.length,
      players: publicPlayers(room)
    });
    schedule(room, countdownMs, () => openQuestion(room));
  }

  function leave(client) {
    const room = client.room;
    if (!room) return;
    client.room = null;
    room.players.delete(client.id);
    if (!room.players.size) {
      clearTimeout(room.timer);
      rooms.delete(room.code);
      return;
    }
    if (room.hostId === client.id) room.hostId = room.players.keys().next().value;
    roster(room);
    if (room.phase === "question") {
      room.answers.delete(client.id);
      if (room.answers.size === room.players.size) reveal(room);
    }
  }

  function enter(client, message) {
    if (client.room) return send(client, "error", { message: "すでにルームに参加しています。" });
    const name = typeof message.name === "string" ? message.name.trim() : "";
    if (!name || [...name].length > 16 || /\p{C}/u.test(name)) {
      return send(client, "error", { message: "ニックネームを1〜16文字で入力してください。" });
    }
    let room;
    if (message.type === "create") {
      if (rooms.size >= 40) return send(client, "error", { message: "ルームが上限に達しました。" });
      let code;
      do {
        code = Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join("");
      } while (rooms.has(code));
      room = { code, players: new Map(), hostId: client.id, phase: "lobby" };
      rooms.set(code, room);
    } else {
      if (typeof message.code !== "string" || !ROOM_CODE.test(message.code)) {
        return send(client, "error", { message: "5文字のルームコードを確認してください。" });
      }
      room = rooms.get(message.code);
      if (!room) return send(client, "error", { message: "ルームが見つかりません。" });
      if (room.phase !== "lobby") return send(client, "error", { message: "対戦が始まっています。新しいルームで参加してください。" });
      if (room.players.size >= playerLimit) return send(client, "error", { message: "ルームは満員です。" });
    }
    client.room = room;
    room.players.set(client.id, { id: client.id, client, name, score: 0 });
    send(client, "entered", {
      code: room.code,
      id: client.id,
      ...roomInvite(client.origin, http.address(), room.code)
    });
    roster(room);
  }

  sockets.on("connection", (client, origin) => {
    client.id = randomUUID();
    client.origin = origin;
    client.alive = true;
    client.on("error", () => {});
    client.on("pong", () => { client.alive = true; });
    client.on("close", () => leave(client));
    client.on("message", (buffer, binary) => {
      if (binary) return;
      let message;
      try { message = JSON.parse(buffer.toString()); } catch { return; }
      if (!message || typeof message !== "object") return;
      if (message.type === "create" || message.type === "join") return enter(client, message);
      const room = client.room;
      if (!room) return;
      if (message.type === "leave") return leave(client);
      if (message.type === "start") {
        const chapter = message.chapter ?? 0;
        if (room.hostId === client.id && ["lobby", "results"].includes(room.phase) &&
            room.players.size >= 2 && TIME_LIMITS.includes(message.seconds) &&
            Number.isInteger(chapter) && chapter >= 0 && chapter < CHAPTERS.length) {
          start(room, message.seconds, chapter);
        }
      }
      if (message.type === "answer" && room.phase === "question" && message.round === room.round &&
          performance.now() < room.deadline && !room.answers.has(client.id) &&
          (message.era === "ce" || message.era === "bce") &&
          typeof message.digits === "string" && ANSWER.test(message.digits)) {
        room.answers.set(client.id, { digits: message.digits, era: message.era });
        send(client, "accepted", { round: room.round });
        if (room.answers.size === room.players.size) reveal(room);
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const client of sockets.clients) {
      if (!client.alive) {
        client.terminate();
        continue;
      }
      client.alive = false;
      client.ping();
    }
  }, 15000);
  heartbeat.unref();
  http.once("close", () => {
    clearInterval(heartbeat);
    for (const room of rooms.values()) clearTimeout(room.timer);
    sockets.close();
  });
  return http;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 3000);
  const server = createChronokeyServer();
  server.on("error", (error) => {
    console.error(error.code === "EADDRINUSE" ? `ポート ${port} は使用中です。` : error.message);
    process.exitCode = 1;
  });
  server.listen(port, "0.0.0.0", () => {
    const activePort = server.address().port;
    console.log(`ホストPC  http://localhost:${activePort}`);
    for (const address of addresses(activePort)) console.log(`LAN参加  ${address}`);
  });
}
