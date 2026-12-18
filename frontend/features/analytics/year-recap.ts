export type YearRecap = {
  asOf: string;
  recentFrom: string;
  collectionFrom: number | null;
  months: [month: number, days: number, chars: number, done: number][];
  modes: [month: number, language: string, mode: string, done: number, cpmSum?: number | null, accuracySum?: number | null][];
  days: [date: string, started: number, done: number, chars: number][];
  hours: [hour: number, started: number][];
  keys: [key: string, hits: number][];
  peers: [sample: number, fewerDays: number, fewerChars: number, lowerDailyVolume?: number] | null;
};

type Translate = (ko: string, en: string) => string;
export type RecapStory = { id: string; title: string; value: string; caption: string };
export type RecapShareFact = Pick<RecapStory, "id" | "title" | "value"> & { note?: string };

export const recapOpensAt = Date.parse("2026-12-01T00:00:00+09:00");
export const recapClosesAt = Date.parse("2027-01-11T00:00:00+09:00");

export function isYearRecapAvailable(now: number) {
  return now >= recapOpensAt && now < recapClosesAt;
}
type RecapChapter = { id: string; title: string; stories: RecapStory[] };

const DAY = 86_400_000;
const dateValue = (date: string) => Date.parse(`${date}T00:00:00Z`);
const percent = (part: number, total: number) => 100 * part / total;
const LEFT_LETTERS = new Set("QWERTASDFGZXCVB");

function top<T>(items: T[], score: (item: T) => number) {
  return items.reduce<T | undefined>((best, item) => !best || score(item) > score(best) ? item : best, undefined);
}

function addCount(map: Map<string, number>, key: string, amount: number) {
  map.set(key, (map.get(key) ?? 0) + amount);
}

