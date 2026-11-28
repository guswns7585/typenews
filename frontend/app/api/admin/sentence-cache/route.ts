import { revalidateTag } from "next/cache";
import { SENTENCE_BUNDLE_CACHE_TAG } from "@/features/content/sentence-bundle";
import { createPublicSupabaseClient } from "@/lib/supabase/server-public";

export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i)?.[1];
  if (!token) return new Response(null, { status: 401 });

  try {
    const supabase = createPublicSupabaseClient(token);
    const { data, error } = await supabase.rpc("is_admin");
    if (error || data !== true) return new Response(null, { status: 403 });

    revalidateTag(SENTENCE_BUNDLE_CACHE_TAG, { expire: 0 });
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
