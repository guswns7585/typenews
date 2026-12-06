import { unstable_cache } from "next/cache";
import type { NextRequest } from "next/server";
import { seoulMonthId } from "@/lib/month";
import { createPublicSupabaseClient } from "@/lib/supabase/server-public";

const publicCacheKey = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";

const latestNotice = unstable_cache(async () => {
  const { data, error } = await createPublicSupabaseClient().rpc("get_latest_notice_at");
  if (error) throw error;
  return { latest: typeof data === "string" ? data : null };
}, ["latest-public-notice", publicCacheKey], { revalidate: 120 });

const currentPrizes = unstable_cache(async (month: string) => {
  const supabase = createPublicSupabaseClient();
  let { data, error } = await supabase.rpc("get_current_event_prizes");
  if (error?.code === "PGRST202") {
    ({ data, error } = await supabase
      .from("event_prizes")
      .select("name, full_name, image_url, link_url")
      .eq("enabled", true)
      .order("sort_order")
      .order("id"));
  }
  if (error) throw error;
  return { month, prizes: data ?? [] };
}, ["current-public-prizes", publicCacheKey], { revalidate: 120 });

export async function GET(request: NextRequest) {
  const type = request.nextUrl.searchParams.get("type");
  if (type !== "notice" && type !== "prizes") {
    return Response.json({ error: "Invalid public information type" }, { status: 400 });
  }
  const month = seoulMonthId();
  try {
    const data = type === "notice" ? await latestNotice() : await currentPrizes(month);
    return Response.json(data, {
      headers: { "Cache-Control": "public, max-age=30, s-maxage=60" },
    });
  } catch (error) {
    console.error("공개 정보 조회 실패", type, error);
    return Response.json({ error: "Public information unavailable" }, { status: 503 });
  }
}