export function buildYearRecap(data: YearRecap, locale: string, t: Translate) {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format;
  const month = (value: number) => new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" })
    .format(Date.UTC(Math.floor(value / 100), value % 100 - 1));
  const date = (value: string) => new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" })
    .format(dateValue(value));
  const asPercent = (part: number, total: number) => `${number(percent(part, total))}%`;
  const modeName = (key: string) => {
    const [lang, mode] = key.split(":");
    const modeLabel = ({ short: t("단문", "short"), long: t("장문", "long"), word: t("단어", "words"), news: t("뉴스", "news") })[mode] ?? mode;
    return `${lang === "kor" ? t("한국어", "Korean") : t("영어", "English")} ${modeLabel}`;
  };
  const activity: RecapChapter = { id: "activity", title: t("월별 기록", "Monthly activity"), stories: [] };
  const tastes: RecapChapter = { id: "tastes", title: t("모드별 기록", "Typing modes"), stories: [] };
  const pace: RecapChapter = { id: "pace", title: t("같은 모드에서 달라진 기록", "How your typing changed"), stories: [] };
  const habits: RecapChapter = { id: "habits", title: t("타이핑 습관", "The way you type"), stories: [] };
  const community: RecapChapter = { id: "community", title: t("다른 사용자와 비교", "Compared with other typists"), stories: [] };
  const add = (chapter: RecapChapter, id: string, title: string, value: string, caption: string) =>
    chapter.stories.push({ id, title, value, caption });

  const chars = data.months.reduce((sum, row) => sum + row[2], 0);
  const activeDays = data.months.reduce((sum, row) => sum + row[1], 0);
  const best = top(data.months, (row) => row[2]);
  if (best && chars > 0) {
    add(activity, "peak-month", t("가장 많이 친 달", "Your busiest month"), month(best[0]),
      t(`집계 기간 타건의 ${asPercent(best[2], chars)}를 이달에 쳤어요.`, `${asPercent(best[2], chars)} of your recorded typing happened this month.`));
  }
  const activeMonths = data.months.filter((row) => row[1] > 0);
  if (activeMonths.length >= 2) {
    const [first, last] = [activeMonths[0], activeMonths.at(-1)!];
    add(activity, "season", t("타이핑한 기간", "Months you typed"),
      `${month(first[0])} → ${month(last[0])}`,
      t(`${activeMonths.length}개월에 걸쳐 ${number(activeDays)}일 타이핑했어요.`, `You typed on ${number(activeDays)} days across ${activeMonths.length} months.`));
  }

  const modeCounts = new Map<string, number>();
  const modeByMonth = new Map<number, Map<string, number>>();
  for (const [id, language, mode, done] of data.modes) {
    const key = `${language}:${mode}`;
    addCount(modeCounts, key, done);
    const monthly = modeByMonth.get(id) ?? new Map<string, number>();
    addCount(monthly, key, done);
    modeByMonth.set(id, monthly);
  }
  const completions = Array.from(modeCounts.values()).reduce((sum, count) => sum + count, 0);
  const favorite = top([...modeCounts], (row) => row[1]);
  if (favorite && completions > 0) {
    add(tastes, "favorite", t("가장 많이 완주한 모드", "Most-finished mode"), modeName(favorite[0]),
      t(`완주 ${number(favorite[1])}회. 내 전체 완주의 ${asPercent(favorite[1], completions)}였어요.`, `${number(favorite[1])} finishes, or ${asPercent(favorite[1], completions)} of all yours.`));
  }
  const meaningfulMonths = [...modeByMonth].filter(([, modes]) => [...modes.values()].reduce((a, b) => a + b, 0) >= 20);
  const firstMonth = meaningfulMonths[0];
  const latestMonth = meaningfulMonths.at(-1);
  const earlyFavorite = firstMonth && top([...firstMonth[1]], (row) => row[1]);
  const lateFavorite = latestMonth && top([...latestMonth[1]], (row) => row[1]);
  if (firstMonth && latestMonth && earlyFavorite && lateFavorite && earlyFavorite[0] !== lateFavorite[0]) {
    add(tastes, "taste-shift", t("주로 치던 모드의 변화", "Change in your top mode"), `${modeName(earlyFavorite[0])} → ${modeName(lateFavorite[0])}`,
      t(`${month(firstMonth[0])}와 ${month(latestMonth[0])}에 각각 가장 자주 완주한 모드예요.`, `Your most-finished mode in ${month(firstMonth[0])} and ${month(latestMonth[0])}.`));
  } else if (favorite && meaningfulMonths.length >= 2) {
    const favoredMonths = meaningfulMonths.filter(([, modes]) => top([...modes], (row) => row[1])?.[0] === favorite[0]).length;
    if (favoredMonths >= 2) add(tastes, "loyalty", t("같은 모드가 1위였던 달", "Months with the same top mode"),
      t(`${favoredMonths}개월`, `${favoredMonths} months`),
      t(`20회 이상 완주한 달 중 ${favoredMonths}개월은 ${modeName(favorite[0])} 모드가 1위였어요.`, `${modeName(favorite[0])} led in ${favoredMonths} months with at least 20 finishes.`));
  }
  const english = [...modeCounts].filter(([key]) => key.startsWith("eng:")).reduce((sum, [, count]) => sum + count, 0);
  if (english > 0 && english < completions) {
    add(tastes, "bilingual", t("영어 완주 비중", "Share of English finishes"), asPercent(english, completions),
      t(`한국어 ${number(completions - english)}회, 영어 ${number(english)}회였어요.`, `${number(completions - english)} Korean finishes and ${number(english)} English finishes.`));
  }
  const news = (modeCounts.get("kor:news") ?? 0) + (modeCounts.get("eng:news") ?? 0);
  if (news > 0) add(tastes, "news", t("뉴스 완주", "News finishes"), t(`${number(news)}회`, number(news)),
    t(`뉴스 모드 완주가 전체의 ${asPercent(news, completions)}였어요.`, `News made up ${asPercent(news, completions)} of your finishes.`));

  const comparable = new Map<string, { month: number; cpm: number; accuracy: number; count: number }[]>();
  for (const [id, language, mode, done, cpm, accuracy] of data.modes) {
    if (done < 30 || !cpm || !accuracy) continue;
    const key = `${language}:${mode}`;
    const months = comparable.get(key) ?? [];
    months.push({ month: id, cpm: cpm / done, accuracy: accuracy / done, count: done });
    comparable.set(key, months);
  }
  const comparableMode = top([...comparable].filter(([, months]) => months.length >= 2),
    ([key]) => modeCounts.get(key) ?? 0);
  const comparison = comparableMode && {
    mode: modeName(comparableMode[0]),
    first: comparableMode[1][0],
    last: comparableMode[1][comparableMode[1].length - 1],
  };
  if (comparison) {
    const { mode, first, last } = comparison;
    add(pace, "pace-change", t("완주 평균 타속", "Average speed on finishes"),
      `${number(first.cpm)} → ${number(last.cpm)} CPM`,
      t(`${mode} · ${month(first.month)} ${number(first.count)}회, ${month(last.month)} ${number(last.count)}회 완주 기준.`,
        `${mode} · ${number(first.count)} finishes in ${month(first.month)}, ${number(last.count)} in ${month(last.month)}.`));
    add(pace, "accuracy-change", t("완주 평균 정확도", "Average accuracy on finishes"),
      `${number(first.accuracy)}% → ${number(last.accuracy)}%`,
      t("같은 모드의 두 달을 비교했어요.", "Across the same mode and months."));
  }

  const starts = data.hours.reduce((sum, row) => sum + row[1], 0);
  const peakHour = top(data.hours, (row) => row[1]);
  const hourText = (hour: number) => `${String(hour).padStart(2, "0")}:00`;
  if (peakHour && starts >= 20) {
    add(habits, "peak-hour", t("가장 많이 시작한 시간", "Busiest hour"),
      `${hourText(peakHour[0])}–${hourText(peakHour[0] + 1)}`,
      t(`한국 시간 기준, 시작 기록의 ${asPercent(peakHour[1], starts)}가 이 시간에 모였어요.`, `${asPercent(peakHour[1], starts)} of your starts fell in this hour, Korea time.`));
  }
  const late = data.hours.filter(([hour]) => hour >= 22 || hour < 2).reduce((sum, row) => sum + row[1], 0);
  if (late > 0 && starts >= 20) add(habits, "late-night", t("심야 타이핑", "Late-night typing"), asPercent(late, starts),
    t("밤 10시부터 새벽 2시 전까지 시작한 비중이에요.", "Your share of starts between 10 p.m. and 2 a.m., Korea time."));
  const finishedDays = data.days.filter((row) => row[2] > 0);
  const weekend = finishedDays.filter(([day]) => [0, 6].includes(new Date(dateValue(day)).getUTCDay()));
  const weekdayCount = finishedDays.length - weekend.length;
  if (weekend.length >= 2 && weekdayCount >= 2) {
    const weekendDone = weekend.reduce((sum, row) => sum + row[2], 0);
    const allDone = finishedDays.reduce((sum, row) => sum + row[2], 0);
    const weekendAverage = weekendDone / weekend.length;
    const weekdayAverage = (allDone - weekendDone) / weekdayCount;
    add(habits, "weekend", t("평일과 주말 하루 평균", "Weekday vs. weekend"),
      t(`평일 ${number(weekdayAverage)} · 주말 ${number(weekendAverage)}`, `Weekday ${number(weekdayAverage)} · weekend ${number(weekendAverage)}`),
      t("완주한 날 하루 평균 횟수예요.", "Average finishes per day on days you finished something."));
  }
  const bestDay = top(data.days, (row) => row[3]);
  if (bestDay && bestDay[3] > 0) add(habits, "peak-day", t("가장 많이 친 날", "Your biggest typing day"),
    t(`${number(bestDay[3])}타`, `${number(bestDay[3])} chars`),
    t(`${date(bestDay[0])}에 남긴 타건이에요.`, `Recorded on ${date(bestDay[0])}.`));
  const typingDays = data.days.map((row) => row[3]).filter((count) => count > 0).sort((a, b) => a - b);
  if (typingDays.length >= 10) {
    const middle = Math.floor(typingDays.length / 2);
    const typical = (typingDays[middle] + typingDays[Math.ceil(typingDays.length / 2) - 1]) / 2;
    const busiestThree = typingDays.slice(-3).reduce((sum, count) => sum + count, 0);
    const recentTyped = typingDays.reduce((sum, count) => sum + count, 0);
    const peakMultiple = typingDays[typingDays.length - 1] / typical;
    add(habits, "typical-day", t("보통 치던 날과 가장 많이 친 날", "Typical day vs. busiest day"),
      t(`${number(peakMultiple)}배`, `${number(peakMultiple)}×`),
      t(`타건 기록이 있는 날의 중앙값은 ${number(typical)}타예요.`,
        `Your busiest day had this many times your typical day's ${number(typical)} characters (median).`));
    add(habits, "three-days", t("가장 많이 친 3일의 비중", "Share from your busiest three days"),
      asPercent(busiestThree, recentTyped),
      t(`일별 집계 기간 타건 중 ${number(busiestThree)}타를 사흘에 쳤어요.`, `${number(busiestThree)} characters across those three days in the daily reporting period.`));
  }
  const gaps = data.days.slice(1).map(([day], index) => ({ day, gap: (dateValue(day) - dateValue(data.days[index][0])) / DAY - 1 }));
  const longestGap = top(gaps, (entry) => entry.gap);
  if (longestGap && longestGap.gap >= 3) add(habits, "comeback", t("가장 오래 쉰 기간", "Longest break"),
    t(`${longestGap.gap}일 쉬고`, `${longestGap.gap} days away`),
    t(`${date(longestGap.day)}에 다시 타이핑했어요.`, `You came back to type on ${date(longestGap.day)}.`));
  let streak = 0;
  let currentStreak = 0;
  let previous = -Infinity;
  for (const [day] of data.days) {
    const current = dateValue(day);
    currentStreak = current - previous === DAY ? currentStreak + 1 : 1;
    streak = Math.max(streak, currentStreak);
    previous = current;
  }
  if (streak >= 2) add(habits, "streak", t("최장 연속 활동", "Longest streak"),
    t(`${streak}일 연속`, `${streak} days in a row`), t("", ""));
  const topLetter = top(data.keys.filter(([key]) => /^Key[A-Z]$/.test(key)), (row) => row[1]);
  if (topLetter) add(habits, "top-key", t("가장 많이 누른 글자 키", "Most-used letter key"), topLetter[0].slice(3),
    t(`물리 키 위치 기준 ${number(topLetter[1])}번 눌렀어요.`, `${number(topLetter[1])} presses by physical key position.`));
  const space = data.keys.find(([key]) => key === "Space");
  const keyTotal = data.keys.reduce((sum, row) => sum + row[1], 0);
  if (space) add(habits, "space", t("스페이스바 입력 비중", "Share of spacebar presses"), asPercent(space[1], keyTotal),
    t(`기록한 키 입력 중 ${number(space[1])}번이 스페이스바였어요.`, `Space accounted for ${number(space[1])} tracked key presses.`));
  const letterKeys = data.keys.filter(([key]) => /^Key[A-Z]$/.test(key));
  const letterTotal = letterKeys.reduce((sum, [, count]) => sum + count, 0);
  if (letterTotal >= 100) {
    const left = letterKeys.filter(([key]) => LEFT_LETTERS.has(key.slice(3))).reduce((sum, [, count]) => sum + count, 0);
    add(habits, "key-sides", t("왼쪽과 오른쪽 글자 키", "Left vs. right letter keys"),
      `${asPercent(left, letterTotal)} : ${asPercent(letterTotal - left, letterTotal)}`,
      t("표준 QWERTY에서 왼손·오른손에 해당하는 글자 키 위치로 나눴어요.", "Based on standard left- and right-hand letter positions on QWERTY."));
  }

  if (data.peers) {
    const [sample, fewerDays, fewerChars, lowerDailyVolume] = data.peers;
    add(community, "attendance-position", t("활동일 비교", "Days active"),
      asPercent(fewerDays, sample - 1),
      t(`20회 이상 완주한 다른 사용자 ${number(sample - 1)}명 중 내 활동일보다 적은 비율이에요.`, `The share of ${number(sample - 1)} other typists with 20+ finishes who typed on fewer days.`));
    add(community, "volume-position", t("타건량 비교", "Typing volume"),
      asPercent(fewerChars, sample - 1),
      t(`20회 이상 완주한 다른 사용자 ${number(sample - 1)}명 중 내 타건 수보다 적은 비율이에요.`, `The share of ${number(sample - 1)} other typists with 20+ finishes who typed fewer characters.`));
    if (lowerDailyVolume !== undefined && activeDays > 0) add(community, "daily-position", t("활동일 하루 평균 타건 비교", "Characters per active day"),
      asPercent(lowerDailyVolume, sample - 1),
      t(`같은 비교 집단에서 내 하루 평균 ${number(chars / activeDays)}타보다 적은 비율이에요.`,
        `The share of the same group who averaged fewer than your ${number(chars / activeDays)} characters per active day.`));
  }
  return { chapters: [activity, tastes, pace, habits, community].filter((chapter) => chapter.stories.length), chars, activeDays, comparison };
}

