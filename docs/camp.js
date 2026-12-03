import { ANSWER, isCorrect, yearLabel } from "./game.js";
import { studyDay } from "./study.js";

export const CAMP_STORAGE = "chronokey.camp.v1";
export const CAMP_BATCH = 5;
export const CAMP_MOCK = 20;

export function shuffleCamp(list, random = Math.random) {
  const result = [...list];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function campScope(events) {
  return events.filter((event) => event.year <= 700).sort((a, b) => a.chapter - b.chapter || a.year - b.year);
}

export function campBatch(events, records, review = false, day = studyDay()) {
  const fresh = events.filter(({ id }) => !records[id]?.seen);
  const weak = events.filter(({ id }) => {
    const r = records[id];
    return r?.seen && (!r.solved || r.missed || r.due <= day);
  }).sort((a, b) => {
    const ra = records[a.id], rb = records[b.id];
    return Number(Boolean(rb.missed)) - Number(Boolean(ra.missed))
      || Number(Boolean(ra.solved)) - Number(Boolean(rb.solved))
      || (ra.due ?? 0) - (rb.due ?? 0);
  });
  if (review) return weak.slice(0, CAMP_BATCH);
  if (fresh.length) return [...fresh, ...weak].slice(0, CAMP_BATCH);
  return weak.slice(0, CAMP_BATCH);
}

export function campChoices(question, events, random = Math.random) {
  const closeness = (candidate) => Number(candidate.chapter !== question.chapter) * 2
    + Number(candidate.region !== question.region);
  const scored = shuffleCamp(events, random).filter(({ year }) => year !== question.year)
    .sort((a, b) => Number(Math.sign(a.year) !== Math.sign(question.year))
      - Number(Math.sign(b.year) !== Math.sign(question.year)) || closeness(a) - closeness(b)
      || Math.abs(a.year - question.year) - Math.abs(b.year - question.year));
  const years = new Set([question.year]);
  const choices = [question];
  for (const event of scored) {
    if (years.has(event.year)) continue;
    choices.push(event);
    years.add(event.year);
    if (choices.length === 4) break;
  }
  return shuffleCamp(choices, random);
}

export function campMark(record, action, day = studyDay()) {
  const previous = record ?? {};
  if (action === "seen") return { ...previous, seen: true };
  if (action === "pass") return { ...previous, seen: true, missed: true, due: day };
  if (action === "correct") return { seen: true, solved: true, missed: false, due: day + 1 };
  return previous;
}

export function readCamp(storage) {
  try {
    const raw = JSON.parse(storage?.getItem(CAMP_STORAGE) ?? "{}");
    if (!raw || typeof raw !== "object") throw Error("invalid");
    const source = raw.records && typeof raw.records === "object" ? raw.records : {};
    const records = Object.fromEntries(Object.entries(source).filter(([, item]) => item?.seen === true));
    const mock = {};
    for (const sec of [5, 10]) {
      const result = raw.mock?.[sec];
      if (result && Number.isInteger(result.correct) && Number.isInteger(result.total)
        && result.correct >= 0 && result.correct <= result.total && result.total <= CAMP_MOCK) mock[sec] = result;
    }
    return { records, mock };
  } catch { return { records: {}, mock: {} }; }
}

export function mountCamp(container, { getEvents, onExit, storage, onRecall, now = () => performance.now() }) {
  const doc = container.ownerDocument;
  const { records, mock } = readCamp(storage);
  let bank = [], batch = [], deck = [], answers = [], retries = [];
  let stage = "home", index = 0, seconds = 0, stamp = 0, interval, keyHandler;
  let firstInputTotal = 0, firstInputCorrect = 0;
  const persist = () => {
    try { storage?.setItem(CAMP_STORAGE, JSON.stringify({ records, mock })); } catch {}
  };
  const mark = (event, action) => {
    records[event.id] = campMark(records[event.id], action);
    persist();
  };
  function stopInput() {
    clearInterval(interval);
    if (keyHandler) doc.removeEventListener("keydown", keyHandler);
    keyHandler = undefined;
  }
  const node = (tag, text, classes) => {
    const el = doc.createElement(tag);
    if (text != null) el.textContent = text;
    if (classes) el.className = classes;
    return el;
  };
  const button = (text, fn, classes = "secondary") => {
    const el = node("button", text, classes);
    el.type = "button";
    el.addEventListener("click", fn);
    return el;
  };
  const row = (...children) => {
    const el = node("div", null, "camp-actions");
    el.append(...children);
    return el;
  };
  const status = () => {
    const el = node("div", null, "camp-feedback");
    el.setAttribute("role", "status");
    return el;
  };
  function shell(title, kicker) {
    stopInput();
    const heading = node("h2", title, "camp-title");
    heading.tabIndex = -1;
    container.replaceChildren(node("p", kicker, "micro camp-kicker"), heading);
    heading.focus({ preventScroll: true });
    return heading;
  }
  function renderAnswer(event, target, selected) {
    target.replaceChildren(node("strong", yearLabel(event.year)), node("p", event.mnemonic || event.title));
    if (selected && selected.year !== event.year) {
      target.append(node("p", `${yearLabel(selected.year)}は「${selected.title}」`));
    }
  }
  function home() {
    stage = "home";
    shell("7世紀末までの対戦準備", "1セット5問・時間無制限から");
    const seen = bank.filter(({ id }) => records[id]?.seen).length;
    const solved = bank.filter(({ id }) => records[id]?.solved).length;
    const due = campBatch(bank, records, true).length;
    container.append(node("p", `確認済み ${seen} / ${bank.length}問　・　自力正解の経験 ${solved} / ${bank.length}問`, "camp-progress"));
    const begin = button(seen < bank.length ? "次の5問を覚える" : "5問を復習する", () => startLearn(false), "primary");
    begin.disabled = seen === bank.length && due === 0;
    const review = button("苦手・今日の復習", () => startLearn(true));
    review.disabled = due === 0;
    container.append(node("p", "めくる → 四択 → 年号を入力。苦手な問題は答えを隠して解き直そう。"),
      row(begin, review));
    const last = [10, 5].filter((s) => mock[s]).map((s) => `${s}秒：${mock[s].correct} / ${mock[s].total}問`).join("　");
    if (last) container.append(node("p", `直近の模擬戦　${last}`, "camp-progress"));
    container.append(node("p", "模擬戦は全範囲から最大20問。答え合わせは最後にまとめて行います。"),
      row(button("10秒の模擬戦", () => startMock(10)), button("5秒の模擬戦", () => startMock(5))),
      row(button("通常の練習に戻る", onExit)));
  }
  function startLearn(review) {
    batch = campBatch(bank, records, review);
    if (!batch.length) return home();
    firstInputCorrect = 0;
    firstInputTotal = batch.length;
    retries = [];
    deck = review ? shuffleCamp(batch) : [...batch];
    index = 0;
    stage = review ? "input" : "flip";
    if (review) input();
    else flip();
  }
  function startMock(limit) {
    stage = "mock";
    deck = shuffleCamp(bank).slice(0, CAMP_MOCK);
    seconds = limit;
    index = 0;
    answers = [];
    input();
  }
  function progress() {
    return `${index + 1} / ${deck.length}`;
  }
  function flip() {
    const event = deck[index];
    shell(event.title, `1 / 3　めくる　・　${progress()}`);
    const feedback = status();
    const view = button("年号を見る", () => {
      mark(event, "seen");
      renderAnswer(event, feedback);
      view.hidden = true;
      next.hidden = false;
      next.focus();
    }, "primary");
    const next = button(index + 1 === deck.length ? "四択に進む" : "次のカード", () => {
      if (++index < deck.length) return flip();
      stage = "choice";
      deck = shuffleCamp(batch);
      index = 0;
      choice();
    }, "primary");
    next.hidden = true;
    container.append(feedback, row(view, next), row(button("ここで休む", home)));
  }
  function choice() {
    const event = deck[index];
    shell(event.title, `2 / 3　四択　・　${progress()}`);
    const feedback = status();
    const grid = node("div", null, "camp-choices");
    let finished = false;
    const advance = button(index + 1 === deck.length ? "入力に進む" : "次の四択", () => {
      if (++index < deck.length) return choice();
      stage = "input";
      deck = shuffleCamp(batch);
      index = 0;
      input();
    }, "primary");
    advance.hidden = true;
    const pass = button("わからない", () => choose(null));
    const options = campChoices(event, bank).map((candidate) =>
      button(yearLabel(candidate.year), () => choose(candidate), "secondary camp-choice"));
    function choose(candidate) {
      if (finished) return;
      finished = true;
      for (const option of options) option.disabled = true;
      pass.disabled = true;
      const label = node("p", candidate?.year === event.year ? "四択で正解" : "答えを確認");
      renderAnswer(event, feedback, candidate);
      feedback.prepend(label);
      advance.hidden = false;
      advance.focus();
    }
    grid.append(...options);
    container.append(grid, feedback, row(pass, advance), row(button("ここで休む", home)));
  }
  function input() {
    const event = deck[index];
    const timed = stage === "mock";
    const retry = stage === "retry";
    const heading = shell(event.title, `${timed ? `模擬戦 ${seconds}秒` : retry ? "解き直し" : "3 / 3　年号入力"}　・　${progress()}`);
    const timer = node("p", "", "camp-timer");
    const entry = node("div", null, "camp-answer");
    const digitsView = node("output", "――――", "camp-digits");
    digitsView.setAttribute("aria-label", "入力した年号");
    let digits = "", era = "ce", done = false, deadline = Infinity;
    const eraButton = button("紀元後 ⇄", toggleEra);
    const pad = node("div", null, "keypad camp-keypad");
    const keys = "123456789".split("").map((n) => button(n, () => type(n)));
    const zero = button("0", () => type("0"));
    const erase = button("⌫ 消す", eraseOne);
    const submit = button("回答", () => { if (ANSWER.test(digits)) finish(false); }, "submit");
    const pass = button(timed ? "パス" : "わからない・正解を見る", () => finish(true));
    const feedback = status();
    const advance = button("次の問題", () => {
      if (++index < deck.length) return input();
      if (timed) return mockResult();
      if (!retry && retries.length && firstInputTotal > 1) {
        deck = shuffleCamp(retries);
        stage = "retry";
        index = 0;
        return input();
      }
      return learnResult();
    }, "primary");
    advance.hidden = true;
    function redraw() {
      digitsView.textContent = digits || "――――";
      eraButton.textContent = era === "bce" ? "紀元前 ⇄" : "紀元後 ⇄";
      erase.disabled = !digits;
      submit.disabled = !ANSWER.test(digits);
    }
    function type(n) { if (!done && digits.length < 4 && (digits || n !== "0")) { digits += n; redraw(); } }
    function eraseOne() { if (!done) { digits = digits.slice(0, -1); redraw(); } }
    function toggleEra() { if (!done) { era = era === "ce" ? "bce" : "ce"; redraw(); } }
    function finish(skip, timeout = false) {
      if (done) return;
      if (now() >= deadline) { skip = true; timeout = true; }
      done = true;
      stopInput();
      const correct = !skip && isCorrect(event.year, digits, era);
      const response = skip ? (timeout ? "時間切れ" : "パス")
        : yearLabel(Number(digits) * (era === "bce" ? -1 : 1));
      if (timed) {
        answers.push({ event, correct, response });
        feedback.append(node("p", timeout ? "時間切れ" : skip ? "パスした" : "回答を記録した"));
        // No correctness or hints until all mock questions have been completed.
      } else {
        if (!retry && correct) firstInputCorrect++;
        mark(event, correct ? "correct" : "pass");
        onRecall?.(event, correct);
        if (!retry && !correct) retries.push(event);
        renderAnswer(event, feedback, !correct && !skip ? bank.find((e) =>
          e.year === Number(digits) * (era === "bce" ? -1 : 1) && e.chapter === event.chapter) : null);
        feedback.prepend(node("p", correct ? "ヒントなしで正解" : `答えを確認（${response}）`));
      }
      for (const el of [...keys, zero, erase, eraButton, submit, pass]) el.disabled = true;
      advance.textContent = index + 1 === deck.length ? (timed ? "結果を見る" : !retry && retries.length && firstInputTotal > 1 ? "解き直しへ" : "セット結果へ") : "次の問題";
      advance.hidden = false;
      advance.focus();
    }
    entry.append(eraButton, digitsView, node("span", "年"));
    pad.append(...keys, erase, zero, submit);
    container.append(timer, entry, pad, feedback, row(pass, advance), row(button("ここで休む", home)));
    redraw();
    if (timed) {
      deadline = now() + seconds * 1000;
      const update = () => {
        const remaining = Math.max(0, deadline - now());
        timer.textContent = `残り ${(Math.ceil(remaining / 100) / 10).toFixed(1)} 秒`;
        if (!remaining) finish(true, true);
      };
      interval = setInterval(update, 100);
      update();
    } else timer.hidden = true;
    keyHandler = (event) => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || container.hidden) return;
      if (/^[0-9]$/.test(event.key)) type(event.key);
      else if (event.key === "-") { if (!event.repeat) toggleEra(); }
      else if (event.key === "Backspace") eraseOne();
      else if (event.key === "Enter" && (event.target === heading || !event.target.closest?.("button, a"))
        && ANSWER.test(digits)) finish(false);
      else return;
      event.preventDefault();
    };
    doc.addEventListener("keydown", keyHandler);
  }
  function learnResult() {
    stage = "learn-result";
    shell(`${firstInputTotal}問セットの結果`, "学習完了");
    const missed = batch.filter(({ id }) => records[id]?.missed).length;
    container.append(node("p", `入力の初回 ${firstInputCorrect} / ${firstInputTotal}問正解`, "camp-progress"),
      node("p", missed ? `まだ不安な${missed}問は「苦手・今日の復習」に残しました。`
        : "次は日を変えて、答えを見ずに出てくるか試そう。"),
      row(...(bank.some(({ id }) => !records[id]?.seen)
        ? [button("次の5問へ", () => startLearn(false), "primary"), button("対戦準備のトップへ", home)]
        : [button("対戦準備のトップへ", home, "primary")])));
  }
  function mockResult() {
    stage = "mock-result";
    const correct = answers.filter((a) => a.correct).length;
    mock[seconds] = { correct, total: answers.length };
    persist();
    shell("模擬戦の結果", `1問 ${seconds}秒・ヒントなし`);
    const misses = answers.filter((a) => !a.correct);
    const list = node("ol", null, "camp-review");
    for (const { event, response } of misses) {
      const item = node("li");
      item.append(node("strong", event.title), node("span", `正解：${yearLabel(event.year)} ／ 回答：${response}`));
      list.append(item);
    }
    container.append(node("p", `${correct} / ${answers.length}問正解`, "camp-progress"));
    if (misses.length) {
      container.append(node("h3", "間違えた問題"), list);
      const retryMock = button("ミスから5問を練習", () => {
        batch = misses.slice(0, CAMP_BATCH).map(({ event }) => event);
        deck = [...batch]; index = 0; firstInputCorrect = 0;
        firstInputTotal = batch.length; retries = []; stage = "flip"; flip();
      }, "primary");
      container.append(row(retryMock));
    }
    container.append(row(button("対戦準備のトップへ", home)));
  }
  async function start() {
    const request = ++stamp;
    shell("問題を読み込んでいます…", "対戦準備");
    try {
      const events = await getEvents();
      if (request !== stamp) return;
      bank = campScope(events);
      if (!bank.length) throw Error("no events");
      home();
    } catch {
      if (request !== stamp) return;
      shell("問題を読み込めませんでした", "対戦準備");
      container.append(row(button("もう一度読み込む", start, "primary"), button("通常の練習に戻る", onExit)));
    }
  }
  return {
    start,
    cancel() { ++stamp; stopInput(); },
  };
}
