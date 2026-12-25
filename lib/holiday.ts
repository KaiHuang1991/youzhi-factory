import { shanghaiDay } from "./format";

export type HolidayId =
  | "newyear"
  | "laba"
  | "chuxi"
  | "spring"
  | "yuanxiao"
  | "valentine"
  | "qingming"
  | "easter"
  | "duanwu"
  | "qixi"
  | "midautumn"
  | "chongyang"
  | "halloween"
  | "thanksgiving"
  | "dongzhi"
  | "christmas";

export type HolidayMotif = "snow" | "spark" | "lantern" | "heart" | "leaf" | "petal" | "moon" | "pumpkin";

export interface HolidayTheme {
  id: HolidayId;
  title: string;
  greeting: string;
  mark: string;
  motif: HolidayMotif;
  /** 同一天碰上的其他节日 */
  also: string[];
}

interface HolidayDef {
  id: HolidayId;
  title: string;
  greeting: string;
  mark: string;
  motif: HolidayMotif;
  priority: number;
}

const DEFS: Record<HolidayId, HolidayDef> = {
  spring: { id: "spring", title: "春节", greeting: "新春快乐", mark: "🧧", motif: "lantern", priority: 1 },
  chuxi: { id: "chuxi", title: "除夕", greeting: "除夕快乐", mark: "🧨", motif: "lantern", priority: 2 },
  yuanxiao: { id: "yuanxiao", title: "元宵节", greeting: "元宵快乐", mark: "🏮", motif: "lantern", priority: 3 },
  qingming: { id: "qingming", title: "清明节", greeting: "清明安康", mark: "🌿", motif: "leaf", priority: 4 },
  duanwu: { id: "duanwu", title: "端午节", greeting: "端午安康", mark: "🐉", motif: "leaf", priority: 5 },
  qixi: { id: "qixi", title: "七夕节", greeting: "七夕快乐", mark: "✨", motif: "spark", priority: 6 },
  midautumn: { id: "midautumn", title: "中秋节", greeting: "中秋快乐", mark: "🥮", motif: "moon", priority: 7 },
  chongyang: { id: "chongyang", title: "重阳节", greeting: "重阳安康", mark: "🌼", motif: "petal", priority: 8 },
  dongzhi: { id: "dongzhi", title: "冬至", greeting: "冬至快乐", mark: "🥟", motif: "snow", priority: 9 },
  laba: { id: "laba", title: "腊八节", greeting: "腊八快乐", mark: "🥣", motif: "spark", priority: 10 },
  christmas: { id: "christmas", title: "圣诞节", greeting: "圣诞快乐", mark: "🎄", motif: "snow", priority: 11 },
  newyear: { id: "newyear", title: "元旦", greeting: "元旦快乐", mark: "🎆", motif: "spark", priority: 12 },
  easter: { id: "easter", title: "复活节", greeting: "复活节快乐", mark: "🥚", motif: "petal", priority: 13 },
  valentine: { id: "valentine", title: "情人节", greeting: "情人节快乐", mark: "💝", motif: "heart", priority: 14 },
  halloween: { id: "halloween", title: "万圣节", greeting: "万圣节快乐", mark: "🎃", motif: "pumpkin", priority: 15 },
  thanksgiving: { id: "thanksgiving", title: "感恩节", greeting: "感恩节快乐", mark: "🍂", motif: "leaf", priority: 16 },
};

/** 清明、冬至按公布日期。表外年份不展示，避免算错日子。 */
const QINGMING: Record<number, string> = {
  2024: "04-04",
  2025: "04-04",
  2026: "04-05",
  2027: "04-05",
  2028: "04-04",
  2029: "04-04",
  2030: "04-05",
  2031: "04-05",
  2032: "04-04",
  2033: "04-04",
  2034: "04-05",
  2035: "04-05",
};

const DONGZHI: Record<number, string> = {
  2024: "12-21",
  2025: "12-21",
  2026: "12-22",
  2027: "12-22",
  2028: "12-21",
  2029: "12-21",
  2030: "12-22",
  2031: "12-22",
  2032: "12-21",
  2033: "12-21",
  2034: "12-22",
  2035: "12-22",
};

const lunarFormat = new Intl.DateTimeFormat("en-u-ca-chinese", {
  timeZone: "Asia/Shanghai",
  month: "numeric",
  day: "numeric",
});

