export const CHAPTERS = [
  "全章ミックス",
  "文明の成立と古代文明の特質",
  "中央ユーラシアと東アジア世界",
  "南アジア世界と東南アジア世界の展開",
  "西アジアと地中海周辺の国家形成",
  "イスラーム教の成立とヨーロッパ世界の形成",
  "イスラーム教の伝播と西アジアの動向",
  "ヨーロッパ世界の変容と展開",
  "東アジア世界の展開とモンゴル帝国",
  "大交易・大交流の時代",
  "アジアの諸帝国の繁栄",
  "近世ヨーロッパ世界の動向",
  "産業革命と環大西洋革命",
  "イギリスの優位と欧米国民国家の形成",
  "アジア諸地域の動揺",
  "帝国主義とアジアの民族運動",
  "第一次世界大戦と世界の変容",
  "第二次世界大戦と新しい国際秩序の形成",
  "冷戦と第三世界の台頭",
  "冷戦の終結と今日の世界"
];

export const ROUND_COUNT = 10;
export const TIME_LIMITS = [5, 10];
export const ROOM_CODE = /^[A-HJ-NP-Z2-9]{5}$/;
export const ANSWER = /^[1-9][0-9]{0,3}$/;

export function chapterLabel(chapter) {
  return chapter === 0 ? CHAPTERS[0] : `第${chapter}章　${CHAPTERS[chapter]}`;
}

export function drawQuestions(events, count = ROUND_COUNT, chapter = 0) {
  const pool = chapter === 0 ? [...events] : events.filter((event) => event.chapter === chapter);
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
