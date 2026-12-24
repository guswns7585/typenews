"use client";

import { createContext, useEffect, useState, type CSSProperties } from "react";
import { isChristmasSeason } from "@/lib/christmas";
import { useSettingsStore } from "@/stores/use-settings-store";
import { seoulDateKey, millisecondsUntilNextSeoulDay } from "@/lib/hangul-day";
import styles from "./christmas-scene.module.css";

type Season = { year: string; active: boolean };
const off: Season = { year: "", active: false };
export const ChristmasContext = createContext<Season & { select: (active: boolean) => void }>({
  ...off,
  select: () => {},
});

// The first visit lasts for this document, including client-side navigation.
// Only an explicit selection should survive a reload.
let visit = off;
const key = "typenews-christmas";
function remember(year: string, selected: boolean) {
  try {
    localStorage.setItem(key, year + (selected ? ":selected" : ":seen"));
  } catch { /* Private browsing can disable storage. */ }
}

export function useChristmasScene(enabled: boolean) {
  const [season, setSeason] = useState(off);
  useEffect(() => {
    if (!enabled) return;
    const preview = process.env.NODE_ENV === "development" &&
      new URLSearchParams(window.location.search).get("christmas") === "1";
    let timer = 0;
    function sync() {
      window.clearTimeout(timer);
      const now = new Date();
      const year = preview ? "preview" : isChristmasSeason(now) ? seoulDateKey(now).slice(0, 4) : "";
      const theme = useSettingsStore.getState().visualTheme;
      if (!year) {
        visit = off;
      } else if (visit.year !== year && !document.hidden && (theme === "classic" || theme === "dark")) {
        let saved: string | null = null;
        if (!preview) {
          try { saved = localStorage.getItem(key); } catch { /* Keep in memory. */ }
          if (saved !== year + ":selected" && saved !== year + ":seen") remember(year, false);
        }
        visit = { year, active: saved !== year + ":seen" };
      }
      setSeason(visit.year === year ? visit : off);
      timer = window.setTimeout(sync, millisecondsUntilNextSeoulDay(now) + 50);
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pageshow", sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pageshow", sync);
    };
  }, [enabled]);

  function select(active: boolean) {
    if (!visit.year) return;
    if (visit.year !== "preview") remember(visit.year, active);
    visit = { ...visit, active };
    setSeason(visit);
  }
  return { ...(enabled ? season : off), select };
}

const flakes = Array.from({ length: 24 }, (_, index) => ({
  "--x": `${1 + (index * 37) % 98}%`,
  "--size": `${index < 8 ? 4 + index % 3 : 2 + index % 3}px`,
  "--drift": `${(index * 23) % 116 - 58}px`,
  "--time": `${10 + (index * 19) % 12}s`,
  "--delay": `-${(index * 7) % 20}s`,
}) as CSSProperties);

export function ChristmasScene({ motion }: { motion: boolean }) {
  return (
    <div className={styles.scene} data-motion={motion} aria-hidden="true">
      {motion ? <div className={styles.snow}>{flakes.map((style, index) => <i key={index} style={style} />)}</div> : null}
    </div>
  );
}

export function ChristmasSnowEdge() {
  return <span className={styles.snowEdge} aria-hidden="true"><i /><i /></span>;
}

export function ChristmasDockGarland({ mobile = false }: { mobile?: boolean }) {
  return (
    <span className={styles.garland} data-mobile={mobile} aria-hidden="true">
      <span className={styles.sprig} />
      <span className={styles.sprig} />
    </span>
  );
}

export function ChristmasHat({ compact = false }: { compact?: boolean }) {
  return (
    <span className={styles.hat} data-compact={compact || undefined} aria-hidden="true">
      <i /><span className={styles.hatSwing}><em /></span>
    </span>
  );
}
