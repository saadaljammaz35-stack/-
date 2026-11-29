"use client";

import { Badge, Button } from "@bayyinah/ui";
import { Loading, Table, useData } from "@/components/Data";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

type Row = { id: string; email: string; display_name: string | null; status: string; roles: string[]; mfa_enabled: boolean; analyses: number; created_at: string };
const GRANTABLE = ["admin", "researcher", "privacy_officer"] as const;

export default function UsersPage() {
  const { t, locale } = useI18n();
  const { data, error, reload } = useData<{ items: Row[]; total: number }>("/admin/users");
  return (
    <Loading error={error} ready={!!data}>
      {data && (
        <div className="space-y-4">
          <h1 className="text-2xl font-bold">{t("admin.nav_users")} ({data.total})</h1>
          <Table head={[t("admin.email"), t("admin.roles"), t("admin.status"), "MFA", t("admin.analyses"), t("admin.created"), ""]}>
            {data.items.map((u) => (
              <tr key={u.id} className="border-t border-[var(--border)] align-top">
                <td className="px-4 py-3" dir="ltr">{u.email}</td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1">
                    {GRANTABLE.map((r) => {
                      const has = u.roles.includes(r);
                      return (
                        <button key={r} type="button" aria-pressed={has} onClick={async () => { await api(`/admin/users/${u.id}/roles`, { json: { role: r, action: has ? "revoke" : "grant" } }).catch(() => undefined); await reload(); }}
                          className="rounded-full border border-[var(--border)] px-2 py-0.5 text-xs aria-pressed:border-transparent aria-pressed:bg-[var(--brand)] aria-pressed:text-[var(--on-brand)]">
                          {r}
                        </button>
                      );
                    })}
                  </div>
                </td>
                <td className="px-4 py-3"><Badge tone={u.status === "active" ? "accent" : "danger"}>{u.status}</Badge></td>
                <td className="px-4 py-3">{u.mfa_enabled ? "✓" : "—"}</td>
                <td className="px-4 py-3 tabular-nums">{u.analyses}</td>
                <td className="px-4 py-3 whitespace-nowrap">{formatDate(u.created_at, locale)}</td>
                <td className="px-4 py-3">
                  <Button size="sm" variant={u.status === "active" ? "danger" : "ghost"} onClick={async () => { await api(`/admin/users/${u.id}/status`, { json: { status: u.status === "active" ? "disabled" : "active" } }).catch(() => undefined); await reload(); }}>
                    {u.status === "active" ? t("admin.disable") : t("admin.enable")}
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        </div>
      )}
    </Loading>
  );
}
