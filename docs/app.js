import { ANSWER, CHAPTERS, ROOM_CODE, ROUND_COUNT, chapterLabel, drawQuestions, eraLabel, isCorrect, yearLabel } from "./game.js";

import { mountCamp } from "./camp.js";
import { mountTimeline } from "./chronology.js";
import { queueRetry, readStudy, reviewRecord, saveStudy, selectStudy, studyCounts } from "./study.js";

const $ = (id) => document.getElementById(id);
const keys = [...document.querySelectorAll("[data-digit]")];
const timeButtons = [...document.querySelectorAll("[data-time]")];

let mode = "practice";
let phase = "preview";
let seconds = 10;
let practiceChapter = 0;
let lanChapter = 0;
let round = 1;
let digits = "";
let era = "ce";
let ghost = "1789";
let clockFrame;
let deadline = 0;
let clockVersion = 0;
let eventDeck = [];
let practiceHistory = [];
let studyStyle = "recall";
let initialQuestionCount = 0;
let storage;
try { storage = window.localStorage; } catch {}
const studyState = readStudy(storage);
let practiceBank;
let bankRequest;
let serverInfo;
let serverProbe;
let socket;
let playerId;
let hostId;
let roomCode;
let players = [];
let pendingRoomAction = false;
let pendingAnswer = false;

const isRecall = () => mode === "practice" && studyStyle === "recall";
const scopeEvents = (bank) => practiceChapter === -1 ? bank.filter((event) => event.year <= 700)
  : practiceChapter ? bank.filter((event) => event.chapter === practiceChapter) : bank;
const practiceScopeLabel = () => practiceChapter === -1 ? "7世紀末まで" : chapterLabel(practiceChapter);
const timeline = mountTimeline($("timeline-panel"), {
  getEvents: async () => scopeEvents(await loadQuestionBank()),
  getPriorityIds: () => Object.entries(studyState).filter(([, r]) => r.misses > 0)
    .sort(([, a], [, b]) => b.lastDay - a.lastDay || b.misses - a.misses).map(([id]) => id),
});

const camp = mountCamp($("camp-panel"), {
  getEvents: loadQuestionBank,
  storage,
  onExit: () => setMode("practice"),
  onRecall: (event, correct) => {
    studyState[event.id] = reviewRecord(studyState[event.id], correct);
    saveStudy(storage, studyState);
  },
});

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
  visible("mnemonic", false);
  digits = "";
  era = "ce";
  ghost = showGhost ? String(Math.abs(event.year)) : "";
  pendingAnswer = false;
  drawDigits();
  $("feedback").classList.remove("correct");
  $("feedback").textContent = showGhost && event.year < 0 ? "ヒント　紀元前" : "";
}

function preview() {
  resetClock();
  phase = "preview";
  displayQuestion({ title: "バスティーユ牢獄の襲撃", region: "ヨーロッパ", period: "近世", year: 1789 }, 1, ROUND_COUNT, studyStyle === "trace");
  if (practiceChapter !== 0 || studyStyle === "recall") {
    $("event-title").textContent = practiceChapter === 0 ? "今日の年号練習" : practiceScopeLabel();
    $("round").textContent = "–";
    $("round-total").textContent = "";
    visible("question-tags", false);
    visible("answer", false);
  }
  drawClock(seconds * 1000, seconds * 1000);
  drawPanels();
}