function lunarOf(day: string) {
  const parts = lunarFormat.formatToParts(new Date(`${day}T12:00:00+08:00`));
  const month = parts.find((part) => part.type === "month")?.value || "";
  const date = Number(parts.find((part) => part.type === "day")?.value || 0);
  return { month, day: date, leap: month.endsWith("bis") };
}

function shiftDay(day: string, delta: number) {
  const date = new Date(`${day}T12:00:00+08:00`);
  date.setUTCDate(date.getUTCDate() + delta);
  return shanghaiDay(date);
}

function easterSunday(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const date = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
}

function thanksgivingDay(year: number) {
  const weekday = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const firstThursday = 1 + ((4 - weekday + 7) % 7);
  return `${year}-11-${String(firstThursday + 21).padStart(2, "0")}`;
}

function hitsOn(day: string): HolidayId[] {
  const year = Number(day.slice(0, 4));
  const md = day.slice(5);
  const lunar = lunarOf(day);
  const hits: HolidayId[] = [];
  if (md === "01-01") hits.push("newyear");
  if (md === "02-14") hits.push("valentine");
  if (md === "10-31") hits.push("halloween");
  if (md === "12-24" || md === "12-25" || md === "12-26") hits.push("christmas");
  if (QINGMING[year] === md) hits.push("qingming");
  if (DONGZHI[year] === md) hits.push("dongzhi");
  if (easterSunday(year) === day) hits.push("easter");
  if (thanksgivingDay(year) === day) hits.push("thanksgiving");
  if (!lunar.leap && lunar.month === "12" && lunar.day === 8) hits.push("laba");
  if (!lunar.leap && lunar.month === "1" && lunar.day >= 1 && lunar.day <= 3) hits.push("spring");
  if (!lunar.leap && lunar.month === "1" && lunar.day === 15) hits.push("yuanxiao");
  if (!lunar.leap && lunar.month === "5" && lunar.day === 5) hits.push("duanwu");
  if (!lunar.leap && lunar.month === "7" && lunar.day === 7) hits.push("qixi");
  if (!lunar.leap && lunar.month === "8" && lunar.day === 15) hits.push("midautumn");
  if (!lunar.leap && lunar.month === "9" && lunar.day === 9) hits.push("chongyang");
  const tomorrow = lunarOf(shiftDay(day, 1));
  if (!tomorrow.leap && tomorrow.month === "1" && tomorrow.day === 1) hits.push("chuxi");
  return hits;
}

/** 按上海日期判断当天节日。同一天有多个节日时，传统节日优先，并在祝福里一并写出。 */
export function holidayOn(day: string): HolidayTheme | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const hits = hitsOn(day).sort((a, b) => DEFS[a].priority - DEFS[b].priority);
  if (!hits.length) return null;
  const primary = DEFS[hits[0]];
  return {
    id: primary.id,
    title: primary.title,
    greeting: primary.greeting,
    mark: primary.mark,
    motif: primary.motif,
    also: hits.slice(1).map((id) => DEFS[id].title),
  };
}

export function shanghaiHoliday(d = new Date()) {
  return holidayOn(shanghaiDay(d));
}

export function validThemeChoice(choice: string) {
  return choice === "auto" || choice === "plain" || Boolean(holidayTheme(choice));
}

export function resolveTheme(choice: string): HolidayTheme | null {
  if (choice === "plain") return null;
  if (choice !== "auto") return holidayTheme(choice);
  return shanghaiHoliday();
}

export const HOLIDAY_ORDER: HolidayId[] = [
  "newyear",
  "laba",
  "chuxi",
  "spring",
  "yuanxiao",
  "valentine",
  "qingming",
  "easter",
  "duanwu",
  "qixi",
  "midautumn",
  "chongyang",
  "halloween",
  "thanksgiving",
  "dongzhi",
  "christmas",
];

export function holidayTheme(id: string): HolidayTheme | null {
  const def = DEFS[id as HolidayId];
  if (!def) return null;
  return { id: def.id, title: def.title, greeting: def.greeting, mark: def.mark, motif: def.motif, also: [] };
}

export function holidayCatalog() {
  return HOLIDAY_ORDER.map((id) => holidayTheme(id)!);
}

export function holidayLine(holiday: HolidayTheme) {
  const also = holiday.also.length ? `，也是${holiday.also.join("、")}` : "";
  return `今天是${holiday.title}${also}，佑智母婴祝大家节日愉快`;
}
