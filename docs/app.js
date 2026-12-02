import { ANSWER, ROOM_CODE, ROUND_COUNT, drawQuestions, eraLabel, isCorrect, yearLabel } from "./game.js";

const $ = (id) => document.getElementById(id);
const keys = [...document.querySelectorAll("[data-digit]")];
const timeButtons = [...document.querySelectorAll("[data-time]")];

let mode = "practice";
let phase = "preview";
let seconds = 10;
let round = 1;
let digits = "";
let era = "ce";
let ghost = "1789";
let clockFrame;
let deadline = 0;
let clockVersion = 0;
let eventDeck = [];
let practiceHistory = [];
let practiceBank;
let serverInfo;
let serverProbe;
let socket;
let playerId;
let hostId;
let roomCode;
let players = [];
let pendingRoomAction = false;
let pendingAnswer = false;

function visible(id, show) {
  $(id).hidden = !show;
}

function setNotice(text) {
  $("lan-status").textContent = text;
}

function resetClock() {
  clockVersion++;
  cancelAnimationFrame(clockFrame);
  deadline = 0;
}

function drawClock(remaining, duration) {
  $("timer-value").textContent = (Math.ceil(remaining / 100) / 10).toFixed(1);
  $("timer-bar").style.transform = `scaleX(${remaining / duration})`;
  $("timer").classList.toggle("urgent", remaining <= 2000);
}

function runClock(duration, tick, finished) {
  resetClock();
  const version = clockVersion;
  deadline = performance.now() + duration;
  function frame(now) {
    if (version !== clockVersion) return;
    const remaining = Math.max(0, deadline - now);
    drawClock(remaining, duration);
    tick?.(remaining);
    if (remaining === 0) {
      finished();
    } else {
      clockFrame = requestAnimationFrame(frame);
    }
  }
  frame(performance.now());
}

function drawDigits() {
  const slots = [...(ghost || (phase === "reveal" ? digits : "----"))].map((hint, index) => {
    const node = document.createElement("span");
    node.textContent = digits[index] ?? hint;
    node.className = digits[index] ? "typed" : ghost ? "ghost" : "blank";
    return node;
  });
  if (digits.length > slots.length) {
    for (const digit of digits.slice(slots.length)) {
      const node = document.createElement("span");
      node.textContent = digit;
      node.className = "typed";
      slots.push(node);
    }
  }
  $("digits").replaceChildren(...slots);
  $("era-label").textContent = eraLabel(era);
  $("era").classList.toggle("is-bce", era === "bce");
  $("era").setAttribute("aria-label", `${eraLabel(era)}。押すと${eraLabel(era === "ce" ? "bce" : "ce")}に切り替え`);
  $("answer").setAttribute("aria-label", digits ? `年号の入力 ${digits}` : ghost ? `年号のヒント ${ghost}` : "年号の入力");
}

function drawControls() {
  const ready = phase === "question" && !pendingAnswer && performance.now() < deadline;
  for (const key of keys) key.disabled = !ready;
  $("era").disabled = !ready;
  $("erase").disabled = !ready || !digits;
  $("submit").disabled = !ready || !ANSWER.test(digits);
}

function displayQuestion(event, count, total, showGhost) {
  $("round").textContent = String(count).padStart(2, "0");
  $("round-total").textContent = ` / ${total}`;
  $("event-title").textContent = event.title;
  $("region").textContent = event.region;
  $("period").textContent = event.period;
  visible("question-tags", true);
  visible("answer", true);
  visible("question-source", false);
  digits = "";
  era = "ce";
  ghost = showGhost ? String(Math.abs(event.year)) : "";
  pendingAnswer = false;
  drawDigits();
  $("feedback").classList.remove("correct");
  $("feedback").textContent = showGhost && event.year < 0
    ? "練習ヒント　紀元前に切り替えて入力"
    : "紀元前にするには数字の左をタップ";
}

function preview() {
  resetClock();
  phase = "preview";
  displayQuestion({ title: "バスティーユ牢獄の襲撃", region: "ヨーロッパ", period: "近世", year: 1789 }, 1, ROUND_COUNT, true);
  $("feedback").textContent = "薄い数字を入力。紀元前は数字の左をタップ";
  drawClock(seconds * 1000, seconds * 1000);
  drawPanels();
}

