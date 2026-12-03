// Calendar days, not elapsed 24-hour periods; DST cannot move a review to the wrong day.
export function studyDay(date = new Date()) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
}

export const STUDY_KEY = "chronokey.study.v1";
const GAPS = [1, 3, 7, 14, 30];

export function readStudy(storage) {
  try {
    const raw = JSON.parse(storage.getItem(STUDY_KEY) ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter(([, r]) =>
      r && Number.isInteger(r.due) && Number.isInteger(r.level) && r.level >= 0 && r.level <= GAPS.length &&
      Number.isInteger(r.lastDay) && Number.isInteger(r.misses) && r.misses >= 0));
  } catch { return {}; }
}

export function saveStudy(storage, state) {
  try { storage.setItem(STUDY_KEY, JSON.stringify(state)); return true; }
  catch { return false; }
}

export function reviewRecord(record, recalled, day = studyDay()) {
  if (!recalled) return { level: 0, due: day + 1, lastDay: day, misses: (record?.misses ?? 0) + 1 };
  // Only the first successful recall on a different day advances an existing interval.
  if (record?.lastDay === day && record.level > 0) return record;
  const level = Math.min(GAPS.length, (record?.level ?? 0) + 1);
  return { level, due: day + GAPS[level - 1], lastDay: day, misses: record?.misses ?? 0 };
}

export function studyCounts(events, state, day = studyDay()) {
  let due = 0, fresh = 0;
  for (const event of events) {
    const record = state[event.id];
    if (!record) fresh++;
    else if (record.due <= day) due++;
  }
  return { due, fresh };
}

export function selectStudy(events, state, { day = studyDay(), limit = 10, newLimit = 5, random = Math.random } = {}) {
  const due = events.filter((e) => state[e.id]?.due <= day);
  due.sort((a, b) => state[a.id].due - state[b.id].due || state[a.id].level - state[b.id].level || state[b.id].misses - state[a.id].misses);
  const fresh = events.filter((e) => !state[e.id]);
  for (let i = fresh.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [fresh[i], fresh[j]] = [fresh[j], fresh[i]];
  }
  return [...due.slice(0, limit), ...fresh.slice(0, Math.max(0, Math.min(newLimit, limit - due.length)))];
}

// Retry only after seeing at least two other questions; don't grow a round indefinitely.
export function queueRetry(deck, index, initialCount) {
  const event = deck[index];
  if (!event || index >= initialCount || deck.length >= initialCount + 3 || deck.length - index < 3) return false;
  deck.push(event);
  return true;
}
