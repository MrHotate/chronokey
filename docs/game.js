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
  return `${eraLabel(year < 0 ? "bce" : "ce")}${Math.abs(year)}年`;
}

export function eraLabel(era) {
  return era === "bce" ? "紀元前" : "紀元後";
}

export function isCorrect(year, digits, era) {
  return era === (year < 0 ? "bce" : "ce") && String(Math.abs(year)) === digits;
}