function drawPanels() {
  const playing = ["preview", "loading", "countdown", "question", "reveal"].includes(phase);
  visible("game-panel", playing);
  visible("lan-panel", mode === "lan" && phase === "lobby");
  visible("results-panel", phase === "results");
  visible("scorebox", mode === "lan" && Boolean(playerId));
  visible("practice-start", phase === "preview" || phase === "loading");
  $("practice-start").disabled = phase === "loading";
  visible("practice-next", mode === "practice" && phase === "reveal");
  visible("submit", !(mode === "practice" && phase === "reveal"));
  visible("room-form", Boolean(serverInfo) && !roomCode);
  visible("room-lobby", Boolean(roomCode));
  visible("lan-unavailable", serverInfo === false && !roomCode);
  for (const button of timeButtons) {
    button.setAttribute("aria-pressed", Number(button.dataset.time) === seconds);
    button.disabled = !["preview", "lobby", "results"].includes(phase) ||
      (mode === "lan" && Boolean(roomCode) && playerId !== hostId);
  }
  drawControls();
}

async function practiceStart() {
  phase = "loading";
  $("event-title").textContent = "問題を準備中";
  for (const id of ["question-tags", "answer", "question-source"]) visible(id, false);
  $("feedback").textContent = "問題を読み込んでいます…";
  drawPanels();
  try {
    if (!practiceBank) {
      const response = await fetch("./events.json");
      if (!response.ok) throw new Error("question bank unavailable");
      practiceBank = await response.json();
    }
    if (mode !== "practice" || phase !== "loading") return;
    eventDeck = drawQuestions(practiceBank);
    practiceHistory = [];
    round = 1;
    nextPracticeQuestion();
  } catch {
    if (mode === "practice" && phase === "loading") {
      preview();
      $("feedback").textContent = "問題を読み込めませんでした。もう一度お試しください。";
    }
  }
}

function nextPracticeQuestion() {
  phase = "question";
  displayQuestion(eventDeck[round - 1], round, eventDeck.length, true);
  runClock(seconds * 1000, null, () => finishPracticeAnswer(null));
  drawPanels();
}

function revealAnswer(event, response) {
  phase = "reveal";
  ghost = "";
  era = event.year < 0 ? "bce" : "ce";
  digits = String(Math.abs(event.year));
  drawDigits();
  const feedback = response?.correct ? "正解" : response?.digits ? `不正解　あなたの入力は ${submittedYear(response)}` : "時間切れ";
  $("feedback").textContent = `${feedback}　正解は ${yearLabel(event.year)}`;
  $("feedback").classList.toggle("correct", Boolean(response?.correct));
  const link = $("question-source");
  link.href = event.source;
  visible("question-source", true);
  drawPanels();
}

function submittedYear(response) {
  return `${eraLabel(response.era)}${response.digits}年`;
}

function finishPracticeAnswer(value) {
  resetClock();
  const event = eventDeck[round - 1];
  const response = { digits: value, era, correct: isCorrect(event.year, value, era) };
  practiceHistory.push({ event, responses: [response] });
  revealAnswer(event, response);
  $("practice-next").firstChild.textContent = round === eventDeck.length ? "結果を見る " : "次の問題 ";
}

function matchPlayers(list, host) {
  players = list;
  hostId = host;
  const isHost = playerId === hostId;
  $("score-title").textContent = phase === "lobby" ? `参加者 ${players.length} / 6` : "スコア";
  const ordered = phase === "lobby" ? players : [...players].sort((a, b) => b.score - a.score);
  $("score-list").replaceChildren(...ordered.map((player) => {
    const row = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = `${player.name}${player.id === playerId ? "（自分）" : ""}${player.id === hostId ? " ◈" : ""}`;
    const points = document.createElement("strong");
    points.textContent = phase === "lobby" ? "" : `${player.score} 点`;
    row.append(name, points);
    return row;
  }));
  $("lobby-meta").textContent = isHost
    ? (players.length >= 2 ? "対戦を開始できます。" : "あと1人で対戦を始められます。")
    : "ホストが対戦を始めるまでお待ちください。";
  visible("match-start", isHost);
  $("match-start").disabled = players.length < 2;
  if (phase === "results" && mode === "lan") {
    $("replay").disabled = !isHost || players.length < 2;
    $("replay").firstChild.textContent = isHost ? "再戦する " : "ホストの再戦を待機 ";
  }
  drawPanels();
}

