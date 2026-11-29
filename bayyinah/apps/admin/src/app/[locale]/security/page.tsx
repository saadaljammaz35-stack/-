"use client";

import { Badge } from "@bayyinah/ui";
import { Bars, Loading, Table, useData } from "@/components/Data";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

type Row = { id: string; at: string; type: string; severity: string; user_id: string | null; ip_prefix: string | null; detail: Record<string, unknown> | null };

export default function SecurityPage() {
  const { t, locale } = useI18n();
  const { data, error } = useData<{ by_type_24h: Record<string, number>; items: Row[] }>("/admin/security-events");
  return (
    <Loading error={error} ready={!!data}>
      {data && (
        <div className="space-y-4">
          <h1 className="text-2xl font-bold">{t("admin.nav_security")}</h1>
          <Bars title={`${t("admin.type")} · 24h`} rows={data.by_type_24h} />
          {data.items.length > 0 && (
            <Table head={[t("admin.created"), t("admin.type"), t("admin.severity"), "IP", "detail"]}>
              {data.items.map((e) => (
                <tr key={e.id} className="border-t border-[var(--border)] align-top">
                  <td className="px-4 py-2.5 whitespace-nowrap">{formatDate(e.at, locale)}</td>
                  <td className="px-4 py-2.5 font-mono text-xs" dir="ltr">{e.type}</td>
                  <td className="px-4 py-2.5"><Badge tone={e.severity === "high" ? "danger" : e.severity === "medium" ? "warn" : "neutral"}>{e.severity}</Badge></td>
                  <td className="px-4 py-2.5 font-mono text-xs" dir="ltr">{e.ip_prefix ?? "—"}</td>
                  <td className="max-w-md px-4 py-2.5 font-mono text-xs break-all" dir="ltr">{e.detail ? JSON.stringify(e.detail) : "—"}</td>
                </tr>
              ))}
            </Table>
          )}
        </div>
      )}
    </Loading>
  );
}
