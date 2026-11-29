"use client";

import { Badge, Button, Card } from "@bayyinah/ui";
import { Loading, useData } from "@/components/Data";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

type Feedback = { id: string; type: string; comment: string | null; status: string; case_id: string | null; created_at: string };
type Message = { id: string; name: string; email: string; topic: string; message: string; status: string; created_at: string };

function StatusActions({ status, onChange }: { status: string; onChange: (s: "triaged" | "closed") => void }) {
  const { t } = useI18n();
  return (
    <div className="flex gap-2">
      {status === "open" && <Button size="sm" variant="ghost" onClick={() => onChange("triaged")}>{t("admin.markTriaged")}</Button>}
      {status !== "closed" && <Button size="sm" variant="ghost" onClick={() => onChange("closed")}>{t("admin.markClosed")}</Button>}
    </div>
  );
}

/**
 * Feedback users chose to send about a result, and public contact-form messages.
 * The case id is shown for correlation only — admins cannot open users' analyses or files.
 */
export default function ReportsPage() {
  const { t, locale } = useI18n();
  const fb = useData<{ items: Feedback[] }>("/admin/feedback");
  const msgs = useData<{ items: Message[] }>("/admin/contact-messages");
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold">{t("admin.nav_reports")}</h1>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("admin.feedback")}</h2>
        <Loading error={fb.error} ready={!!fb.data}>
          {fb.data && fb.data.items.length === 0 && <p className="text-[var(--text-2)]">{t("admin.noData")}</p>}
          <div className="grid gap-3 lg:grid-cols-2">
            {fb.data?.items.map((f) => (
              <Card key={f.id} className="space-y-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2"><Badge>{f.type}</Badge><Badge tone={f.status === "closed" ? "neutral" : "accent"}>{f.status}</Badge></div>
                  <span className="text-xs text-[var(--text-2)]">{formatDate(f.created_at, locale)}</span>
                </div>
                {f.comment && <p className="text-sm whitespace-pre-wrap">{f.comment}</p>}
                {f.case_id && <p className="font-mono text-xs text-[var(--text-2)]" dir="ltr">case {f.case_id.slice(0, 8)}…</p>}
                <StatusActions status={f.status} onChange={async (s) => { await api(`/admin/feedback/${f.id}`, { method: "PATCH", json: { status: s } }).catch(() => undefined); await fb.reload(); }} />
              </Card>
            ))}
          </div>
        </Loading>
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("admin.messages")}</h2>
        <Loading error={msgs.error} ready={!!msgs.data}>
          {msgs.data && msgs.data.items.length === 0 && <p className="text-[var(--text-2)]">{t("admin.noData")}</p>}
          <div className="grid gap-3 lg:grid-cols-2">
            {msgs.data?.items.map((m) => (
              <Card key={m.id} className="space-y-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2"><Badge>{m.topic}</Badge><Badge tone={m.status === "closed" ? "neutral" : "accent"}>{m.status}</Badge></div>
                  <span className="text-xs text-[var(--text-2)]">{formatDate(m.created_at, locale)}</span>
                </div>
                <p className="text-sm font-medium">{m.name} · <span dir="ltr">{m.email}</span></p>
                <p className="text-sm whitespace-pre-wrap">{m.message}</p>
                <StatusActions status={m.status} onChange={async (s) => { await api(`/admin/contact-messages/${m.id}`, { method: "PATCH", json: { status: s } }).catch(() => undefined); await msgs.reload(); }} />
              </Card>
            ))}
          </div>
        </Loading>
      </section>
    </div>
  );
}
