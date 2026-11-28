import type { BundleFilter, BundleSentence, LocalMode } from "./sentence-bundle";
import { seoulDateKey, usesHangulDayExperience } from "@/lib/hangul-day";
import {
  HANGUL_DAY_OPENERS,
  visibleSeasonalContent,
} from "@/features/content/hangul-day-content";
import type {
  ContentItem,
  Language,
  NewsBodyAmount,
  NewsSector,
  NewsTypingTarget,
  TypingMode,
} from "@/lib/types";

type ContentRequest = {
  language: Language;
  mode: TypingMode;
  newsSectors: NewsSector[];
  useStreaming: boolean;
  /** 밈 문장만 뽑는다. 한국어에서만 성립한다. */
  memeOnly?: boolean;
  newsTypingTarget: NewsTypingTarget;
  newsBodyAmount: NewsBodyAmount;
};

/**
 * 같은 (언어, 모드) 안에서 어떤 문장만 담을지.
 *
 *   all     전부
 *   nomeme  밈 제외 — M 버튼(useStreaming)
 *   meme    밈만 — 밈 모드
 *
 * ⚠️ 캐시 키와 "이미 뽑은 문장" 키가 이 값으로 갈린다. 예전에는 키를 만드는
 *    식이 loadLocalItems와 pickLocalSentence 두 곳에 따로 적혀 있어서, 한쪽만
 *    고치면 캐시는 맞는데 중복 방지가 어긋나는 상태가 됐다. 한 곳에서 만든다.
 */
function bundleFilterFor(
  language: Language,
  useStreaming: boolean,
  memeOnly: boolean,
): BundleFilter {
  // 밈은 한국어에만 있다. 영어에서 켜면 빈 목록이 되므로 무시한다.
  if (memeOnly && language === "kor") return "meme";
  return useStreaming && language === "kor" ? "nomeme" : "all";
}

function bundleKeyFor(language: Language, mode: LocalMode, filter: BundleFilter) {
  /* 밈 묶음은 단문·장문을 함께 담으므로 모드가 키에 들어가면 안 된다.
     들어가면 같은 목록이 두 벌 캐시되고 "이미 뽑은 문장" 집합도 갈라진다. */
  if (filter === "meme") return `bundle:${language}:meme`;
  return `bundle:${language}:${mode}:${filter}`;
}

const koreanNewsUrls: Record<Exclude<NewsSector, "all">, string> = {
  main: "https://news.sbs.co.kr/news/headlineRssFeed.do",
  politics: "https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=01",
  economy: "https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=02",
  society: "https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=03",
  global: "https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=07",
  culture: "https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=08",
  entertainment: "https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=14",
  sports: "https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=09",
};

const englishNewsUrl = "https://feeds.bbci.co.uk/news/world/rss.xml";

const localCache = new Map<string, BundleSentence[]>();
const newsCache = new Map<string, ContentItem[]>();
const usedIndexes = new Map<string, Set<number>>();

/** 한 탭에서 한글날마다 단문·장문 첫 글에 각각 한 번만 보여준다. */
const usedHangulDayOpeners = new Set<string>();

function randomId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function shuffle<T>(items: T[]) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

async function fetchDbSentences(language: Language, mode: LocalMode, filter: BundleFilter) {
  const params = new URLSearchParams({ language, mode: filter === "meme" ? "short" : mode, filter });
  const response = await fetch(`/api/sentences?${params}`).catch(() => null);
  if (!response?.ok) return null;
  const rows = await response.json() as BundleSentence[];
  return rows.length ? rows : null;
}

/**
 * 같은 묶음을 동시에 여러 번 요청하는 것을 막는다.
 *
 * 캐시는 응답이 온 뒤에야 채워진다. 그 사이에 다른 호출이 들어오면 캐시를 보고
 * 비어 있다고 판단해 요청을 또 보낸다. 첫 문장 로드와 프리페치가 겹치면 실제로
 * 그렇게 된다. 진행 중인 약속을 같이 기다리게 한다.
 */
