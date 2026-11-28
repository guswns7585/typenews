import { unstable_cache } from "next/cache";
import { loadProfileDecorations } from "@/features/profile/decorations";
import type { RankingRow } from "@/features/profile/monthly-ranking";
import { seoulMonthId } from "@/lib/month";
import { createPublicSupabaseClient } from "@/lib/supabase/server-public";

const loadPublicRanking = unstable_cache(async (month: string) => {
  const supabase = createPublicSupabaseClient();
  const { data, error } = await supabase.rpc("get_monthly_ranking", { p_month_id: month });
  if (error) throw error;

  const rows = (data ?? []) as RankingRow[];
  const decorations = await loadProfileDecorations(supabase, rows.map((row) => row.profile_id))
    .then((profiles) => [...profiles.values()], () => []);
  return { rows, decorations };
}, ["public-monthly-ranking", process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""], { revalidate: 60 });

export async function GET() {
  const month = seoulMonthId();
  try {
    const ranking = await loadPublicRanking(month);
    return Response.json({ month, ...ranking }, {
      headers: { "Cache-Control": "public, max-age=0, s-maxage=15" },
    });
  } catch (error) {
    console.error("공개 랭킹 조회 실패", error);
    return Response.json({ error: "Ranking unavailable" }, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
