"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getSupabaseClient, hasSupabaseConfig } from "@/lib/supabase/client";

export const PROFILE_UPDATED_EVENT = "typenews:profile-updated";

type Profile = { id: string; display_name: string | null; nickname_set: boolean };
type AuthProfile = {
  authReady: boolean;
  userId: string | null;
  email: string | null;
  profile: Profile | null;
};

const AuthProfileContext = createContext<AuthProfile>({
  authReady: false, userId: null, email: null, profile: null,
});

export function AuthProfileProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthProfile>(() => ({
    authReady: !hasSupabaseConfig(), userId: null, email: null, profile: null,
  }));

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    let userId: string | null | undefined;
    let lookup: AbortController | undefined;
    let timer: number | undefined;
    let retryOnResume = false;

    function refreshProfile() {
      window.clearTimeout(timer);
      lookup?.abort();
      const currentUser = userId;
      if (!currentUser) return;

      const controller = new AbortController();
      lookup = controller;
      // Leave Supabase's auth callback before making a request that reads its session.
      timer = window.setTimeout(async () => {
        retryOnResume = false;
        try {
          const { data, error } = await supabase!
            .from("profiles")
            .select("id, display_name, nickname_set")
            .eq("supabase_user_id", currentUser)
            .abortSignal(controller.signal)
            .maybeSingle();
          if (controller.signal.aborted) return;
          if (error) throw error;
          retryOnResume = !data;
          setState((current) => current.userId === currentUser ? { ...current, profile: data } : current);
        } catch (error) {
          if (controller.signal.aborted) return;
          retryOnResume = true;
          console.error("프로필을 불러오지 못했습니다", error);
        }
      }, 0);
    }

    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextId = session?.user.id ?? null;
      const email = session?.user.email ?? null;
      const accountChanged = userId !== nextId;
      userId = nextId;
      setState((current) => current.authReady && current.userId === nextId && current.email === email
        ? current
        : { authReady: true, userId: nextId, email, profile: current.userId === nextId ? current.profile : null });
      if (accountChanged) refreshProfile();
    });
    function resume() {
      if (retryOnResume && document.visibilityState === "visible") refreshProfile();
    }
    window.addEventListener(PROFILE_UPDATED_EVENT, refreshProfile);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      data.subscription.unsubscribe();
      window.clearTimeout(timer);
      lookup?.abort();
      window.removeEventListener(PROFILE_UPDATED_EVENT, refreshProfile);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);

  return <AuthProfileContext.Provider value={state}>{children}</AuthProfileContext.Provider>;
}

export function useAuthProfile() {
  const { authReady, userId, email, profile } = useContext(AuthProfileContext);
  return {
    isConfigured: hasSupabaseConfig(),
    authReady,
    userId,
    email,
    signedIn: Boolean(userId),
    nickname: profile?.display_name ?? null,
    profileId: profile?.id ?? null,
    nicknameSet: profile?.nickname_set ?? null,
    signIn,
  };
}

async function signIn() {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const configuredSiteUrl = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "");
  const siteUrl = configuredSiteUrl || window.location.origin;
  await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${siteUrl}/auth/callback` },
  });
}
