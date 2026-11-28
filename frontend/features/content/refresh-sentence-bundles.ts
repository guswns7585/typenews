import type { SupabaseClient } from "@supabase/supabase-js";

export async function refreshSentenceBundles(supabase: SupabaseClient) {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;

    const response = await fetch("/api/admin/sentence-cache", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) console.warn("문장 캐시를 즉시 갱신하지 못했습니다.");
  } catch {
    // The database write succeeded. Periodic revalidation will pick it up.
    console.warn("문장 캐시를 즉시 갱신하지 못했습니다.");
  }
}
