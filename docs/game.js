export const ROUND_COUNT = 10;
export const TIME_LIMITS = [5, 10];
export const ROOM_CODE = /^[A-HJ-NP-Z2-9]{5}$/;
export const ANSWER = /^[1-9][0-9]{0,3}$/;

export function drawQuestions(events, count = ROUND_COUNT) {
  const pool = [...events];
  for (let index = pool.length - 1; index > 0; index--) {
    const pick = Math.floor(Math.random() * (index + 1));
    [pool[index], pool[pick]] = [pool[pick], pool[index]];
  }
  return pool.slice(0, count);
}

export function yearLabel(year) {
  return `${year < 0 ? "紀元前" : "西暦"}${Math.abs(year)}年`;
}

export function isCorrect(year, digits) {
  return String(Math.abs(year)) === digits;
}
