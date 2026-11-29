"use client";

import { LevelBadge } from "@bayyinah/ui";
import { Badge } from "@bayyinah/ui";
import { Bars, Loading, Stat, useData } from "@/components/Data";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

type Overview = {
  users: { total: number; active: number; new_7d: number };
  analyses: { total: number; demo: number; last_24h: number; by_kind: Record<string, number>; by_status: Record<string, number>; by_risk_level: Record<string, number> };
  jobs: { succeeded: number; failed: number; queued: number; running: number; error_rate: number | null; errors_by_code: Record<string, number>; processing_seconds_7d: { n: number; p50: number | null; p95: number | null }; last_worker_heartbeat: string | null };
  models: { id: string; availability: string }[];
  resources: { cpu_percent?: number; memory_percent?: number; disk_free_gb?: number };
};

export default function OverviewPage() {
  const { t, locale } = useI18n();
  const { data, error } = useData<Overview>("/admin/overview");
  return (
    <Loading error={error} ready={!!data}>
      {data && (
        <div className="space-y-6">
          <h1 className="text-2xl font-bold">{t("admin.nav_overview")}</h1>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label={t("admin.users")} value={data.users.total} sub={`${t("admin.active")}: ${data.users.active} · ${t("admin.new7d")}: ${data.users.new_7d}`} />
            <Stat label={t("admin.analyses")} value={data.analyses.total} sub={`${t("admin.last24h")}: ${data.analyses.last_24h} · ${t("admin.demo")}: ${data.analyses.demo}`} />
            <Stat label={t("admin.errorRate")} value={data.jobs.error_rate === null ? "—" : `${(data.jobs.error_rate * 100).toFixed(1)}%`} sub={`${t("admin.queue")}: ${data.jobs.queued} / ${data.jobs.running}`} />
            <Stat label={`${t("admin.p50")} / ${t("admin.p95")}`} value={data.jobs.processing_seconds_7d.p50 === null ? "—" : `${data.jobs.processing_seconds_7d.p50} / ${data.jobs.processing_seconds_7d.p95}`} sub={`n = ${data.jobs.processing_seconds_7d.n}`} />
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Bars title={t("admin.byKind")} rows={data.analyses.by_kind} render={(k) => t(`kinds.${k}`)} />
            <Bars title={t("admin.byLevel")} rows={data.analyses.by_risk_level} render={(k) => <LevelBadge size="sm" level={k as "low_risk"} label={t(`levels.${k}`)} />} />
            <Bars title={t("admin.byStatus")} rows={data.analyses.by_status} render={(k) => t(`status.${k}`)} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Bars title={t("admin.jobs")} rows={data.jobs.errors_by_code} />
            <div className="space-y-3">
              <Stat label={t("admin.heartbeat")} value={<span className="text-base">{formatDate(data.jobs.last_worker_heartbeat, locale)}</span>} />
              <Stat label={t("admin.resources")} value={<span className="text-base">{t("admin.cpu")} {data.resources.cpu_percent ?? "—"}% · {t("admin.memory")} {data.resources.memory_percent ?? "—"}% · {t("admin.disk")} {data.resources.disk_free_gb ?? "—"} GB</span>} />
              <div className="flex flex-wrap gap-2">
                {data.models.map((m) => <Badge key={m.id} tone={m.availability === "available" ? "accent" : "neutral"}><span dir="ltr">{m.id}</span></Badge>)}
              </div>
            </div>
          </div>
        </div>
      )}
    </Loading>
  );
}
