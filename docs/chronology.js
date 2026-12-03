const COUNT = 5;

function shuffle(items, random) {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

/**
 * Draw at most one event per year so every question has an unambiguous answer.
 * Prefer a recent mistake as the anchor, then draw related events from its chapter.
 */
export function drawTimeline(events, count = COUNT, {
  priorityIds = [], excludeIds = [], random = Math.random,
} = {}) {
  if (!Number.isInteger(count) || count < 1) return [];
  const valid = events.filter((event) => event && typeof event.id === "string" &&
    Number.isInteger(event.year) && event.year !== 0);
  const excludes = new Set(excludeIds);
  const withoutLastSet = valid.filter((event) => !excludes.has(event.id));
  const pool = new Set(withoutLastSet.map((event) => event.year)).size >= count ? withoutLastSet : valid;
  if (!pool.length) return [];

  const randomized = shuffle(pool, random);
  const priorities = new Set(priorityIds);
  const anchor = randomized.find((event) => priorities.has(event.id)) ?? randomized[0];
  const chosen = [anchor];
  const years = new Set([anchor.year]);
  const sameChapter = randomized.filter((event) => anchor.chapter != null && event.chapter === anchor.chapter);
  // Use at most two priority picks explicitly. Fill the rest with context from the chapter.
  const relatedPriority = sameChapter.find((event) => priorities.has(event.id) && !years.has(event.year));
  if (count > 1 && relatedPriority) {
    chosen.push(relatedPriority);
    years.add(relatedPriority.year);
  }
  for (const event of [...sameChapter, ...randomized]) {
    if (chosen.length === count) break;
    if (years.has(event.year)) continue;
    chosen.push(event);
    years.add(event.year);
  }

  const question = shuffle(chosen, random);
  if (question.length > 1 && question.every((event, index) => index === 0 || question[index - 1].year < event.year)) {
    [question[0], question[1]] = [question[1], question[0]];
  }
  return question;
}

export function timelineYear(year) {
  return year < 0 ? `紀元前${-year}年` : `${year}年`;
}

export function mountTimeline(container, { getEvents, getPriorityIds = () => [], onExit } = {}) {
  let version = 0;
  let previous = [];

  const element = (tag, text, className) => {
    const node = container.ownerDocument.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  };

  const button = (text, action, className = "secondary") => {
    const node = element("button", text, className);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  };

  function shell(message) {
    const title = element("h2", "年号の並べ替え", "timeline-title");
    title.tabIndex = -1;
    const description = element("p", message, "timeline-description");
    const status = element("p", "", "timeline-status");
    status.setAttribute("role", "status");
    const body = element("div", null, "timeline-body");
    container.replaceChildren(title, description, status, body);
    return { title, description, status, body };
  }

  async function start({ avoidPrevious = false } = {}) {
    const requestVersion = ++version;
    if (!avoidPrevious) previous = [];
    const { title, description, status, body } = shell("問題を読み込んでいます…");
    try {
      const events = await getEvents();
      if (requestVersion !== version) return;
      const question = drawTimeline(events, COUNT, {
        priorityIds: getPriorityIds(),
        excludeIds: avoidPrevious ? previous : [],
      });
      if (question.length < 2) {
        description.textContent = "並べ替えには、異なる年の出来事が2件以上必要です。出題範囲を広げてください。";
        title.focus({ preventScroll: true });
        return;
      }
      previous = question.map((event) => event.id);
      description.textContent = question.length < COUNT
        ? `この範囲では、異なる年の出来事${question.length}件を、古い順にタップ。`
        : `5つの出来事を、古い順にタップ。`;
      const selected = [];
      const availableList = element("div", null, "timeline-options");
      availableList.setAttribute("role", "group");
      availableList.setAttribute("aria-label", "出来事の候補");
      const selectedList = element("ol", null, "timeline-selection");
      selectedList.setAttribute("aria-label", "選んだ順番（古い順）");
      const controls = element("div", null, "timeline-actions");
      const selectionTitle = element("h3", "選んだ順番（古い順）");
      const optionsTitle = element("h3", "候補");
      const undo = button("ひとつ戻す", () => {
        const restored = selected.pop();
        drawSelection();
        if (restored) optionById.get(restored.id).focus({ preventScroll: true });
      });
      const check = button("答え合わせ", review, "primary");
      const optionById = new Map(question.map((event) => {
        const option = button(event.title, () => {
          if (selected.includes(event)) return;
          selected.push(event);
          drawSelection();
          const next = question.find((item) => !selected.includes(item));
          (next ? optionById.get(next.id) : check).focus({ preventScroll: true });
        }, "secondary timeline-option");
        availableList.append(option);
        return [event.id, option];
      }));
      controls.append(undo, check);
      if (onExit) controls.append(button("年号入力に戻る", onExit));
      body.append(selectionTitle, selectedList, optionsTitle, availableList, controls);

      function drawSelection() {
        selectedList.replaceChildren(...selected.map((event) => element("li", event.title)));
        for (const event of question) optionById.get(event.id).hidden = selected.includes(event);
        undo.disabled = !selected.length;
        check.disabled = selected.length !== question.length;
        status.textContent = `${selected.length} / ${question.length}件 選択済み`;
      }

      function review() {
        if (selected.length !== question.length) return;
        const correct = [...question].sort((a, b) => a.year - b.year);
        const positions = correct.filter((event, index) => event.id === selected[index].id).length;
        status.textContent = positions === correct.length
          ? "全問正解！"
          : `${correct.length}件中${positions}件の位置が正解。正しい順番を確認しよう。`;
        const heading = element("h3", "正しい順番（古い順）");
        heading.tabIndex = -1;
        const answers = element("ol", null, "review timeline-answers");
        for (const [index, event] of correct.entries()) {
          const row = element("li");
          row.append(element("strong", `${index + 1}. ${event.title}`));
          row.append(element("span", timelineYear(event.year)));
          if (event.source?.startsWith("https://")) {
            const link = element("a", "出典 ↗");
            link.href = event.source;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            row.append(link);
          }
          answers.append(row);
        }

        const reviewActions = element("div", null, "timeline-actions");
        reviewActions.append(button("次のセット", () => void start({ avoidPrevious: true }), "primary"));
        if (onExit) reviewActions.append(button("年号入力に戻る", onExit));
        body.replaceChildren(heading, answers, reviewActions);
        heading.focus({ preventScroll: true });
      }

      drawSelection();
      title.focus({ preventScroll: true });
    } catch {
      if (requestVersion !== version) return;
      description.textContent = "問題を読み込めませんでした。";
      body.append(button("もう一度試す", () => void start(), "primary"));
    }
  }

  return {
    start,
    cancel() {
      version++;
      previous = [];
      container.replaceChildren();
    },
  };
}
