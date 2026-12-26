import { seoulDateKey } from "./hangul-day";

export function christmasEndDay(date = new Date()) {
  return seoulDateKey(date).startsWith("2026-") ? 27 : 25;
}

export function isChristmasSeason(date = new Date()) {
  const day = seoulDateKey(date).slice(5);
  return day >= "12-24" && day <= `12-${christmasEndDay(date)}`;
}