export function buildRecapShare(data: YearRecap, recap: ReturnType<typeof buildYearRecap>, locale: string, t: Translate) {
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format;
  const found = new Map(recap.chapters.flatMap((chapter) => chapter.stories).map((story) => [story.id, story]));
  const total = { id: "chars", title: t("총 타건", "Characters typed"), value: format(recap.chars) };
  const recent = `${data.recentFrom.replaceAll("-", ".")} – ${data.asOf.replaceAll("-", ".")}`;
  const finishes = data.months.reduce((sum, row) => sum + row[3], 0);
  const facts: RecapShareFact[] = [
    { id: "done", title: t("완주", "Finishes"), value: t(`${format(finishes)}회`, format(finishes)) },
    { id: "days", title: t("활동일", "Active days"), value: t(`${format(recap.activeDays)}일`, format(recap.activeDays)) },
  ];
  for (const id of ["favorite", "peak-month", "pace-change", "streak", "top-key", "news", "three-days"]) {
    const story = found.get(id);
    if (!story) continue;
    const note = id === "pace-change" ? recap.comparison?.mode
      : id === "streak" || id === "top-key" || id === "three-days" ? recent : undefined;
    facts.push({ id, title: story.title, value: story.value, note });
    if (facts.length === 6) break;
  }
  const notable = found.get("taste-shift") ?? (facts.length < 6 ? found.get("loyalty") : undefined);
  return { total, facts, notable };
}
