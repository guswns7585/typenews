import { getSupabaseClient } from "@/lib/supabase/client";
import {
  clearPracticeProfileSession,
  ensureActivePracticeProfile,
  setActivePracticeProfile,
  type TypingPracticeProfile,
} from "./practice-profile";
import { typingAnalyticsTracker } from "./typing-analytics-tracker";

const FLUSH_INTERVAL_MS = 240_000;
const COMPLETION_STEP = 50;
const RETRY_DELAY_MS = 30_000;
const MAX_BUCKETS_PER_REQUEST = 96;
const MAX_WEAKNESSES_PER_REQUEST = 160;

let lastFlushAt = 0;
let retryAfter = 0;
let lastFlushedRevision = 0;
let lastFlushedCompletions = 0;
let inFlight: Promise<void> | undefined;
let forcedContinuation: Promise<void> | undefined;
let trackedUserId: string | null | undefined;
let reporterGeneration = 0;
let hasAnalyticsV3 = true;
let hasAnalyticsV2 = true;

function resetReporterSession() {
  reporterGeneration += 1;
  typingAnalyticsTracker.resetSession();
  lastFlushAt = 0;
  retryAfter = 0;
  lastFlushedRevision = 0;
  lastFlushedCompletions = 0;
}

export async function switchTypingPracticeProfile(profile: TypingPracticeProfile) {
  await inFlight;
  await flushTypingAnalytics(true);
  setActivePracticeProfile(profile);
  resetReporterSession();
}

function syncTrackedUser(userId: string | null) {
  if (trackedUserId !== undefined && trackedUserId !== userId) {
    resetReporterSession();
    clearPracticeProfileSession();
  }
  trackedUserId = userId;
}

export function flushTypingAnalytics(force = false): Promise<void> {
  if (inFlight) {
    if (!force) return inFlight;
    if (forcedContinuation) return forcedContinuation;
    const generation = reporterGeneration;
    forcedContinuation = inFlight.then(() => {
      forcedContinuation = undefined;
      if (generation === reporterGeneration) return flushTypingAnalytics(true);
    });
    return forcedContinuation;
  }
  inFlight = sendTypingAnalytics(force).finally(() => { inFlight = undefined; });
  return inFlight;
}

async function sendTypingAnalytics(force: boolean) {
  if (trackedUserId === null || typingAnalyticsTracker.revision === lastFlushedRevision) return;

  const completions = typingAnalyticsTracker.completionCount;
  const now = Date.now();
  lastFlushAt ||= now;
  if (!force && now < retryAfter) return;
  if (
    !force &&
    completions - lastFlushedCompletions < COMPLETION_STEP &&
    now - lastFlushAt < FLUSH_INTERVAL_MS
  ) return;

  const supabase = getSupabaseClient();
  if (!supabase) return;
  const snapshot = typingAnalyticsTracker.snapshot(lastFlushedRevision, new Date(now));
  if (!snapshot.buckets.length && !snapshot.weaknesses.length && !snapshot.keyUsage.length) return;
  const generation = reporterGeneration;
  try {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    const profile = await ensureActivePracticeProfile();
    if (generation !== reporterGeneration) return;
    const batchCount = Math.max(
      1,
      Math.ceil(snapshot.buckets.length / MAX_BUCKETS_PER_REQUEST),
      Math.ceil(snapshot.weaknesses.length / MAX_WEAKNESSES_PER_REQUEST),
    );
    for (let batch = 0; batch < batchCount; batch += 1) {
      if (generation !== reporterGeneration) return;
      const buckets = {
        p_session_key: snapshot.sessionKey,
        p_buckets: snapshot.buckets.slice(batch * MAX_BUCKETS_PER_REQUEST, (batch + 1) * MAX_BUCKETS_PER_REQUEST),
        p_weaknesses: snapshot.weaknesses.slice(batch * MAX_WEAKNESSES_PER_REQUEST, (batch + 1) * MAX_WEAKNESSES_PER_REQUEST),
      };
      const payload = { ...buckets, p_key_usage: batch === 0 ? snapshot.keyUsage : [] };
      let error = null;
      if (profile && hasAnalyticsV3) {
        ({ error } = await supabase.rpc("report_typing_analytics_v3", {
          ...payload,
          p_practice_profile_id: profile.id,
          p_practice_generation: profile.generation,
        }));
        if (error?.code === "PGRST202") hasAnalyticsV3 = false;
      }
      if ((!profile || !hasAnalyticsV3) && hasAnalyticsV2) {
        ({ error } = await supabase.rpc("report_typing_analytics_v2", payload));
        if (error?.code === "PGRST202") hasAnalyticsV2 = false;
      }
      if ((!profile || !hasAnalyticsV3) && !hasAnalyticsV2) {
        ({ error } = await supabase.rpc("report_typing_analytics", buckets));
      }
      if (error) {
        if (generation === reporterGeneration) retryAfter = Date.now() + RETRY_DELAY_MS;
        console.error("타이핑 분석 전송 실패", error);
        return;
      }
    }
    if (generation === reporterGeneration) {
      lastFlushAt = now;
      retryAfter = 0;
      lastFlushedRevision = snapshot.revision;
      lastFlushedCompletions = completions;
    }
  } catch {
    if (generation === reporterGeneration) retryAfter = Date.now() + RETRY_DELAY_MS;
    // 분석 전송은 타이핑 UX와 점수 적립을 절대 막지 않는다.
  }
}

export function registerTypingAnalyticsHandlers() {
  if (typeof window === "undefined") return () => {};
  typingAnalyticsTracker.ensureSession();
  const supabase = getSupabaseClient();
  void supabase?.auth.getSession().then(({ data }) => {
    syncTrackedUser(data.session?.user.id ?? null);
  });
  const authSubscription = supabase?.auth.onAuthStateChange((_event, session) => {
    syncTrackedUser(session?.user.id ?? null);
  });

  const onOnline = () => void flushTypingAnalytics(true);
  const onVisibility = () => {
    if (document.visibilityState === "hidden") void flushTypingAnalytics(true);
  };
  const timer = window.setInterval(() => void flushTypingAnalytics(), 30_000);
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisibility);
    authSubscription?.data.subscription.unsubscribe();
    void flushTypingAnalytics(true);
  };
}
