"use client";

import { Badge, Card } from "@bayyinah/ui";
import { Loading, Table, useData } from "@/components/Data";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

type Metric = { system: string; subset: string; metric: string; value: number; ci_low: number | null; ci_high: number | null; n: number };
type Run = { id: string; run_key: string; status: string; seed: number | null; git_commit: string | null; created_at: string; metrics: Metric[] };

const fmt = (v: number | null) => (v === null || Number.isNaN(v) ? "—" : v.toFixed(3));

/** Evaluation runs recorded by `ai/evaluation/report.py` — only measured values, with bootstrap CIs. */
export default function ResearchPage() {
  const { t, locale } = useI18n();
  const { data, error } = useData<{ runs: Run[] }>("/admin/research");
  return (
    <Loading error={error} ready={!!data}>
      {data && (
        <div className="space-y-6">
          <h1 className="text-2xl font-bold">{t("admin.nav_research")}</h1>
          {data.runs.length === 0 && <p className="text-[var(--text-2)]">{t("admin.noData")}</p>}
          {data.runs.map((r) => (
            <Card key={r.id} className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-sm font-semibold" dir="ltr">{r.run_key}</p>
                  <p className="text-xs text-[var(--text-2)]" dir="ltr">seed {r.seed ?? "—"} · {r.git_commit?.slice(0, 10) ?? "—"} · {formatDate(r.created_at, locale)}</p>
                </div>
                <Badge tone={r.status === "completed" ? "accent" : "neutral"}>{r.status}</Badge>
              </div>
              <Table head={[t("admin.system"), "subset", t("admin.metric"), t("admin.value"), "95% CI", "n"]}>
                {r.metrics.map((m, i) => (
                  <tr key={`${m.system}-${m.subset}-${m.metric}-${i}`} className="border-t border-[var(--border)]">
                    <td className="px-4 py-2 font-mono text-xs" dir="ltr">{m.system}</td>
                    <td className="px-4 py-2 font-mono text-xs" dir="ltr">{m.subset}</td>
                    <td className="px-4 py-2 font-mono text-xs" dir="ltr">{m.metric}</td>
                    <td className="px-4 py-2 tabular-nums">{fmt(m.value)}</td>
                    <td className="px-4 py-2 tabular-nums whitespace-nowrap" dir="ltr">{m.ci_low === null ? "—" : `[${fmt(m.ci_low)}, ${fmt(m.ci_high)}]`}</td>
                    <td className="px-4 py-2 tabular-nums">{m.n}</td>
                  </tr>
                ))}
              </Table>
            </Card>
          ))}
        </div>
      )}
    </Loading>
  );
}
