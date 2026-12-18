"use client";

import { ArrowLeft, ArrowRight, Download, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useAuthProfile } from "@/components/auth/auth-profile-provider";
import { LogoMark } from "@/components/brand/logo-mark";
import { buildRecapShare, buildYearRecap, isYearRecapAvailable, recapClosesAt, recapOpensAt, type YearRecap } from "@/features/analytics/year-recap";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useUiLanguage } from "@/lib/ui-language";
import styles from "./typing-year-recap.module.css";

const responses = new Map<string, { expires: number; data: YearRecap }>();
const pending = new Map<string, Promise<YearRecap | null>>();
const viewedInMemory = new Set<string>();
const viewedEvent = "typenews:year-recap-viewed";

function viewedKey(account: string) {
  return `typenews:recap-viewed:2026:${account}`;
}

function hasViewedRecap(account: string | null) {
  if (account === null) return false;
  if (viewedInMemory.has(account)) return true;
  try {
    return window.localStorage.getItem(viewedKey(account)) === "1";
  } catch {
    return false;
  }
}

function subscribeToRecapViews(notify: () => void) {
  window.addEventListener(viewedEvent, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(viewedEvent, notify);
    window.removeEventListener("storage", notify);
  };
}

function loadRecap(account: string) {
  const cached = responses.get(account);
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached.data);
  const active = pending.get(account);
  if (active) return active;
  const request = (async () => {
    const client = getSupabaseClient();
    if (!client) throw new Error("Missing Supabase client");
    const { data } = await client.auth.getSession();
    if (data.session?.user.id !== account) throw new Error("Session changed");
    const result = await client.rpc("get_my_typing_year_recap")
      .setHeader("Authorization", `Bearer ${data.session.access_token}`);
    if (result.error) throw result.error;
    const recap = result.data as YearRecap | null;
    if (recap) responses.set(account, { expires: Date.now() + 15 * 60_000, data: recap });
    return recap;
  })().finally(() => pending.delete(account));
  pending.set(account, request);
  return request;
}

