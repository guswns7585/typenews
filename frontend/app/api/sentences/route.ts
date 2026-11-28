import { unstable_cache } from "next/cache";
import type { NextRequest } from "next/server";
import { querySentenceBundle } from "@/features/content/sentence-bundle-query";
import { SENTENCE_BUNDLE_CACHE_TAG, type BundleFilter, type LocalMode } from "@/features/content/sentence-bundle";
import { createPublicSupabaseClient } from "@/lib/supabase/server-public";
import type { Language } from "@/lib/types";

const getSentenceBundle = unstable_cache(
  async (language: Language, mode: LocalMode, filter: BundleFilter) =>
    querySentenceBundle(createPublicSupabaseClient(), language, mode, filter),
  [SENTENCE_BUNDLE_CACHE_TAG, process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""],
  { revalidate: 15 * 60, tags: [SENTENCE_BUNDLE_CACHE_TAG] },
);

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const language = searchParams.get("language");
  const mode = searchParams.get("mode");
  const filter = searchParams.get("filter");
  if (
    (language !== "kor" && language !== "eng") ||
    (mode !== "short" && mode !== "long" && mode !== "word") ||
    (filter !== "all" && filter !== "nomeme" && filter !== "meme") ||
    (language === "eng" && filter !== "all")
  ) {
    return Response.json({ error: "Invalid sentence bundle" }, { status: 400 });
  }

  try {
    const rows = await getSentenceBundle(language, filter === "meme" ? "short" : mode, filter);
    return Response.json(rows, { headers: { "Cache-Control": "public, max-age=0, s-maxage=30" } });
  } catch (error) {
    console.error("공개 문장 묶음 조회 실패", error);
    return Response.json({ error: "Sentence bundle unavailable" }, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
