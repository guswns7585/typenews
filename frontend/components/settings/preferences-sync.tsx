"use client";

import { useEffect } from "react";
import { useAuthProfile } from "@/components/auth/auth-profile-provider";
import {
  applyPreferences,
  collectPreferences,
  loadRemotePreferences,
  saveRemotePreferences,
} from "@/features/preferences/remote-preferences";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useSettingsStore } from "@/stores/use-settings-store";
import { useTypingStore } from "@/stores/use-typing-store";
import { useUiStore } from "@/stores/use-ui-store";

const SAVE_DEBOUNCE_MS = 1200;

export function PreferencesSync() {
  const { userId } = useAuthProfile();

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") useUiStore.getState().resetRecords();
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!userId) return;

    const account = userId;
    const controller = new AbortController();
    let loading = false;
    let hydrated = false;
    let lastSaved: string | null = null;
    let saveTimer: number | undefined;

    function scheduleSave() {
      if (!hydrated) return;
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        const preferences = collectPreferences();
        const serialized = JSON.stringify(preferences);
        if (serialized === lastSaved) return;
        lastSaved = serialized;
        void saveRemotePreferences(account, preferences, controller.signal);
      }, SAVE_DEBOUNCE_MS);
    }

    async function hydrate() {
      if (loading || hydrated) return;
      loading = true;
      try {
        const remote = await loadRemotePreferences(account, controller.signal);
        if (controller.signal.aborted) return;
        if (remote) {
          applyPreferences(remote);
          lastSaved = JSON.stringify(collectPreferences());
        }
        hydrated = true;
        if (!remote) scheduleSave();
      } catch (error) {
        if (!controller.signal.aborted) console.error("환경설정 불러오기 실패", error);
      } finally {
        loading = false;
      }
    }

    function resume() {
      if (document.visibilityState === "visible") void hydrate();
    }

    const unsubscribers = [
      useUiStore.subscribe(scheduleSave),
      useTypingStore.subscribe(scheduleSave),
      useSettingsStore.subscribe(scheduleSave),
    ];
    void hydrate();
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);

    return () => {
      controller.abort();
      window.clearTimeout(saveTimer);
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [userId]);

  return null;
}
