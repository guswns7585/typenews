"use client";

import { useEffect, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";

const CHECK_INTERVAL_MS = 5 * 60_000;
const NO_FEEDBACK_TTL_MS = 60 * 60_000;
const CHANGE_EVENT = "typenews:feedback-activity";
const checkedAt = new Map<string, number>();
const latestUpdates = new Map<string, number>();
const seenUpdates = new Map<string, number>();
const accountsWithFeedback = new Set<string>();
let activitySupported = true;

function storageKey(userId: string) {
  return `typenews:feedback-seen:${userId}`;
}

function emptyFeedbackKey(userId: string) {
  return `typenews:no-feedback:${userId}`;
}

export function markHasFeedback(userId: string) {
  accountsWithFeedback.add(userId);
  try {
    window.localStorage.removeItem(emptyFeedbackKey(userId));
  } catch {
    // The visibility check still works without local storage.
  }
}

function seenAt(userId: string) {
  const memory = seenUpdates.get(userId) ?? 0;
  try {
    return Math.max(memory, Number(window.localStorage.getItem(storageKey(userId))) || 0);
  } catch {
    return memory;
  }
}

export function markFeedbackSeen(userId: string, updatedAt: string | null) {
  const timestamp = updatedAt ? Date.parse(updatedAt) : 0;
  if (!timestamp || timestamp <= seenAt(userId)) return;
  seenUpdates.set(userId, timestamp);
  try {
    window.localStorage.setItem(storageKey(userId), String(timestamp));
  } catch {
    // The current tab can still clear the indicator while storage is unavailable.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export async function feedbackSession(userId: string) {
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  const session = data.session;
  if (session?.user.id !== userId) return null;
  return { supabase, authorization: `Bearer ${session.access_token}` };
}

async function checkFeedback(userId: string) {
  const now = Date.now();
  const lastCheck = checkedAt.get(userId);
  if (!activitySupported || (lastCheck !== undefined && now - lastCheck < CHECK_INTERVAL_MS)) return;
  try {
    const emptyUntil = Number(window.localStorage.getItem(emptyFeedbackKey(userId)));
    if (!accountsWithFeedback.has(userId) && emptyUntil > now && emptyUntil <= now + NO_FEEDBACK_TTL_MS) return;
  } catch {
    // Fall back to the in-memory check interval.
  }
  checkedAt.set(userId, now);

  const client = await feedbackSession(userId);
  if (!client) return;
  const { data, error } = await client.supabase.rpc("get_my_feedback_activity")
    .setHeader("Authorization", client.authorization);
  if (error?.code === "PGRST202") activitySupported = false;
  if (error) return;
  if (data?.has_feedback === true) markHasFeedback(userId);
  else if (data?.has_feedback === false && !accountsWithFeedback.has(userId)) {
    try {
      window.localStorage.setItem(emptyFeedbackKey(userId), String(now + NO_FEEDBACK_TTL_MS));
    } catch {
      // The in-memory check still limits polling.
    }
  }
  const timestamp = typeof data?.latest_update_at === "string" ? Date.parse(data.latest_update_at) : 0;
  latestUpdates.set(userId, timestamp || 0);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function useFeedbackUnread(userId: string | null) {
  const [unread, setUnread] = useState(false);

  useEffect(() => {
    if (!userId) return;
    const account = userId;
    const sync = () => setUnread((latestUpdates.get(account) ?? 0) > seenAt(account));
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey(account) || event.key === null) sync();
      if (event.key === emptyFeedbackKey(account) && event.newValue === null) checkVisible();
    };
    const checkVisible = () => {
      if (document.visibilityState === "visible") void checkFeedback(account).catch(() => {});
    };
    const init = window.setTimeout(() => {
      sync();
      checkVisible();
    }, 0);
    const timer = window.setInterval(checkVisible, CHECK_INTERVAL_MS);
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", checkVisible);
    return () => {
      window.clearTimeout(init);
      window.clearInterval(timer);
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", checkVisible);
    };
  }, [userId]);

  return unread;
}