function drawPanels() {
  const playing = ["preview", "loading", "countdown", "question", "reveal"].includes(phase);
  visible("game-panel", playing && mode !== "timeline");
  visible("timeline-panel", mode === "timeline");
  visible("camp-panel", mode === "camp");
  visible("camp-mode", mode === "practice" && phase === "preview");
  visible("settings", mode !== "camp");
  const timed = mode === "lan" || (mode === "practice" && studyStyle === "trace");
  visible("timer", timed);
  visible("timer-track", timed);
  visible("time-field", timed);
  visible("practice-pass", isRecall() && phase === "question");
  visible("study-style-field", mode === "practice");
  $("study-style").disabled = !["preview", "results"].includes(phase);
  const counts = isRecall() && practiceBank ? studyCounts(scopeEvents(practiceBank), studyState) : null;
  const hasStudy = !counts || counts.due + counts.fresh > 0;
  visible("study-counts", Boolean(counts) && phase === "preview");
  if (counts) $("study-counts").textContent = hasStudy
    ? `今日の復習 ${counts.due}問 · 未学習 ${counts.fresh}問`
    : "この範囲の今日の復習は完了。別の範囲を選ぶか、見て打つ練習に切り替えられます。";
  visible("lan-panel", mode === "lan" && phase === "lobby");
  visible("results-panel", phase === "results");
  visible("scorebox", mode === "lan" && Boolean(playerId));
  visible("practice-start", phase === "preview" || phase === "loading");
  $("practice-start").disabled = phase === "loading" || !hasStudy;
  visible("practice-next", mode === "practice" && phase === "reveal");
  visible("submit", !(mode === "practice" && phase === "reveal"));
  visible("controls", mode === "practice" || phase !== "reveal");
  visible("round-outcomes", mode === "lan" && phase === "reveal");
  visible("room-form", Boolean(serverInfo) && !roomCode);
  visible("room-lobby", Boolean(roomCode));
  visible("lan-unavailable", serverInfo === false && !roomCode);
  const settingsOpen = ["preview", "lobby", "results", "timeline"].includes(phase);
  const isGuest = mode === "lan" && Boolean(roomCode) && playerId !== hostId;
  visible("chapter-field", settingsOpen && Boolean(practiceBank) && !isGuest &&
    (mode !== "lan" || Boolean(serverInfo)));
  $("early-scope").hidden = mode === "lan";
  $("early-scope").disabled = mode === "lan";
  $("chapter").value = String(mode === "lan" ? lanChapter : practiceChapter);
  $("chapter").disabled = !settingsOpen || isGuest;
  for (const button of timeButtons) {
    button.setAttribute("aria-pressed", Number(button.dataset.time) === seconds);
    button.disabled = !settingsOpen || isGuest;
  }
  drawControls();
}

async function loadQuestionBank() {
  if (!bankRequest) {
    bankRequest = fetch("./events.json").then(async (response) => {
      if (!response.ok) throw new Error("question bank unavailable");
      const bank = await response.json();
      const chapters = new Set(bank.map((event) => event.chapter));
      for (let chapter = 1; chapter < CHAPTERS.length; chapter++) {
        if (chapters.has(chapter)) $("chapter").add(new Option(chapterLabel(chapter), chapter));
      }
      practiceBank = bank;
      drawPanels();
      return bank;
    }).catch((error) => {
      bankRequest = undefined;
      throw error;
    });
  }
  return bankRequest;
}

