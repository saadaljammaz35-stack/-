"use client";

import { Badge } from "@bayyinah/ui";
import { Loading, Table, useData } from "@/components/Data";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

type Row = { id: string; user_id: string; type: string; status: string; created_at: string; completed_at: string | null; detail: Record<string, unknown> | null };

/** Privacy requests are processed automatically (export / deletion); this page is the officer's oversight log. */
export default function PrivacyPage() {
  const { t, locale } = useI18n();
  const { data, error } = useData<{ items: Row[] }>("/admin/privacy-requests");
  return (
    <Loading error={error} ready={!!data}>
      {data && (
        <div className="space-y-4">
          <h1 className="text-2xl font-bold">{t("admin.nav_privacy")}</h1>
          {data.items.length === 0 ? (
            <p className="text-[var(--text-2)]">{t("admin.noData")}</p>
          ) : (
            <Table head={[t("admin.type"), t("admin.status"), t("admin.created"), "✓", "user_id"]}>
              {data.items.map((r) => (
                <tr key={r.id} className="border-t border-[var(--border)]">
                  <td className="px-4 py-3">{r.type}</td>
                  <td className="px-4 py-3"><Badge tone={r.status === "completed" ? "accent" : "neutral"}>{r.status}</Badge></td>
                  <td className="px-4 py-3 whitespace-nowrap">{formatDate(r.created_at, locale)}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{formatDate(r.completed_at, locale)}</td>
                  <td className="px-4 py-3 font-mono text-xs" dir="ltr">{r.user_id.slice(0, 8)}…</td>
                </tr>
              ))}
            </Table>
          )}
        </div>
      )}
    </Loading>
  );
}
