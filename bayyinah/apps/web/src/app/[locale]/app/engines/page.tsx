"use client";

import type { EnginesStatus } from "@bayyinah/contracts";
import { Alert, Badge, Card, Skeleton } from "@bayyinah/ui";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

export default function EnginesPage() {
  const { t, pick } = useI18n();
  const [data, setData] = useState<EnginesStatus | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    api<EnginesStatus>("/models/status").then(setData).catch(() => setError(true));
  }, []);
  return (
    <div className="space-y-6">
      <h1 className="display text-2xl font-bold">{t("enginesPage.title")}</h1>
      <p className="text-[var(--text-2)]">{t("enginesPage.lead")}</p>
      {error && <Alert tone="danger">{t("common.errorNetwork")}</Alert>}
      {!data && !error && <Skeleton className="h-96" />}
      {data && (
        <>
          <p className="text-sm text-[var(--text-2)]" dir="ltr">
            {t("enginesPage.mode")}: {data.inference_mode} · {t("enginesPage.device")}: {data.device}
          </p>
          {data.engines.map((e) => (
            <Card key={e.engine} className="p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">{pick(e.name) || t(`engines.${e.engine}`)}</h2>
                <Badge tone={e.status === "available" ? "accent" : e.status === "degraded" ? "warn" : "neutral"}>{t(`status.${e.status}`)}</Badge>
              </div>
              <ul className="mt-4 space-y-3">
                {e.models.map((m) => (
                  <li key={m.id} className="rounded-xl border border-[var(--border)] p-4 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium" dir="ltr">{m.name}</span>
                      <Badge tone={m.availability === "available" ? "accent" : "neutral"}>{t(`status.${m.availability}`)}</Badge>
                    </div>
                    <dl className="mt-2 grid gap-x-6 gap-y-1 text-[var(--text-2)] sm:grid-cols-2">
                      <div><dt className="inline">{t("enginesPage.license")}: </dt><dd className="inline" dir="ltr">{m.license}</dd></div>
                      <div><dt className="inline">{t("enginesPage.version")}: </dt><dd className="inline" dir="ltr">{m.version}</dd></div>
                      {m.kind !== "optional" && (
                        <div>
                          <dt className="inline">{t("enginesPage.reliability")}: </dt>
                          <dd className="inline">{Math.round(m.reliability * 100)} ({m.reliability_source.startsWith("measured") ? t("enginesPage.measured") : t("enginesPage.prior")})</dd>
                        </div>
                      )}
                      {m.source && (
                        <div className="truncate"><dt className="inline">{t("enginesPage.source")}: </dt><dd className="inline" dir="ltr"><a className="underline" href={m.source} rel="noreferrer noopener" target="_blank">{m.source.replace("https://", "")}</a></dd></div>
                      )}
                    </dl>
                    {m.reason && <p className="mt-2 text-xs text-[var(--warn-ink)]" dir="ltr">{m.reason}</p>}
                    {m.known_limitations.length > 0 && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs font-semibold">{t("enginesPage.limitations")}</summary>
                        <ul className="mt-1 list-disc ps-5 text-xs text-[var(--text-2)]" dir="ltr">
                          {m.known_limitations.map((l) => <li key={l}>{l}</li>)}
                        </ul>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </>
      )}
    </div>
  );
}
