"use client";

import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useAdminStatus } from "@/features/admin/use-admin-status";
import { useUiLanguage } from "@/lib/ui-language";

/**
 * 헤더의 관리자 진입 버튼.
 *
 * is_admin()이 true일 때만 보인다. 숨기는 것은 화면 정리 목적이고,
 * 권한 판정은 /admin에서 다시 하고 데이터는 RLS가 지킨다.
 */
export function AdminNavLink() {
  const { t } = useUiLanguage();
  const { isAdmin } = useAdminStatus();

  if (!isAdmin) return null;

  return (
    <Link href="/admin" className="chip-pill" title={t("관리자", "Admin")}>
      <ShieldCheck size={14} />
      {t("관리자", "Admin")}
    </Link>
  );
}
