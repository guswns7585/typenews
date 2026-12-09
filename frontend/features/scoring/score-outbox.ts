/**
 * 아직 서버에 닿지 못한 점수를 들고 있다가 다시 보낸다.
 *
 * 무엇이 문제였나
 *   점수 전송은 결과를 기다리지 않는 비동기였고, 실패하면 콘솔에 로그 한 줄이
 *   전부였다. 지하철에서 잠깐 끊기거나, 다 치고 바로 탭을 닫거나, Supabase가
 *   순간 흔들리면 그 점수는 그냥 사라졌다. 경품이 걸린 이벤트에서 사용자는
 *   "분명히 쳤는데 점수가 안 올랐다"고만 느낀다.
 *
 * 왜 이제 만들 수 있나
 *   `0028`이 제출마다 고유 키를 받는다. 서버가 "이건 아까 그거다"를 알아야
 *   재전송이 중복 적립이 되지 않는다. 키가 없으면 재시도 자체를 만들 수 없다.
 *
 * 담는 곳
 *   localStorage. IndexedDB가 더 정석이지만 여기 담기는 것은 한 건에 200바이트
 *   남짓이고 수십 건을 넘지 않는다. 동기 API라 **탭이 닫히기 전에 확실히 써진다**는
 *   점이 오히려 중요하다.
 */

import type { TypingMode } from "@/lib/types";
import { millisecondsUntilNextSeoulMonth } from "@/lib/month";

const STORAGE_KEY = "typenews.score-outbox.v1";

/** 이보다 많이 쌓이면 오래된 것부터 버린다. */
const MAX_ENTRIES = 200;

/** 이보다 오래된 것은 버린다. 계정 없이 친 점수가 영영 남아 있지 않게. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type PendingScore = {
  /** 서버가 중복을 알아보는 키 */
  key: string;
  userId?: string;
  /** 점수를 얻은 달(KST). 달이 바뀌면 버린다 — 아래 설명 참고 */
  monthId: string;
  mode: TypingMode;
  accuracy: number;
  cpm: number;
  score: number;
  elapsedMs: number;
  items: number;
  sentenceId?: number;
  options?: ScoreVerificationOptions;
  createdAt: number;
};

export type IgnoreOptions = {
  punctuation: boolean;
  numbers: boolean;
  english: boolean;
  symbols: boolean;
};

export type ScoreVerificationOptions = IgnoreOptions & {
  wordEntries?: { sentenceId?: number; options: IgnoreOptions }[];
  newsSourceId?: string;
};

const SUBMISSION_KEY = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SCORE_MODES = new Set(["short", "long", "word", "news"]);
const MONTH_ID = /^\d{4}(?:0[1-9]|1[0-2])$/;

function isSqlInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value)
    && value >= -2147483648 && value <= 2147483647;
}

function isPendingScore(value: unknown): value is PendingScore {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<PendingScore>;
  return typeof item.key === "string" && SUBMISSION_KEY.test(item.key)
    && typeof item.monthId === "string" && MONTH_ID.test(item.monthId)
    && typeof item.mode === "string" && SCORE_MODES.has(item.mode)
    && [item.accuracy, item.cpm, item.score, item.elapsedMs, item.items].every(isSqlInteger)
    && (item.sentenceId == null || Number.isSafeInteger(item.sentenceId))
    && (item.userId == null || typeof item.userId === "string")
    && typeof item.createdAt === "number" && Number.isFinite(item.createdAt);
}

const SCORE_BATCH_WAIT_MS = 18_000;
export const SCORE_DEADLINE_WINDOW_MS = 60_000;

export function scoreBatchDelay(now = new Date()) {
  return Math.min(SCORE_BATCH_WAIT_MS, Math.max(0,
    millisecondsUntilNextSeoulMonth(now) - SCORE_DEADLINE_WINDOW_MS,
  ));
}

function canUseStorage() {
  try {
    return typeof window !== "undefined" && Boolean(window.localStorage);
  } catch {
    // 사파리 프라이빗 모드 등에서 접근 자체가 예외를 던진다.
    return false;
  }
}

function read(): PendingScore[] {
  if (!canUseStorage()) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // 형식이 안 맞는 항목은 버린다. 예전 버전이 남아 있을 수 있다.
    return parsed.filter(isPendingScore);
  } catch (error) {
    console.error("점수 대기열을 읽지 못했습니다", error);
    return [];
  }
}

function write(items: PendingScore[]) {
  if (!canUseStorage()) return false;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    return true;
  } catch (error) {
    // 용량이 찼을 때. 절반을 버리고 한 번 더 시도한다.
    console.error("점수 대기열을 저장하지 못했습니다", error);
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(items.slice(-Math.floor(MAX_ENTRIES / 2))),
      );
      return true;
    } catch {
      // 그래도 안 되면 포기한다. 점수 하나 때문에 타이핑을 막을 수는 없다.
      return false;
    }
  }
}

export function makeSubmissionKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  // 아주 오래된 브라우저용. 서버는 uuid 형식만 받으므로 모양을 맞춘다.
  const hex = (n: number) =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}

/**
 * 보내기 **전에** 담는다.
 *
 * 순서가 중요하다. 보내고 나서 실패하면 담는 방식은, 탭이 닫히는 순간
 * 그 코드가 아예 돌지 않아서 점수를 잃는다. localStorage는 동기라
 * 여기서 돌아온 시점에는 이미 디스크에 있다.
 */
export function enqueue(item: PendingScore) {
  const items = read();
  items.push(item);
  const next = items.length > MAX_ENTRIES ? items.slice(-MAX_ENTRIES) : items;
  const saved = write(next);
  const ready = next.filter((pending) => pending.userId === item.userId && pending.monthId === item.monthId)
    .length >= SCORE_BATCH_SIZE;
  return { saved, ready };
}

function remove(keys: Set<string>) {
  const items = read();
  const left = items.filter((item) => !keys.has(item.key));
  if (left.length !== items.length) write(left);
}

export function size() {
  return read().length;
}

export const SCORE_BATCH_SIZE = 8;
export const SCORES_SYNCED_EVENT = "typenews:scores-synced";

/** 확인 응답을 받은 키만 지운다. 재시도는 동일한 제출 키를 사용한다. */
export async function flush(
  send: (items: PendingScore[], userId: string) => Promise<string[]>,
  currentMonthId: string,
  userId: string,
) {
  const items = read();
  const now = Date.now();
  const expired = new Set(items.filter((item) => item.monthId < currentMonthId
    || now - item.createdAt > MAX_AGE_MS).map((item) => item.key));
  if (expired.size) remove(expired);
  const pending = items.filter((item) => item.monthId === currentMonthId && !expired.has(item.key)
    && (!item.userId || item.userId === userId));
  const batch = pending.slice(0, SCORE_BATCH_SIZE);
  if (!batch.length) return false;
  const completed = await send(batch, userId);
  if (completed.length) {
    remove(new Set(completed));
    window.dispatchEvent(new CustomEvent(SCORES_SYNCED_EVENT, { detail: userId }));
  }
  return completed.length === batch.length && pending.length > batch.length;
}