async function downloadCard(headline: string, period: string, share: ReturnType<typeof buildRecapShare>) {
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  const rows = Math.ceil(share.facts.length / 2);
  canvas.width = 1080;
  canvas.height = 558 + rows * 150 + (share.notable ? 142 : 0);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Missing canvas");
  const ctx = context;
  const height = canvas.height;
  const ink = "#2c2334";
  const muted = "#605367";
  const accent = "#6f496e";
  const wash = ctx.createLinearGradient(0, 0, 1080, height);
  wash.addColorStop(0, "#f1eafa");
  wash.addColorStop(0.55, "#f7eef5");
  wash.addColorStop(1, "#f9e3d6");
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, 1080, height);

  function text(value: string, x: number, y: number, width: number, size: number, color: string, display = false) {
    const font = display ? '700 SIZEpx "Gowun Batang", Georgia, serif' : "500 SIZEpx system-ui, sans-serif";
    ctx.font = font.replace("SIZE", String(size));
    const measured = ctx.measureText(value).width;
    if (measured > width) {
      const fit = Math.max(Math.floor(size * width / measured), Math.floor(size * .64));
      ctx.font = font.replace("SIZE", String(fit));
    }
    ctx.fillStyle = color;
    ctx.fillText(value, x, y, width);
  }

  ctx.strokeStyle = "#ffffffcf";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(32, 32, 1016, height - 64, 39);
  ctx.stroke();
  text("TypeNews", 80, 106, 440, 32, accent, true);
  text(headline, 80, 201, 920, 68, ink, true);
  text(period, 80, 251, 920, 28, muted);

  ctx.fillStyle = "#ffffff88";
  ctx.beginPath();
  ctx.roundRect(76, 284, 928, 175, 25);
  ctx.fill();
  text(share.total.title, 103, 333, 870, 26, muted);
  text(share.total.value, 103, 427, 870, 90, accent, true);

  for (const [index, fact] of share.facts.entries()) {
    const x = 80 + (index % 2) * 478;
    const y = 488 + Math.floor(index / 2) * 150;
    ctx.fillStyle = "#cdbdca";
    ctx.fillRect(x, y, 440, 1);
    text(fact.title, x, y + 34, 440, 25, muted);
    text(fact.value, x, y + 86, 440, 43, ink, true);
    if (fact.note) text(fact.note, x, y + 118, 440, 21, muted);
  }

  if (share.notable) {
    const y = 480 + rows * 150;
    ctx.fillStyle = "#e7d7e7";
    ctx.beginPath();
    ctx.roundRect(76, y, 928, 122, 23);
    ctx.fill();
    text(share.notable.title, 102, y + 40, 872, 25, muted);
    text(share.notable.value, 102, y + 91, 872, 44, ink, true);
  }
  text("typenews.kr", 80, height - 51, 550, 24, accent);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Missing image");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "typenews-2026.png";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function YearRecapEntry({ placement = "home" }: { placement?: "home" | "analytics" }) {
  const { userId } = useAuthProfile();
  const { t } = useUiLanguage();
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const viewed = useSyncExternalStore(subscribeToRecapViews, () => hasViewedRecap(userId), () => false);
  const markViewed = useCallback(() => {
    if (!userId || hasViewedRecap(userId)) return;
    viewedInMemory.add(userId);
    try {
      window.localStorage.setItem(viewedKey(userId), "1");
    } catch {
      // The launcher can still stay hidden in this session if storage is unavailable.
    }
    window.dispatchEvent(new Event(viewedEvent));
  }, [userId]);
  const [available, setAvailable] = useState(() => isYearRecapAvailable(Date.now()));
  useEffect(() => {
    let timer: number;
    const sync = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      setAvailable(isYearRecapAvailable(now));
      const boundary = now < recapOpensAt ? recapOpensAt : recapClosesAt;
      if (now < boundary) timer = window.setTimeout(sync, Math.min(boundary - now, 2_000_000_000));
    };
    timer = window.setTimeout(sync, 0);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  const home = placement === "home";
  if (!userId || !available || (home && viewed && !open)) return null;

  const label = home ? t("올해의 타건 결산", "Your 2026 recap")
    : viewed ? t("2026 타건 결산 다시 보기", "Revisit your 2026 recap")
      : t("2026 타건 결산 보기", "View your 2026 recap");

  return (
    <>
      <button className={home ? styles.entry : `chip-pill ${styles.analyticsEntry}`} type="button" aria-haspopup="dialog" onClick={() => {
        dialog.current?.showModal();
        setOpen(true);
      }}>
        {home ? <span className={styles.entryYear} aria-hidden="true">26</span> : null}
        {label}
        <ArrowRight size={17} aria-hidden="true" />
      </button>
      <dialog className={styles.dialog} ref={dialog} aria-labelledby={titleId} data-year-recap
        onClose={() => setOpen(false)} onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}>
        <div className={styles.frame}>
          <h2 className={styles.visuallyHidden} id={titleId}>{t("2026 내 타건 결산", "My 2026 typing recap")}</h2>
          <button type="button" className={styles.close} autoFocus aria-label={t("결산 닫기", "Close recap")}
            onClick={() => dialog.current?.close()}><X size={22} aria-hidden="true" /></button>
          {open ? <TypingYearRecap key={userId} account={userId} onViewed={markViewed} /> : null}
        </div>
      </dialog>
    </>
  );
}

