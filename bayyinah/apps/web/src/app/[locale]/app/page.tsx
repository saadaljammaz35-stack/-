"use client";

import type { Analysis, EnginesStatus, VerificationRequest } from "@bayyinah/contracts";
import { Badge, Card, EmptyState, LevelBadge, Skeleton } from "@bayyinah/ui";
import { ScanSearch } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { KindTiles } from "@/components/KindTiles";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

export default function Dashboard() {
  const { t, href, locale } = useI18n();
  const { user } = useAuth();
  const [recent, setRecent] = useState<Analysis[] | null>(null);
  const [incoming, setIncoming] = useState<VerificationRequest[]>([]);
  const [engines, setEngines] = useState<EnginesStatus | null>(null);
  useEffect(() => {
    api<{ items: Analysis[] }>("/analyses?limit=5").then((r) => setRecent(r.items)).catch(() => setRecent([]));
    api<{ incoming: VerificationRequest[] }>("/trust/requests").then((r) => setIncoming(r.incoming.filter((x) => x.status === "pending"))).catch(() => undefined);
    api<EnginesStatus>("/models/status").then(setEngines).catch(() => undefined);
  }, []);
  return (
    <div className="space-y-8">
      <h1 className="display rise text-2xl font-bold sm:text-3xl">{t("app.dashboardTitle", { name: user?.display_name ?? "" })}</h1>

      {incoming.length > 0 && (
        <Link href={href("/app/trust")} className="block rounded-[var(--radius-card)] border border-[color-mix(in_srgb,var(--warn-ink)_40%,transparent)] bg-[var(--warn-soft)] p-5 font-semibold">
          {t("app.pendingRequests")}: {incoming.length}
        </Link>
      )}

      <section aria-labelledby="new-scan">
        <h2 id="new-scan" className="mb-4 text-lg font-semibold">{t("app.newScan")}</h2>
        <KindTiles />
      </section>

      <section aria-labelledby="recent">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="recent" className="text-lg font-semibold">{t("app.recent")}</h2>
          <Link href={href("/app/analyses")} className="text-sm font-semibold text-[var(--accent-ink)] hover:underline">
            {t("common.viewAll")}
          </Link>
        </div>
        {recent === null ? (
          <Skeleton className="h-40" />
        ) : recent.length === 0 ? (
          <EmptyState icon={<ScanSearch className="size-8" />} title={t("app.noAnalyses")} />
        ) : (
          <ul className="space-y-2">
            {recent.map((a) => (
              <li key={a.id}>
                <Link href={href(`/app/analyses/${a.id}`)} className="flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 hover:bg-[var(--surface-2)]">
                  <Badge>{t(`kinds.${a.kind}`)}</Badge>
                  <span className="min-w-0 flex-1 truncate">{a.title || formatDate(a.created_at, locale)}</span>
                  {a.risk_level ? <LevelBadge size="sm" level={a.risk_level} label={t(`levels.${a.risk_level}`)} /> : <Badge>{t(`status.${a.status}`)}</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {engines && (
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">{t("app.engineStatus")}</h2>
            <Link href={href("/app/engines")} className="text-sm font-semibold text-[var(--accent-ink)] hover:underline">{t("common.viewAll")}</Link>
          </div>
          <ul className="mt-3 flex flex-wrap gap-2">
            {engines.engines.map((e) => (
              <li key={e.engine}>
                <Badge tone={e.status === "available" ? "accent" : e.status === "degraded" ? "warn" : "neutral"}>
                  {t(`engines.${e.engine}`)} · {t(`status.${e.status}`)}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
