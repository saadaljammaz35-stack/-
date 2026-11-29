"use client";

import { Alert, Skeleton } from "@bayyinah/ui";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

type Bi = { ar: string; en: string };
type SystemRow = { system: string; label: Bi; n: number; auc: number | null; auc_ci: [number | null, number | null]; eer: number | null; eer_ci: [number | null, number | null]; note?: Bi };
type Benchmark = { id: string; title: Bi; task: Bi; n: number; license: string; systems: SystemRow[]; note?: Bi };
type Summary = { available: boolean; generated_at?: string; benchmarks?: Benchmark[]; limitations?: Bi[]; findings?: Bi[] };

const f = (v: number | null | undefined, digits = 3) => (v === null || v === undefined ? "—" : v.toFixed(digits));
const ci = (c: [number | null, number | null] | undefined) => (c && c[0] !== null && c[1] !== null ? `[${f(c[0], 2)}, ${f(c[1], 2)}]` : "—");

export function ResearchResults() {
  const { t, pick, locale } = useI18n();
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    api<Summary>("/research/summary").then(setData).catch(() => setError(true));
  }, []);
  if (error) return <Alert tone="danger" title={t("common.error")}>{t("common.errorNetwork")}</Alert>;
  if (!data) return <Skeleton className="h-64" />;
  if (!data.available || !data.benchmarks?.length) return <Alert tone="neutral" title={t("research.noResults")} />;
  return (
    <div className="space-y-6">
      <p className="text-sm text-[var(--text-2)]">
        {t("research.generatedAt")}: {formatDate(data.generated_at, locale)}
      </p>
      {data.findings?.length ? (
        <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-6">
          <ul className="list-disc space-y-2 ps-5 text-[var(--text-2)]">
            {data.findings.map((x) => (
              <li key={x.en}>{pick(x)}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {data.benchmarks.map((b) => (
        <section key={b.id} className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)]">
          <div className="border-b border-[var(--border)] p-5">
            <h2 className="font-semibold">{pick(b.title)}</h2>
            <p className="mt-1 text-sm text-[var(--text-2)]">
              {pick(b.task)} · {t("research.n")} = {b.n} · {b.license}
            </p>
            {b.note && <p className="mt-2 text-sm text-[var(--text-2)]">{pick(b.note)}</p>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="visually-hidden">{pick(b.title)}</caption>
              <thead className="bg-[var(--surface-2)] text-[var(--text-2)]">
                <tr>
                  <th scope="col" className="px-4 py-2.5 text-start font-medium">{t("research.system")}</th>
                  <th scope="col" className="px-4 py-2.5 text-start font-medium">{t("research.auc")}</th>
                  <th scope="col" className="px-4 py-2.5 text-start font-medium">{t("research.ci")}</th>
                  <th scope="col" className="px-4 py-2.5 text-start font-medium">{t("research.eer")}</th>
                  <th scope="col" className="px-4 py-2.5 text-start font-medium">{t("research.ci")}</th>
                </tr>
              </thead>
              <tbody>
                {b.systems.map((s) => (
                  <tr key={s.system} className="border-t border-[var(--border)]">
                    <th scope="row" className="px-4 py-2.5 text-start font-medium">
                      {pick(s.label)}
                      {s.note && <span className="block text-xs font-normal text-[var(--text-2)]">{pick(s.note)}</span>}
                    </th>
                    <td className="px-4 py-2.5 tabular-nums" dir="ltr">{f(s.auc)}</td>
                    <td className="px-4 py-2.5 tabular-nums text-[var(--text-2)]" dir="ltr">{ci(s.auc_ci)}</td>
                    <td className="px-4 py-2.5 tabular-nums" dir="ltr">{f(s.eer)}</td>
                    <td className="px-4 py-2.5 tabular-nums text-[var(--text-2)]" dir="ltr">{ci(s.eer_ci)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {data.limitations?.length ? (
        <section className="rounded-[var(--radius-card)] border border-[color-mix(in_srgb,var(--warn-ink)_35%,transparent)] bg-[var(--warn-soft)] p-6">
          <h2 className="font-semibold">{t("research.limitationsTitle")}</h2>
          <ul className="mt-3 list-disc space-y-2 ps-5 text-sm text-[var(--text-2)]">
            {data.limitations.map((x) => (
              <li key={x.en}>{pick(x)}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