function showResults(history, standings) {
  resetClock();
  phase = "results";
  visible("replay", true);
  $("back").textContent = mode === "practice" ? "練習に戻る" : "退室する";
  if (mode === "practice") {
    const points = history.filter(({ responses }) => responses[0].correct).length;
    $("result-summary").textContent = `${points} / ${history.length} 問正解`;
    $("replay").firstChild.textContent = "もう一度 ";
    $("replay").disabled = false;
  } else {
    const best = Math.max(...standings.map(({ score }) => score));
    const leaders = standings.filter(({ score }) => score === best).map(({ name }) => name).join("、");
    $("result-summary").textContent = `${leaders} が${standings.filter(({ score }) => score === best).length > 1 ? "同率" : ""}1位 · ${best} / ${history.length} 点`;
    matchPlayers(standings, hostId);
  }
  $("review-list").replaceChildren(...history.map(({ event, responses }) => {
    const response = mode === "practice" ? responses[0] : responses.find(({ id }) => id === playerId);
    const row = document.createElement("li");
    const title = document.createElement("strong");
    const detail = document.createElement("span");
    const link = document.createElement("a");
    title.textContent = event.title;
    detail.textContent = `${response?.correct ? "○" : "×"} ${yearLabel(event.year)}${response && !response.correct ? (response.digits ? ` · 入力 ${submittedYear(response)}` : " · 時間切れ") : ""}`;
    link.textContent = "出典 ↗";
    link.href = event.source;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    row.append(title, detail, link);
    return row;
  }));
  drawPanels();
  $("results-title").focus({ preventScroll: true });
}

function typeDigit(digit) {
  if (phase !== "question" || pendingAnswer || performance.now() >= deadline || digits.length === 4) return;
  if (!digits && digit === "0") return;
  digits += digit;
  drawDigits();
  drawControls();
}

function eraseDigit() {
  if (phase !== "question" || pendingAnswer || performance.now() >= deadline) return;
  digits = digits.slice(0, -1);
  drawDigits();
  drawControls();
}

function toggleEra() {
  if ($("era").disabled || performance.now() >= deadline) return;
  era = era === "ce" ? "bce" : "ce";
  drawDigits();
}

function submitAnswer() {
  if ($("submit").disabled || performance.now() >= deadline) return;
  if (mode === "practice") return finishPracticeAnswer(digits);
  if (send({ type: "answer", digits, era, round })) {
    pendingAnswer = true;
    $("feedback").textContent = "回答を送信しました…";
    drawControls();
  }
}

async function findServer() {
  if (!serverProbe) {
    serverProbe = (async () => {
      if (location.protocol !== "http:") return false;
      try {
        const response = await fetch("./lan-info", { signal: AbortSignal.timeout(3000) });
        const info = response.ok && await response.json();
        return Array.isArray(info?.addresses) && info.playerLimit === 6 ? info : false;
      } catch {
        return false;
      }
    })();
  }
  serverInfo = await serverProbe;
  if (mode === "lan") {
    setNotice("");
    drawPanels();
  }
}

function removeRoomHash() {
  if (location.hash.startsWith("#room=")) history.replaceState(null, "", location.pathname + location.search);
}

function leaveRoom(message = "") {
  resetClock();
  const oldSocket = socket;
  socket = undefined;
  if (oldSocket && oldSocket.readyState < WebSocket.CLOSING) oldSocket.close();
  playerId = undefined;
  hostId = undefined;
  roomCode = undefined;
  players = [];
  pendingRoomAction = false;
  removeRoomHash();
  if (mode === "lan") {
    phase = "lobby";
    setNotice(message);
    drawPanels();
  }
}

async function setMode(nextMode) {
  if (mode === nextMode) return;
  leaveRoom();
  mode = nextMode;
  $("practice-mode").setAttribute("aria-pressed", mode === "practice");
  $("lan-mode").setAttribute("aria-pressed", mode === "lan");
  $("page-title").textContent = mode === "practice" ? "年号トレーニング" : "年号バトル";
  $("page-description").textContent = mode === "practice"
    ? "うっすら見える年号を、テンキーで打って覚えよう。"
    : "同じLANで集まって、世界史の年号で勝負。";
  if (mode === "practice") return preview();
  phase = "lobby";
  setNotice(serverInfo === undefined ? "LANサーバーを確認しています…" : "");
  drawPanels();
  await findServer();
}

function send(message) {
  if (socket?.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(message));
  return true;
}

function handleServer({ type, ...message }) {
  if (type === "entered") {
    pendingRoomAction = false;
    playerId = message.id;
    roomCode = message.code;
    $("room-code").textContent = roomCode;
    const local = ["localhost", "127.0.0.1", "0.0.0.0", "[::1]"].includes(location.hostname);
    const address = (local && serverInfo.addresses[0]) || location.origin;
    $("invite").value = `${address}/#room=${roomCode}`;
    setNotice("");
  } else if (type === "roster") {
    matchPlayers(message.players, message.hostId);
  } else if (type === "countdown") {
    phase = "countdown";
    seconds = message.seconds;
    $("feedback").classList.remove("correct");
    $("feedback").textContent = "全員に同じ問題が出ます";
    $("round").textContent = "–";
    $("round-total").textContent = ` / ${ROUND_COUNT}`;
    for (const id of ["question-tags", "answer", "question-source"]) visible(id, false);
    matchPlayers(message.players, hostId);
    runClock(message.durationMs, (remaining) => {
      $("event-title").textContent = remaining ? `開始まで ${Math.ceil(remaining / 1000)}` : "まもなく開始";
    }, () => {});
  } else if (type === "question") {
    phase = "question";
    round = message.round;
    displayQuestion(message.event, round, message.total, false);
    runClock(message.durationMs, null, () => {
      $("feedback").textContent = pendingAnswer ? "採点を待っています…" : "締め切りました";
      drawControls();
    });
    drawPanels();
  } else if (type === "accepted" && phase === "question" && message.round === round) {
    $("feedback").textContent = "回答済み · 他の回答を待っています";
  } else if (type === "reveal") {
    resetClock();
    revealAnswer(message.event, message.responses.find(({ id }) => id === playerId));
    matchPlayers(message.players, hostId);
  } else if (type === "results") {
    showResults(message.history, message.players);
  } else if (type === "error") {
    pendingRoomAction = false;
    setNotice(message.message);
  }
}

