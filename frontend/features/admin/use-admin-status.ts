"use client";

import { useEffect, useState } from "react";
import { useAuthProfile } from "@/components/auth/auth-profile-provider";
import { getSupabaseClient } from "@/lib/supabase/client";

const pendingChecks = new Map<string, Promise<boolean>>();

export function useAdminStatus() {
  const { userId } = useAuthProfile();
  const [status, setStatus] = useState<{ userId: string; isAdmin: boolean } | null>(null);

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase || !userId) return;
    let active = true;
    let check = pendingChecks.get(userId);
    if (!check) {
      check = Promise.resolve(supabase.rpc("is_admin")).then(
        ({ data, error }) => !error && data === true,
        () => false,
      ).finally(() => pendingChecks.delete(userId));
      pendingChecks.set(userId, check);
    }
    void check.then((isAdmin) => { if (active) setStatus({ userId, isAdmin }); });
    return () => { active = false; };
  }, [userId]);

  return { isAdmin: status?.userId === userId && status.isAdmin };
}
