"use client";

import { Button } from "@bayyinah/ui";
import { useState } from "react";
import { Loading, Table, useData } from "@/components/Data";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

type Row = { id: string; at: string; actor: string | null; role: string | null; action: string; target_type: string | null; target_id: string | null; request_id: string | null; ip_prefix: string | null };
const PAGE = 100;

/** Append-only audit trail (UPDATE/DELETE are blocked by a database trigger). */
export default function AuditPage() {
  const { t, locale } = useI18n();
  const [offset, setOffset] = useState(0);
  const { data, error } = useData<{ items: Row[] }>(`/admin/audit-logs?limit=${PAGE}&offset=${offset}`);
  return (
    <Loading error={error} ready={!!data}>
      {data && (
        <div className="space-y-4">
          <h1 className="text-2xl font-bold">{t("admin.nav_audit")}</h1>
          <Table head={[t("admin.created"), t("admin.action"), t("admin.actor"), t("admin.target"), "request_id", "IP"]}>
            {data.items.map((a) => (
              <tr key={a.id} className="border-t border-[var(--border)]">
                <td className="px-4 py-2.5 whitespace-nowrap">{formatDate(a.at, locale)}</td>
                <td className="px-4 py-2.5 font-mono text-xs" dir="ltr">{a.action}</td>
                <td className="px-4 py-2.5 font-mono text-xs" dir="ltr">{a.actor ? `${a.actor.slice(0, 8)}… (${a.role ?? "—"})` : "system"}</td>
                <td className="px-4 py-2.5 font-mono text-xs" dir="ltr">{a.target_type ? `${a.target_type}:${(a.target_id ?? "").slice(0, 8)}` : "—"}</td>
                <td className="px-4 py-2.5 font-mono text-xs" dir="ltr">{a.request_id?.slice(0, 12) ?? "—"}</td>
                <td className="px-4 py-2.5 font-mono text-xs" dir="ltr">{a.ip_prefix ?? "—"}</td>
              </tr>
            ))}
          </Table>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>‹</Button>
            <Button size="sm" variant="ghost" disabled={data.items.length < PAGE} onClick={() => setOffset(offset + PAGE)}>›</Button>
          </div>
        </div>
      )}
    </Loading>
  );
}