function requestRoom(type) {
  if (!serverInfo || pendingRoomAction || roomCode || !$("room-form").reportValidity()) return;
  const name = $("nickname").value.trim();
  const code = $("code").value.trim().toUpperCase();
  if (!name || (type === "join" && !ROOM_CODE.test(code))) {
    setNotice(name ? "5文字のルームコードを確認してください。" : "ニックネームを入力してください。");
    return;
  }
  const request = { type, name, code };
  pendingRoomAction = true;
  if (send(request)) return;
  setNotice("接続しています…");
  const connecting = new WebSocket(`ws://${location.host}/play`);
  socket = connecting;
  connecting.addEventListener("open", () => { if (socket === connecting) send(request); });
  connecting.addEventListener("message", ({ data }) => { if (socket === connecting) handleServer(JSON.parse(data)); });
  connecting.addEventListener("close", () => {
    if (socket === connecting) leaveRoom("LANサーバーとの接続が切れました。接続を確認して、ルームに入り直してください。");
  });
}

function advancePractice() {
  if (round === eventDeck.length) return showResults(practiceHistory);
  round++;
  nextPracticeQuestion();
}

for (const key of keys) key.addEventListener("click", (event) => {
  typeDigit(key.dataset.digit);
  if (event.detail > 0) key.blur();
});
for (const button of timeButtons) button.addEventListener("click", () => {
  seconds = Number(button.dataset.time);
  if (phase === "preview") drawClock(seconds * 1000, seconds * 1000);
  drawPanels();
});
$("erase").addEventListener("click", eraseDigit);
$("era").addEventListener("click", (event) => {
  toggleEra();
  if (event.detail > 0) $("era").blur();
});
$("submit").addEventListener("click", submitAnswer);
$("practice-mode").addEventListener("click", () => setMode("practice"));
$("lan-mode").addEventListener("click", () => setMode("lan"));
$("practice-start").addEventListener("click", practiceStart);
$("practice-next").addEventListener("click", advancePractice);
$("create-room").addEventListener("click", () => requestRoom("create"));
$("room-form").addEventListener("submit", (event) => { event.preventDefault(); requestRoom("join"); });
$("match-start").addEventListener("click", () => send({ type: "start", seconds }));
$("leave-room").addEventListener("click", () => leaveRoom());
$("replay").addEventListener("click", () => {
  if (mode === "practice") practiceStart();
  else send({ type: "start", seconds });
});
$("back").addEventListener("click", () => {
  if (mode === "practice") preview();
  else leaveRoom();
});
$("copy-invite").addEventListener("click", async () => {
  const input = $("invite");
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(input.value);
    else {
      input.focus();
      input.select();
      if (!document.execCommand("copy")) throw new Error("clipboard not available");
    }
    setNotice("参加リンクをコピーしました。");
  } catch {
    input.focus();
    input.select();
    setNotice("選択した参加リンクをコピーしてください。");
  }
});

document.addEventListener("keydown", (event) => {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.target.matches("input, textarea, [contenteditable]")) return;
  if (phase === "reveal" && mode === "practice" && event.key === "Enter" && !event.target.closest("a, button")) {
    event.preventDefault();
    advancePractice();
    return;
  }
  if (phase !== "question") return;
  if (/^[0-9]$/.test(event.key)) typeDigit(event.key);
  else if (event.key === "Backspace") eraseDigit();
  else if (event.key === "-" && !event.repeat) toggleEra();
  else if (event.key === "Enter" && !event.target.closest("a, button")) submitAnswer();
  else return;
  event.preventDefault();
});

preview();
const inviteCode = new URLSearchParams(location.hash.slice(1)).get("room");
if (inviteCode && ROOM_CODE.test(inviteCode)) {
  $("code").value = inviteCode;
  setMode("lan").then(() => {
    if (mode === "lan" && serverInfo) $("nickname").focus();
  });
}