async function practiceStart() {
  phase = "loading";
  $("event-title").textContent = "問題を準備中";
  for (const id of ["question-tags", "answer", "question-source"]) visible(id, false);
  visible("mnemonic", false);
  $("feedback").textContent = "問題を読み込んでいます…";
  drawPanels();
  try {
    const bank = await loadQuestionBank();
    if (mode !== "practice" || phase !== "loading") return;
    const pool = scopeEvents(bank);
    eventDeck = isRecall() ? selectStudy(pool, studyState, { limit: ROUND_COUNT }) : drawQuestions(pool, ROUND_COUNT);
    if (!eventDeck.length) return preview();
    initialQuestionCount = eventDeck.length;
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
  const retry = round > initialQuestionCount;
  displayQuestion(eventDeck[round - 1], retry ? round - initialQuestionCount : round,
    retry ? eventDeck.length - initialQuestionCount : initialQuestionCount, !isRecall());
  if (retry) $("feedback").textContent = "間違えた問題をもう一度";
  if (isRecall()) deadline = Infinity;
  else runClock(seconds * 1000, null, () => finishPracticeAnswer(null));
  drawPanels();
}

function revealAnswer(event, response) {
  phase = "reveal";
  ghost = "";
  era = event.year < 0 ? "bce" : "ce";
  digits = String(Math.abs(event.year));
  drawDigits();
  const feedback = response?.passed ? "答えを確認" : response?.correct ? "正解"
    : response?.digits ? `不正解　あなたの入力は ${submittedYear(response)}` : "時間切れ";
  $("feedback").textContent = mode === "practice" ? `${feedback}　正解は ${yearLabel(event.year)}` : "";
  $("feedback").classList.toggle("correct", Boolean(response?.correct));
  const link = $("question-source");
  link.href = event.source;
  $("mnemonic").textContent = event.mnemonic;
  visible("mnemonic", true);
  visible("question-source", mode === "practice");
  drawPanels();
}

function showRoundOutcomes(responses, standings) {
  const names = new Map(standings.map(({ id, name }) => [id, name]));
  $("round-outcomes").replaceChildren(...responses.map(({ id, digits, correct }) => {
    const row = document.createElement("li");
    const name = document.createElement("span");
    const status = document.createElement("strong");
    name.textContent = names.get(id);
    name.title = name.textContent;
    status.textContent = correct ? "○ 正解" : digits ? "× 不正解" : "− 時間切れ";
    status.className = correct ? "correct" : digits ? "wrong" : "missed";
    row.append(name, status);
    return row;
  }));
}

function submittedYear(response) {
  return `${eraLabel(response.era)}${response.digits}年`;
}

function finishPracticeAnswer(value, passed = false) {
  if (mode !== "practice" || phase !== "question") return;
  resetClock();
  const event = eventDeck[round - 1];
  const response = { digits: value, era, passed, correct: isCorrect(event.year, value, era) };
  const retry = round > initialQuestionCount;
  if (isRecall()) {
    studyState[event.id] = reviewRecord(studyState[event.id], response.correct);
    saveStudy(storage, studyState);
    if (!response.correct) queueRetry(eventDeck, round - 1, initialQuestionCount);
  }
  practiceHistory.push({ event, responses: [response], retry });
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
  $("result-chapter").textContent = mode === "practice" ? practiceScopeLabel() : chapterLabel(lanChapter);
  if (mode === "practice") {
    const first = history.filter(({ retry }) => !retry);
    const points = first.filter(({ responses }) => responses[0].correct).length;
    const retryCount = history.length - first.length;
    $("result-summary").textContent = isRecall()
      ? `初回ヒントなし ${points} / ${first.length} 問${retryCount ? ` · 解き直し ${retryCount}問` : ""}`
      : `見て打つ練習 ${points} / ${first.length} 問`;
    $("replay").firstChild.textContent = isRecall() ? "次のセット " : "もう一度 ";
    const counts = studyCounts(scopeEvents(practiceBank), studyState);
    $("replay").disabled = isRecall() && counts.due + counts.fresh === 0;
  } else {
    const best = Math.max(...standings.map(({ score }) => score));
    const leaders = standings.filter(({ score }) => score === best).map(({ name }) => name).join("、");
    $("result-summary").textContent = `${leaders} が${standings.filter(({ score }) => score === best).length > 1 ? "同率" : ""}1位 · ${best} / ${history.length} 点`;
    matchPlayers(standings, hostId);
  }
  $("review-list").replaceChildren(...history.map(({ event, responses, retry }) => {
    const response = mode === "practice" ? responses[0] : responses.find(({ id }) => id === playerId);
    const row = document.createElement("li");
    const title = document.createElement("strong");
    const detail = document.createElement("span");
    const mnemonic = document.createElement("p");
    const link = document.createElement("a");
    title.textContent = retry ? `解き直し · ${event.title}` : event.title;
    detail.textContent = `${response?.correct ? "○" : "×"} ${yearLabel(event.year)}${response && !response.correct ? (response.passed ? " · パス" : response.digits ? ` · 入力 ${submittedYear(response)}` : " · 時間切れ") : ""}`;
    link.textContent = "出典 ↗";
    link.href = event.source;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    mnemonic.textContent = event.mnemonic;
    row.append(title, detail, link, mnemonic);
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
  if (mode === "lan") {
    removeRoomHash();
    phase = "lobby";
    setNotice(message);
    drawPanels();
  }
}

async function setMode(nextMode) {
  if (mode === nextMode) return;
  leaveRoom();
  if (mode === "timeline") timeline.cancel();
  if (mode === "camp") {
    camp.cancel();
    if (location.hash === "#camp") history.replaceState(null, "", location.pathname + location.search);
  }
  mode = nextMode;
  $("practice-mode").setAttribute("aria-pressed", mode === "practice");
  $("timeline-mode").setAttribute("aria-pressed", mode === "timeline");
  $("lan-mode").setAttribute("aria-pressed", mode === "lan");
  $("page-title").textContent = mode === "practice" ? "年号トレーニング" : mode === "timeline" ? "年代順に並べ替え" : mode === "camp" ? "対戦準備" : "年号バトル";
  $("page-description").textContent = mode === "practice"
    ? "年号を見ずに思い出そう。復習が必要な問題から出題します。"
    : mode === "timeline" ? "年号を隠した出来事を、古いものから順に選ぼう。"
    : mode === "camp" ? "5問ずつ覚えて、最後は本番と同じ秒数で試そう。"
    : "同じLANで集まって、世界史の年号で勝負。";
  if (mode === "practice") return preview();
  if (mode === "timeline") {
    phase = "timeline";
    drawPanels();
    return timeline.start();
  }
  if (mode === "camp") {
    phase = "camp";
    history.replaceState(null, "", location.pathname + location.search + "#camp");
    drawPanels();
    return camp.start();
  }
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
    $("invite").value = message.inviteUrl ?? `${address}/#room=${roomCode}`;
    if (message.inviteQr) $("invite-qr-image").src = message.inviteQr;
    visible("invite-qr", Boolean(message.inviteQr));
    setNotice("");
  } else if (type === "roster") {
    matchPlayers(message.players, message.hostId);
  } else if (type === "countdown") {
    phase = "countdown";
    seconds = message.seconds;
    lanChapter = message.chapter ?? 0;
    $("feedback").classList.remove("correct");
    $("feedback").textContent = chapterLabel(lanChapter);
    $("round").textContent = "–";
    $("round-total").textContent = ` / ${message.total ?? ROUND_COUNT}`;
    for (const id of ["question-tags", "answer", "question-source", "mnemonic"]) visible(id, false);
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
    showRoundOutcomes(message.responses, message.players);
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

function startMatch() {
  send({ type: "start", seconds, chapter: lanChapter });
}

$("chapter").addEventListener("change", (event) => {
  const chapter = Number(event.target.value);
  if (mode !== "lan") {
    practiceChapter = chapter;
    if (mode === "timeline") timeline.start();
    else preview();
  } else {
    lanChapter = chapter;
  }
});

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
$("timeline-mode").addEventListener("click", () => setMode("timeline"));
$("camp-mode").addEventListener("click", () => setMode("camp"));
$("study-style").addEventListener("change", (event) => {
  studyStyle = event.target.value;
  preview();
});
$("practice-pass").addEventListener("click", () => finishPracticeAnswer(null, true));
$("practice-start").addEventListener("click", practiceStart);
$("practice-next").addEventListener("click", advancePractice);
$("create-room").addEventListener("click", () => requestRoom("create"));
$("room-form").addEventListener("submit", (event) => { event.preventDefault(); requestRoom("join"); });
$("match-start").addEventListener("click", startMatch);
$("leave-room").addEventListener("click", () => leaveRoom());
$("replay").addEventListener("click", () => {
  if (mode === "practice") practiceStart();
  else startMatch();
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
loadQuestionBank().catch(() => {});
if (location.hash === "#camp") setMode("camp");
window.addEventListener("hashchange", () => {
  if (location.hash === "#camp") setMode("camp");
  else if (mode === "camp") setMode("practice");
});
const inviteCode = new URLSearchParams(location.hash.slice(1)).get("room");
if (inviteCode && ROOM_CODE.test(inviteCode)) {
  $("code").value = inviteCode;
  setMode("lan").then(() => {
    if (mode === "lan" && serverInfo) $("nickname").focus();
  });
}