function TypingYearRecap({ account, onViewed }: { account: string; onViewed: () => void }) {
  const { t } = useUiLanguage();
  const [result, setResult] = useState<{ data: YearRecap | null } | { error: true }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void loadRecap(account).then(
      (data) => { if (active) setResult({ data }); },
      () => { if (active) setResult({ error: true }); },
    );
    return () => { active = false; };
  }, [account, attempt]);

  if (!result) return <p className={styles.state} role="status">{t("결산을 불러오는 중…", "Loading your recap…")}</p>;
  if ("error" in result) return (
    <div className={styles.state} role="status">
      <p>{t("결산을 불러오지 못했어요.", "Your recap could not be loaded.")}</p>
      <button className={styles.action} type="button" onClick={() => { setResult(undefined); setAttempt(attempt + 1); }}>{t("다시 불러오기", "Try again")}</button>
    </div>
  );
  if (!result.data?.months.length) return <p className={styles.state}>{t("집계 기간에 남긴 타이핑 기록이 없어요.", "There are no typing records for you in this period.")}</p>;
  return <RecapDeck data={result.data} onViewed={onViewed} />;
}

function RecapDeck({ data, onViewed }: { data: YearRecap; onViewed: () => void }) {
  const { locale, t } = useUiLanguage();
  const [{ index, direction }, setPage] = useState({ index: 0, direction: "forward" });
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const slide = useRef<HTMLElement>(null);
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = 0;
    slide.current?.focus({ preventScroll: true });
  }, [index]);
  const recap = buildYearRecap(data, locale, t);
  const { chapters, chars, comparison } = recap;
  const fmt = new Intl.NumberFormat(locale).format;
  const headline = t("2026 내 타건 결산", "My 2026 typing recap");
  const firstMonth = data.collectionFrom ? String(data.collectionFrom) : null;
  const start = firstMonth ? firstMonth.slice(0, 4) + "." + firstMonth.slice(4) : "2026";
  const end = data.asOf.replaceAll("-", ".");
  const period = start + " – " + end;
  const recentPeriod = data.recentFrom.replaceAll("-", ".") + " – " + end;
  const habitPages = [
    { id: "habits-0", title: t("타이핑 시간대", "Typing hours"), ids: ["peak-hour", "late-night", "weekend"] },
    { id: "habits-1", title: t("타이핑한 날", "Days you typed"), ids: ["peak-day", "comeback", "streak"] },
    { id: "habits-3", title: t("몰아서 친 날", "Your busiest days"), ids: ["typical-day", "three-days"] },
    { id: "habits-2", title: t("키별 입력 기록", "Keystrokes by key"), ids: ["top-key", "space", "key-sides"] },
  ];
  const cards = chapters.flatMap((chapter) => {
    if (chapter.id === "habits") {
      return habitPages.flatMap(({ id, title, ids }) => {
        const items = chapter.stories.filter((story) => ids.includes(story.id));
        return items.length ? [{ id, theme: "habits", title, stories: items }] : [];
      });
    }
    return [{ ...chapter, theme: chapter.id }];
  });
  const last = cards.length + 1;
  const cover = index === 0;
  const ending = index === last;
  useEffect(() => {
    if (ending) onViewed();
  }, [ending, onViewed]);
  const share = ending ? buildRecapShare(data, recap, locale, t) : null;
  const card = cards[index - 1];
  const title = cover ? headline : ending ? t("공유용 요약", "Share your recap") : card.title;
  const theme = cover || ending ? "cover" : card.theme;
  const dateRange = theme === "habits" ? recentPeriod : period;
  const move = (delta: number) => setPage((current) => {
    const next = Math.min(last, Math.max(0, current.index + delta));
    return next === current.index ? current : { index: next, direction: delta > 0 ? "forward" : "backward" };
  });

  return (
    <div className={styles.deck} data-theme={theme} onKeyDown={(event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      event.stopPropagation();
      move(event.key === "ArrowRight" ? 1 : -1);
    }}>
      <div className={styles.top}>
        <div className={styles.progress} aria-hidden="true">
          {Array.from({ length: last + 1 }, (_, step) => <span className={styles.segment} key={step} data-status={step === index ? "current" : step < index ? "past" : "future"} />)}
        </div>
        <LogoMark className={styles.brand} />
      </div>

      <div className={styles.viewport} ref={viewport} onTouchStart={(event) => {
        const finger = event.touches[0];
        if (event.touches.length === 1) touchStart.current = { x: finger.clientX, y: finger.clientY };
      }} onTouchEnd={(event) => {
        const from = touchStart.current;
        touchStart.current = null;
        if (!from) return;
        const finger = event.changedTouches[0];
        const distance = finger.clientX - from.x;
        if (Math.abs(distance) >= 55 && Math.abs(distance) > Math.abs(finger.clientY - from.y) * 1.4) move(distance < 0 ? 1 : -1);
      }} onTouchCancel={() => { touchStart.current = null; }}>
        <article className={styles.slide} data-page={cover ? "cover" : ending ? "ending" : card.id} data-direction={direction}
          key={index} ref={slide} tabIndex={-1} aria-label={title}>
          {cover ? (
            <div className={styles.cover}>
              <div className={styles.coverType}>
                <div className={styles.period}>{dateRange} KST</div>
                <h3 aria-label={title}><span>2026</span>{t("내 타건 결산", "My typing recap")}</h3>
                <div className={styles.coverFact}><strong>{fmt(chars)}</strong><span>{t("총 타건", "Characters typed")}</span></div>
                <button className={styles.action} type="button" onClick={() => move(1)}>{t("결산 시작", "Start recap")} <ArrowRight size={18} aria-hidden="true" /></button>
              </div>
              <div className={styles.plate} aria-hidden="true">
                <div className={styles.artStage}>
                  <span className={styles.keycap}>2</span>
                  <span className={styles.keycap}>6</span>
                  <span className={styles.spacebar} />
                </div>
              </div>
            </div>
          ) : share ? (
            <div className={styles.cover}>
              <div className={styles.coverType}>
                <div className={styles.period}>{dateRange} KST</div>
                <h3>{title}</h3>
                  <button className={styles.action} type="button" disabled={exporting} onClick={() => {
                    setExporting(true);
                    setExportFailed(false);
                    void downloadCard(headline, period + " KST", share).catch(() => setExportFailed(true)).finally(() => setExporting(false));
                  }}><Download size={17} aria-hidden="true" /> {t("공유 이미지 저장", "Save share image")}</button>
                  {exportFailed ? <p role="status">{t("이미지를 저장하지 못했어요.", "The image could not be saved.")}</p> : null}
                <p className={styles.revisit}>{t("헤더의 통계 버튼을 누르면 결산을 다시 볼 수 있습니다.", "Open Analytics in the header to see your recap again.")}</p>
              </div>
              <div className={styles.ticket}>
                <div className={styles.ticketHead}><span>TypeNews</span><strong>2026</strong></div>
                <div className={styles.ticketTotal}><span>{share.total.title}</span><strong>{share.total.value}</strong></div>
                <dl className={styles.summary}>
                  {share.facts.map((fact) => (
                    <div key={fact.id}><dt>{fact.title}</dt><dd>{fact.value}{fact.note ? <span>{fact.note}</span> : null}</dd></div>
                  ))}
                </dl>
                {share.notable ? <div className={styles.ticketNotable}><span>{share.notable.title}</span><strong>{share.notable.value}</strong></div> : null}
                <div className={styles.ticketFoot}>typenews.kr</div>
              </div>
            </div>
          ) : (
            <>
              <header className={styles.heading}>
                <h3>{title}</h3>
                <p className={styles.period}>{dateRange} KST</p>
              </header>
              <div className={styles.body}>
                <dl className={styles.highlights}>
                  {card.stories.map((story) => (
                    <div key={story.id} className={styles.highlight}>
                      <dt>{story.title}</dt>
                      <dd><strong>{story.value}</strong>{story.caption ? <p>{story.caption}</p> : null}</dd>
                    </div>
                  ))}
                </dl>
                <PageGraphic page={card.id} data={data} comparison={comparison} />
              </div>
            </>
          )}
        </article>
      </div>

      <footer className={styles.controls}>
        <button type="button" className={styles.step} disabled={cover} aria-label={t("이전 장", "Previous slide")} onClick={() => move(-1)}><ArrowLeft size={21} aria-hidden="true" /></button>
        <span role="status" aria-label={t("현재 장", "Current slide")}>{index + 1} / {last + 1}</span>
        <button type="button" className={styles.step} aria-label={ending ? t("처음부터 보기", "Replay recap") : t("다음 장", "Next slide")} onClick={() => ending ? setPage({ index: 0, direction: "forward" }) : move(1)}>
          {ending ? <RotateCcw size={19} aria-hidden="true" /> : <ArrowRight size={21} aria-hidden="true" />}
        </button>
      </footer>
    </div>
  );
}

