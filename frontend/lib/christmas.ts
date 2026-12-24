import { seoulDateKey } from "./hangul-day";

export function isChristmasSeason(date = new Date()) {
  const day = seoulDateKey(date).slice(5);
  return day === "12-24" || day === "12-25";
}
