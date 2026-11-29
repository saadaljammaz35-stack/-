"use client";

import type { Analysis, DemoCase, EvidenceResponse } from "@bayyinah/contracts";
import { Alert, Badge, Button, Card, Skeleton } from "@bayyinah/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { AnalysisResult } from "./ResultView";

type Recorded = { recorded: true; recorded_at: string; analysis: Analysis; evidence: EvidenceResponse };

export function DemoMode() {
  const { t, pick, href, locale } = useI18n();
  const { user } = useAuth();
  const router = useRouter();
  const [cases, setCases] = useState<DemoCase[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recorded, setRecorded] = useState<Recorded | null>(null);

  useEffect(() => {
    api<{ enabled: boolean; cases: DemoCase[] }>("/demo/cases").then((r) => setCases(r.cases)).catch(() => setCases([]));
  }, []);

  if (!cases) return <Skeleton className="h-64" />;
  return (
    <div className="space-y-4">
      {error && <Alert tone="danger">{error}</Alert>}
      <ul className="grid gap-4 md:grid-cols-2">
        {cases.map((c) => (
          <Card as="li" key={c.id} className="flex flex-col gap-3 p-6">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold">{pick(c.title)}</h3>
              <Badge>{t(`kinds.${c.kind}`)}</Badge>
            </div>
            <p className="text-sm text-[var(--text-2)]">{pick(c.description)}</p>
            <p className="text-sm">
              <span className="font-medium">{t("demo.truth")}: </span>
              {pick(c.truth)}
            </p>
            <ul className="text-xs text-[var(--text-2)]">
              {c.sources.map((s) => (
                <li key={s.name}>
                  {t("demo.source")}: {s.name} · {t("demo.license")}: {s.license}
                </li>
              ))}
            </ul>
            {!c.available && <Alert tone="neutral">{t("demo.unavailable")}</Alert>}
            <div className="mt-auto flex flex-wrap gap-2 pt-2">
              {user ? (
                <Button
                  disabled={!c.available}
                  loading={busy === c.id}
                  onClick={async () => {
                    setBusy(c.id);
                    setError(null);
                    try {
                      const r = await api<{ analysis: Analysis }>(`/demo/cases/${c.id}/run`, { method: "POST" });
                      router.push(href(`/app/analyses/${r.analysis.id}`));
                    } catch (err) {
                      setError(errorMessage(t, err));
                      setBusy(null);
                    }
                  }}
                >
                  {t("demo.runLive")}
                </Button>
              ) : (
                <Link href={`${href("/login")}?next=${encodeURIComponent(href("/demo"))}`} className="pressable inline-flex h-11 items-center rounded-full bg-[var(--accent)] px-5 font-semibold text-[var(--on-accent)]">
                  {t("demo.loginToRun")}
                </Link>
              )}
              {c.recorded_available && (
                <Button variant="ghost" onClick={async () => setRecorded(await api<Recorded>(`/demo/recorded/${c.id}`))}>
                  {t("demo.viewRecorded")}
                </Button>
              )}
            </div>
          </Card>
        ))}
      </ul>
      {recorded && (
        <div className="rounded-[2rem] border-2 border-dashed border-[var(--warn-ink)] p-4 sm:p-6">
          <p className="mb-4 text-sm font-semibold text-[var(--warn-ink)]">
            {t("common.recorded")} · {formatDate(recorded.recorded_at, locale)}
          </p>
          <AnalysisResult analysis={recorded.analysis} evidence={recorded.evidence} recorded />
        </div>
      )}
    </div>
  );
}