function PageGraphic({ page, data, comparison }: { page: string; data: YearRecap; comparison: ReturnType<typeof buildYearRecap>["comparison"] }) {
  const { locale, t } = useUiLanguage();
  const number = new Intl.NumberFormat(locale).format;

  if (page === "activity") {
    const peak = Math.max(1, ...data.months.map(([, , chars]) => chars));
    return (
      <figure className={styles.graphic}>
        <figcaption>{t("월별 타건", "Characters by month")}</figcaption>
        <ul className={styles.chart}>
          {data.months.map(([month, , count], index) => (
            <li key={month} data-peak={count === peak} style={{ "--item-delay": `${index * 45}ms` } as CSSProperties}>
              <span>{month % 100}{t("월", "")}</span>
              <span className={styles.bar} aria-hidden="true"><i style={{ width: `${100 * count / peak}%` }} /></span>
              <strong>{number(count)}</strong>
            </li>
          ))}
        </ul>
      </figure>
    );
  }
  if (page === "tastes") {
    const split = data.modes.reduce(([korean, english], [, language, , done]) =>
      language === "kor" ? [korean + done, english] : [korean, english + done], [0, 0]);
    return (
      <figure className={styles.graphic}>
        <figcaption>{t("언어별 완주", "Finishes by language")}</figcaption>
        <div className={styles.languageRibbon} aria-hidden="true">
          {split.map((count, index) => count > 0 ? <i key={index} data-language={index} style={{ flexGrow: count }} /> : null)}
        </div>
        <div className={styles.languageLabels}>
          <span><b>{t("한국어", "Korean")}</b> {number(split[0])}</span>
          <span><b>{t("영어", "English")}</b> {number(split[1])}</span>
        </div>
      </figure>
    );
  }
  if (page === "pace" && comparison) {
    const points = [comparison.first, comparison.last];
    const max = Math.max(...points.map((point) => point.cpm));
    return (
      <figure className={styles.graphic}>
        <figcaption>{comparison.mode} · CPM</figcaption>
        <ul className={styles.chart}>
          {points.map((point, index) => (
            <li key={point.month} data-peak={point.cpm === max} style={{ "--item-delay": `${index * 110}ms` } as CSSProperties}>
              <span>{point.month % 100}{t("월", "")}</span>
              <span className={styles.bar} aria-hidden="true"><i style={{ width: `${100 * point.cpm / max}%` }} /></span>
              <strong>{Math.round(point.cpm)}</strong>
            </li>
          ))}
        </ul>
      </figure>
    );
  }
  if (page === "habits-0") {
    const hours = new Map(data.hours);
    const peak = Math.max(1, ...hours.values());
    return (
      <figure className={styles.graphic}>
        <figcaption>{t("시간대별 시작 횟수", "Starts by hour")}</figcaption>
        <div className={styles.hours} aria-hidden="true">
          {Array.from({ length: 24 }, (_, hour) => (
            <i key={hour} data-peak={hours.get(hour) === peak} style={{ height: `${Math.max(4, (hours.get(hour) ?? 0) / peak * 100)}%`, "--item-delay": `${hour * 13}ms` } as CSSProperties} />
          ))}
        </div>
        <div className={styles.timeLabels} aria-hidden="true"><span>00:00</span><span>12:00</span><span>24:00</span></div>
      </figure>
    );
  }
  if (page === "habits-1") {
    const dateToChars = new Map(data.days.map(([day, , , chars]) => [day, chars]));
    const peak = Math.max(1, ...dateToChars.values());
    const first = Date.parse(data.recentFrom);
    const length = Math.min(90, Math.floor((Date.parse(data.asOf) - first) / 86_400_000) + 1);
    return (
      <figure className={styles.graphic}>
        <figcaption>{t("최근 타이핑한 날", "Recent days you typed")}</figcaption>
        <div className={styles.calendar} aria-hidden="true">
          {Array.from({ length }, (_, index) => {
            const day = new Date(first + index * 86_400_000).toISOString().slice(0, 10);
            const chars = dateToChars.get(day);
            return <i key={day} title={day} data-active={chars !== undefined} style={{ "--day-opacity": chars === undefined ? 1 : .31 + .69 * Math.sqrt(chars / peak), "--item-delay": `${index * 4}ms` } as CSSProperties} />;
          })}
        </div>
      </figure>
    );
  }
  if (page === "habits-2") {
    const keys = new Map(data.keys);
    const peak = Math.max(1, ...[...keys].filter(([key]) => key.startsWith("Key")).map(([, count]) => count));
    return (
      <figure className={styles.graphic}>
        <figcaption>{t("글자 키 입력 횟수", "Presses by letter key")}</figcaption>
        <div className={styles.keyHeat} aria-hidden="true">
          {["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"].map((row, rowIndex) => (
            <div key={row}>{[...row].map((key, column) => {
              const power = Math.sqrt((keys.get("Key" + key) ?? 0) / peak);
              return <i key={key} data-hot={power === 1} style={{ backgroundColor: `rgba(30, 55, 110, ${.08 + power * .92})`, color: power > .75 ? "white" : undefined, "--item-delay": `${(rowIndex + column) * 24}ms` } as CSSProperties}>{key}</i>;
            })}</div>
          ))}
        </div>
      </figure>
    );
  }
  if (page === "habits-3") {
    const busiest = [...data.days].sort((a, b) => b[3] - a[3]).slice(0, 3);
    return (
      <figure className={styles.graphic}>
        <figcaption>{t("타건량 상위 3일", "Three busiest days")}</figcaption>
        <ul className={styles.chart}>
          {busiest.map(([day, , , chars], index) => (
            <li key={day} style={{ "--item-delay": `${index * 75}ms` } as CSSProperties}>
              <span>{day.slice(5).replace("-", "/")}</span>
              <span className={styles.bar} aria-hidden="true"><i style={{ width: `${100 * chars / busiest[0][3]}%` }} /></span>
              <strong>{number(chars)}</strong>
            </li>
          ))}
        </ul>
      </figure>
    );
  }
  if (page === "community" && data.peers) {
    const [sample, attendance, chars, daily] = data.peers;
    const comparisons: [string, number][] = [[t("활동일", "Days"), attendance], [t("타건량", "Characters"), chars]];
    if (daily !== undefined) comparisons.push([t("하루 평균 타건", "Characters per active day"), daily]);
    return (
      <figure className={styles.graphic}>
        <figcaption>{t("내 기록보다 낮은 사용자 비율", "Share of other typists below yours")}</figcaption>
        <div className={styles.comparison} aria-hidden="true">
          {comparisons.map(([label, count]) => (
            <div key={label}><span>{label}</span><i style={{ width: `${100 * count / (sample - 1)}%` }} /></div>
          ))}
        </div>
      </figure>
    );
  }
  return null;
}
