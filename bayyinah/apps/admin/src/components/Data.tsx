"use client";

import { Alert, Card, Skeleton } from "@bayyinah/ui";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useI18n } from "@/lib/i18n";

/** Fetch helper with loading / error / reload states. */
export function useData<T>(path: string) {
  const { t } = useI18n();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (err) {
      setError(errorMessage(t, err));
    }
  }, [path, t]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload };
}

export function Loading({ error, children, ready }: { error: string | null; ready: boolean; children: ReactNode }) {
  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!ready) return <Skeleton className="h-72" />;
  return <>{children}</>;
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) {
  return (
    <Card className="p-5">
      <p className="text-sm text-[var(--text-2)]">{label}</p>
      <p className="mt-1 text-3xl font-bold tabular-nums">{value}</p>
      {sub && <p className="mt-1 text-xs text-[var(--text-2)]">{sub}</p>}
    </Card>
  );
}

/** Horizontal bars for counts by category: one hue (magnitude), labels and values in text ink. */
export function Bars({ title, rows, render }: { title: string; rows: Record<string, number>; render?: (k: string) => ReactNode }) {
  const { t } = useI18n();
  const entries = Object.entries(rows).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map(([, v]) => v));
  return (
    <Card className="p-5">
      <h2 className="mb-4 font-semibold">{title}</h2>
      {entries.length === 0 ? (
        <p className="text-sm text-[var(--text-2)]">{t("admin.noData")}</p>
      ) : (
        <ul className="space-y-3">
          {entries.map(([k, v]) => (
            <li key={k}>
              <div className="mb-1 flex items-center justify-between gap-3 text-sm">
                <span>{render ? render(k) : k}</span>
                <span className="font-semibold tabular-nums">{v}</span>
              </div>
              <div className="h-2 rounded-full bg-[var(--surface-2)]" aria-hidden>
                <div className="h-2 rounded-full bg-[var(--series-1)]" style={{ width: `${Math.max(2, (v / max) * 100)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)]">
      <table className="w-full text-sm">
        <thead className="bg-[var(--surface-2)] text-[var(--text-2)]">
          <tr>{head.map((h) => <th key={h} scope="col" className="px-4 py-2.5 text-start font-medium whitespace-nowrap">{h}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
