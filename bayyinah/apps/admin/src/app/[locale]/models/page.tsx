"use client";

import { Badge, Button } from "@bayyinah/ui";
import { useState } from "react";
import { Loading, Table, useData } from "@/components/Data";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

type Row = { id: string; name: string; kind: string; license: string; version: string; availability: string; reason: string | null; checksum: string | null; last_checked: string | null; latency_ms_7d: { n: number; p50: number | null; p95: number | null }; reliability_used: [number, string] | null };

export default function ModelsPage() {
  const { t, locale } = useI18n();
  const { data, error, reload } = useData<{ items: Row[] }>("/admin/models");
  const [busy, setBusy] = useState(false);
  return (
    <Loading error={error} ready={!!data}>
      {data && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-bold">{t("admin.nav_models")}</h1>
            <Button loading={busy} onClick={async () => { setBusy(true); await api("/admin/models/sync", { method: "POST" }).catch(() => undefined); await reload(); setBusy(false); }}>{t("admin.sync")}</Button>
          </div>
          <Table head={["ID", t("enginesPage.license"), t("enginesPage.version"), t("admin.status"), t("enginesPage.reliability"), t("admin.latency"), t("admin.checksum")]}>
            {data.items.map((m) => (
              <tr key={m.id} className="border-t border-[var(--border)] align-top">
                <td className="px-4 py-3" dir="ltr"><span className="font-medium">{m.id}</span><span className="block text-xs text-[var(--text-2)]">{m.kind}</span></td>
                <td className="px-4 py-3" dir="ltr">{m.license}</td>
                <td className="px-4 py-3 font-mono text-xs" dir="ltr">{m.version}</td>
                <td className="px-4 py-3"><Badge tone={m.availability === "available" ? "accent" : "neutral"}>{t(`status.${m.availability}`)}</Badge>{m.reason && <span className="mt-1 block max-w-xs text-xs text-[var(--text-2)]" dir="ltr">{m.reason}</span>}</td>
                <td className="px-4 py-3 tabular-nums">{m.reliability_used && m.reliability_used[0] > 0 ? `${Math.round(m.reliability_used[0] * 100)} (${m.reliability_used[1]})` : "—"}</td>
                <td className="px-4 py-3 tabular-nums whitespace-nowrap">{m.latency_ms_7d.n ? `${m.latency_ms_7d.p50} / ${m.latency_ms_7d.p95} ms (n=${m.latency_ms_7d.n})` : "—"}</td>
                <td className="px-4 py-3 font-mono text-xs" dir="ltr">{m.checksum ? `${m.checksum.slice(0, 12)}…` : "—"}<span className="block text-[var(--text-2)]">{formatDate(m.last_checked, locale)}</span></td>
              </tr>
            ))}
          </Table>
        </div>
      )}
    </Loading>
  );
}