const inFlight = new Map<string, Promise<BundleSentence[]>>();

/** 개발 미리보기와 한글날에는 포함하고, 평상시 운영 화면에서는 완전히 숨긴다. */
function visibleLocalItems(items: BundleSentence[], language: Language, mode: LocalMode) {
  if (language !== "kor") return items;
  return visibleSeasonalContent(items, mode, usesHangulDayExperience());
}

async function loadLocalItems(language: Language, mode: LocalMode, filter: BundleFilter) {
  const cacheKey = bundleKeyFor(language, mode, filter);

  const cached = localCache.get(cacheKey);
  if (cached) return visibleLocalItems(cached, language, mode);

  const pending = inFlight.get(cacheKey);
  if (pending) return visibleLocalItems(await pending, language, mode);

  const task = (async () => {
    const fromDb = await fetchDbSentences(language, mode, filter);

    if (!fromDb) {
      if (filter === "meme") {
        throw new Error("밈 문장이 아직 없습니다. 다른 모드를 골라주세요.");
      }
      throw new Error("문장 원문을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }
    localCache.set(cacheKey, fromDb);
    return fromDb;
  })();

  inFlight.set(cacheKey, task);
  try {
    return visibleLocalItems(await task, language, mode);
  } finally {
    inFlight.delete(cacheKey);
  }
}

function pickUnusedIndex(cacheKey: string, length: number) {
  let used = usedIndexes.get(cacheKey);
  if (!used) {
    used = new Set<number>();
    usedIndexes.set(cacheKey, used);
  }
  if (used.size >= length) used.clear();

  let index = Math.floor(Math.random() * length);
  let attempts = 0;
  while (used.has(index) && attempts < 80) {
    index = Math.floor(Math.random() * length);
    attempts += 1;
  }
  used.add(index);
  return index;
}

/**
 * 켜둔 카테고리들의 피드 주소.
 *
 * "전체"는 메인을 뺀 모든 섹션이다. 메인은 다른 섹션의 머리기사를 다시 싣기 때문에
 * 함께 넣으면 같은 기사가 두 번 나온다.
 * 개별 카테고리를 여러 개 켜면 그 피드를 모두 받아 섞는다.
 */
function newsUrls(language: Language, sectors: NewsSector[]) {
  if (language === "eng") return [englishNewsUrl];
  if (sectors.includes("all")) {
    return Object.values(koreanNewsUrls).filter((url) => url !== koreanNewsUrls.main);
  }
  const urls = sectors
    .filter((sector): sector is Exclude<NewsSector, "all"> => sector !== "all")
    .map((sector) => koreanNewsUrls[sector]);
  // 하나도 안 켜진 상태로 들어오면 빈 화면이 되므로 전체로 되돌린다.
  return urls.length ? [...new Set(urls)] : Object.values(koreanNewsUrls).filter((url) => url !== koreanNewsUrls.main);
}

/** 캐시와 "이미 뽑은 기사" 집합의 키. 고른 카테고리 조합마다 하나다. */
function newsKey(
  language: Language,
  sectors: NewsSector[],
  target: NewsTypingTarget,
  amount: NewsBodyAmount,
) {
  return `news:${language}:${[...sectors].sort().join("+")}:${target}:${amount}`;
}

async function fetchNewsFromUrl(
  url: string,
  target: NewsTypingTarget,
  amount: NewsBodyAmount,
) {
  const params = new URLSearchParams({ url, target, amount });
  const response = await fetch(`/api/news?${params.toString()}`);
  if (!response.ok) throw new Error("뉴스 RSS 로딩 실패");
  const payload = (await response.json()) as { items?: Omit<ContentItem, "id">[] };
  if (!Array.isArray(payload.items)) throw new Error("뉴스 응답 형식 오류");
  return payload.items
    .filter((item) => item.title && item.text && item.scoreSourceId)
    .map((item) => ({ ...item, id: randomId() } satisfies ContentItem));
}

async function loadNewsItems(
  language: Language,
  sectors: NewsSector[],
  target: NewsTypingTarget,
  amount: NewsBodyAmount,
) {
  const cacheKey = newsKey(language, sectors, target, amount);
  const cached = newsCache.get(cacheKey);
  if (cached?.length) return cached;

  const results = await Promise.allSettled(
    newsUrls(language, sectors).map((url) => fetchNewsFromUrl(url, target, amount)),
  );
  /* 섞어서 담는다. 안 섞으면 켜둔 카테고리 순서대로 몰려 나와
     "정치만 계속 나온다"처럼 느껴진다. */
  const seen = new Set<string>();
  const unique = results
    .flatMap((result) => (result.status === "fulfilled" ? result.value : []))
    .filter((item) => {
      const key = item.sourceUrl ?? `${item.title ?? ""}|${item.text}`.toLowerCase().replace(/\s+/g, "");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const items = shuffle(unique);
  // 일부 섹션만 실패해도 나머지로 진행한다. 전부 실패했을 때만 오류다.
  if (!items.length) throw new Error("뉴스를 불러오지 못했습니다.");

  newsCache.set(cacheKey, items);
  return items;
}

async function pickLocalSentence(language: Language, mode: LocalMode, filter: BundleFilter) {
  const data = await loadLocalItems(language, mode, filter);
  const hangulDayOpenerKey = `${seoulDateKey()}:${mode}`;

  if (
    language === "kor" &&
    (mode === "short" || mode === "long") &&
    filter !== "meme" &&
    usesHangulDayExperience() &&
    !usedHangulDayOpeners.has(hangulDayOpenerKey)
  ) {
    usedHangulDayOpeners.add(hangulDayOpenerKey);
    const text = HANGUL_DAY_OPENERS[mode];
    const stored = data.find((item) => item.text === text);
    return {
      id: randomId(),
      text,
      sentenceId: stored?.id ?? undefined,
    } satisfies ContentItem;
  }

  if (mode === "word") {
    /* 실제 단어 다이얼은 loadWordPool의 개별 ID를
       유지하므로 서버가 10개 묶음의 점수를 다시 계산할 수 있다. */
    return {
      id: randomId(),
      text: shuffle(data)
        .slice(0, 10)
        .map((row) => row.text)
        .join(" "),
    } satisfies ContentItem;
  }

  /* "이미 뽑은 문장" 집합의 키. 캐시 키와 **같은 식으로** 만들어야 한다. */
  const index = pickUnusedIndex(bundleKeyFor(language, mode, filter), data.length);
  const picked = data[index];
  return {
    id: randomId(),
    text: picked.text,
    sentenceId: picked.id ?? undefined,
    sourceName: picked.sourceName,
    sourceUrl: picked.sourceUrl,
  } satisfies ContentItem;
}

/**
 * 단어 모드용 단어 목록.
 *
 * 단어 모드는 문장처럼 한 덩어리로 끝나지 않고 다이얼처럼 계속 흐르므로,
 * 호출부가 직접 큐를 들고 관리한다. 여기서는 원본 목록만 넘긴다.
 */
export async function loadWordPool(language: Language) {
  // 단어에는 밈이 없다. 항상 전체를 쓴다.
  const items = await loadLocalItems(language, "word", "all");
  return items.map((item) => ({ text: item.text, sentenceId: item.id ?? undefined }));
}

export async function pickSentence({
  language,
  mode,
  newsSectors,
  useStreaming,
  memeOnly = false,
  newsTypingTarget,
  newsBodyAmount,
}: ContentRequest) {
  if (mode !== "news") {
    return pickLocalSentence(language, mode, bundleFilterFor(language, useStreaming, memeOnly));
  }

  const items = await loadNewsItems(language, newsSectors, newsTypingTarget, newsBodyAmount);
  const index = pickUnusedIndex(
    newsKey(language, newsSectors, newsTypingTarget, newsBodyAmount),
    items.length,
  );
  const item = items[index];
  if (!item) throw new Error("뉴스 문장을 선택하지 못했습니다.");
  return {
    ...item,
    id: randomId(),
  } satisfies ContentItem;
}
