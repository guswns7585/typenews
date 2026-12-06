"use client";

import { useEffect, useState } from "react";

const STORAGE_KEY = "typenews:last-notice-seen";
export const NOTICE_SEEN_EVENT = "typenews:notice-seen";

export function NoticeUnreadDot() {
  const [unread, setUnread] = useState(false);

  useEffect(() => {
    let active = true;

    async function check() {
      const response = await fetch("/api/public-info?type=notice", { credentials: "omit" });
      if (!response.ok) return;
      const { latest } = await response.json() as { latest: string | null };
      if (!active || !latest) return;
      const seen = window.localStorage.getItem(STORAGE_KEY);
      setUnread(!seen || new Date(latest).getTime() > new Date(seen).getTime());
    }

    const clear = () => setUnread(false);
    void check().catch(() => {});
    window.addEventListener(NOTICE_SEEN_EVENT, clear);
    return () => { active = false; window.removeEventListener(NOTICE_SEEN_EVENT, clear); };
  }, []);

  return unread ? <span className="global-nav-unread-dot" aria-label="읽지 않은 새소식" /> : null;
}

export function markNoticesSeen(value: string) {
  window.localStorage.setItem(STORAGE_KEY, value);
  window.dispatchEvent(new Event(NOTICE_SEEN_EVENT));
}
