import type { SupabaseClient } from "@supabase/supabase-js";
import type { Language } from "@/lib/types";
import type { BundleFilter, BundleSentence, LocalMode } from "./sentence-bundle";

const DB_PAGE_SIZE = 1000;
const RUSEUPI_SOURCE = {
  firstId: 4706,
  lastId: 5405,
  name: "루습히",
  url: "https://brunch.co.kr/@ruseupi/218",
} as const;
const LEGACY_VERIFIED_SOURCES: Record<number, string> = {
  270: "루트비히 비트겐슈타인 · 논리철학논고",
  272: "게오르크 헤겔 · 법철학",
  273: "소크라테스 · 플라톤의 소크라테스의 변명",
  274: "J. R. R. 톨킨 · 반지의 제왕",
  277: "에이브러햄 링컨 · 분열된 집 연설",
  280: "자애경",
  282: "신용호",
  286: "루트비히 비트겐슈타인 · 논리철학논고",
  287: "토머스 홉스 · 리바이어던",
  289: "윈스턴 처칠",
  290: "마틴 루터 킹 주니어",
  292: "칼 세이건 · 콘택트",
  293: "프란시스코 고야 · 이성의 잠은 괴물을 낳는다",
  295: "찰스 J. 사이크스",
  296: "찰리 채플린",
  299: "나관중 · 삼국지연의",
  302: "벤저민 프랭클린",
  303: "존 F. 케네디 · 1962년 예일대학교 연설",
  305: "프란츠 카프카 · 오스카 폴라크에게 보낸 편지",
  309: "바뤼흐 스피노자",
  310: "한스 크리스티안 안데르센",
  315: "세네카",
  316: "에피쿠로스",
  362: "김연수 · 파도가 바다의 일이라면",
  396: "커트 코베인",
  398: "공자 · 논어",
  399: "장자",
  413: "유베날리스 · 풍자시",
  414: "천원돌파 그렌라간 · 카미나",
  415: "하이큐!! · 오이카와 토오루",
  416: "슬램덩크 · 안자이 미츠요시",
  418: "코드 기아스 · 를르슈 람페르지",
  419: "센과 치히로의 행방불명 · 제니바",
};

export async function querySentenceBundle(supabase: SupabaseClient, language: Language, mode: LocalMode, filter: BundleFilter) {

  const rows: BundleSentence[] = [];

  for (let from = 0; ; from += DB_PAGE_SIZE) {
    const buildQuery = (withSource: boolean) => {
      let query = supabase
        .from("sentences")
        // id는 서버 검산용이다. 이것이 없으면 점수를 대조할 방법이 없다.
        .select(withSource ? "id,text,source_name,source_url" : "id,text")
        .eq("language", language)
        .eq("enabled", true);

      if (filter === "meme") {
        /* 밈은 수가 적어서(2026-07-30 기준 25개) 단문·장문을 함께 담는다.
           모드를 나누면 장문 밈 2개짜리 목록이 따로 생긴다. */
        query = query.in("mode", ["short", "long"]).eq("is_meme", true);
      } else {
        query = query.eq("mode", mode);
        if (filter === "nomeme") query = query.eq("is_meme", false);
      }
      return query.order("id").range(from, from + DB_PAGE_SIZE - 1);
    };

    // 순서를 고정하지 않으면 페이지마다 같은 행이 섞여 들어올 수 있다.
    let { data, error } = await buildQuery(true);
    /* 출처 UI를 운영에 올리기 전 개발 서버도 확인할 수 있게 한다. 0075가 아직
       적용되지 않은 DB에서는 기본 칼럼으로 한 번 더 읽고, 이번에 넣은 연속 ID에만
       공유자 출처를 붙인다. 마이그레이션 적용 뒤에는 이 경로를 타지 않는다. */
    const sourceColumnsUnavailable = Boolean(error?.message?.includes("source_name") || error?.message?.includes("source_url"));
    if (sourceColumnsUnavailable) ({ data, error } = await buildQuery(false));
    if (error) throw error;

    const page = ((data ?? []) as unknown as Array<{
      id: number | string;
      text: string;
      source_name?: string | null;
      source_url?: string | null;
    }>)
      .map((row) => {
        const id = Number(row.id);
        const legacyRuseupiSource = sourceColumnsUnavailable && id >= RUSEUPI_SOURCE.firstId && id <= RUSEUPI_SOURCE.lastId;
        const verifiedLegacySource = sourceColumnsUnavailable ? LEGACY_VERIFIED_SOURCES[id] : undefined;
        return {
          id,
          text: String(row.text),
          sourceName: row.source_name ? String(row.source_name) : verifiedLegacySource ?? (legacyRuseupiSource ? RUSEUPI_SOURCE.name : undefined),
          sourceUrl: row.source_url ? String(row.source_url) : legacyRuseupiSource ? RUSEUPI_SOURCE.url : undefined,
        };
      })
      .filter((row) => Boolean(row.text) && Number.isFinite(row.id));
    rows.push(...page);

    if ((data ?? []).length < DB_PAGE_SIZE) break;
  }

  return rows;
}
