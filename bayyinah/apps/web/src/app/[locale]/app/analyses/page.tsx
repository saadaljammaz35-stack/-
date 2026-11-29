"use client";

import type { Analysis } from "@bayyinah/contracts";
import { Badge, Button, EmptyState, LevelBadge, Skeleton } from "@bayyinah/ui";
import { History } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatDate, pct100 } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

const KINDS = ["", "audio", "video", "image", "text", "link", "case"] as const;

export default function HistoryPage() {
  const { t, href, locale } = useI18n();
  const [kind, setKind] = useState<string>("");
  const [items, setItems] = useState<Analysis[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(
    async (c: string | null) => {
      const q = new URLSearchParams({ limit: "20" });
      if (kind) q.set("kind", kind);
      if (c) q.set("cursor", c);
      const r = await api<{ items: Analysis[]; next_cursor: string | null }>(`/analyses?${q}`);
      setItems((prev) => (c && prev ? [...prev, ...r.items] : r.items));
      setCursor(r.next_cursor);
    },
    [kind],
  );
  useEffect(() => {
    setItems(null);
    void load(null);
  }, [load]);

  return (
    <div className="space-y-6">
      <h1 className="display text-2xl font-bold">{t("history.title")}</h1>
      <div role="group" aria-label={t("history.title")} className="flex flex-wrap gap-2">
        {KINDS.map((k) => (
          <button
            key={k || "all"}
            type="button"
            aria-pressed={kind === k}
            onClick={() => setKind(k)}
            className="pressable rounded-full border border-[var(--border)] px-3.5 py-1.5 text-sm aria-pressed:border-transparent aria-pressed:bg-[var(--brand)] aria-pressed:text-[var(--on-brand)]"
          >
            {k ? t(`kinds.${k}`) : t("history.filterAll")}
          </button>
        ))}
      </div>
      {items === null ? (
        <Skeleton className="h-64" />
      ) : items.length === 0 ? (
        <EmptyState icon={<History className="size-8" />} title={t("history.empty")} />
      ) : (
        <ul className="space-y-2">
          {items.map((a) => (
            <li key={a.id}>
              <Link href={href(`/app/analyses/${a.id}`)} className="flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 hover:bg-[var(--surface-2)]">
                <Badge>{t(`kinds.${a.kind}`)}</Badge>
                <span className="min-w-0 flex-1 truncate">{a.title || formatDate(a.created_at, locale)}</span>
                {a.indicator !== null && a.indicator !== undefined && <span className="text-sm tabular-nums text-[var(--text-2)]">{pct100(a.indicator)}</span>}
                {a.risk_level ? <LevelBadge size="sm" level={a.risk_level} label={t(`levels.${a.risk_level}`)} /> : <Badge>{t(`status.${a.status}`)}</Badge>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {cursor && (
        <Button
          variant="ghost"
          loading={loadingMore}
          onClick={async () => {
            setLoadingMore(true);
            await load(cursor);
            setLoadingMore(false);
          }}
        >
          {t("history.loadMore")}
        </Button>
      )}
    </div>
  );
}
