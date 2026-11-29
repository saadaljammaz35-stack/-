"use client";

import type { SessionOut, User } from "@bayyinah/contracts";
import { Alert, Button, Card, Field, Input, Logo, Spinner } from "@bayyinah/ui";
import { BarChart3, Boxes, FlaskConical, LogOut, MessageSquareWarning, ScrollText, ShieldAlert, UserCog, UserX } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useI18n } from "@/lib/i18n";
import { LanguageSwitch, ThemeToggle } from "./Preferences";

const ADMIN_ROLES = ["admin", "researcher", "privacy_officer"];
const NAV = [
  ["", "admin.nav_overview", BarChart3, ["admin", "researcher"]],
  ["/users", "admin.nav_users", UserCog, ["admin"]],
  ["/models", "admin.nav_models", Boxes, ["admin", "researcher"]],
  ["/privacy", "admin.nav_privacy", UserX, ["admin", "privacy_officer"]],
  ["/reports", "admin.nav_reports", MessageSquareWarning, ["admin"]],
  ["/audit", "admin.nav_audit", ScrollText, ["admin"]],
  ["/security", "admin.nav_security", ShieldAlert, ["admin"]],
  ["/research", "admin.nav_research", FlaskConical, ["admin", "researcher"]],
] as const;

type Phase = "loading" | "login" | "noaccess" | "mfa_verify" | "mfa_setup" | "ready";

export function AdminGate({ children }: { children: ReactNode }) {
  const { t, locale } = useI18n();
  const pathname = usePathname() ?? "";
  const [phase, setPhase] = useState<Phase>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const evaluate = useCallback(async () => {
    const { user: u } = await api<{ user: User | null }>("/auth/session");
    setUser(u);
    if (!u) return setPhase("login");
    if (!u.roles.some((r) => ADMIN_ROLES.includes(r))) return setPhase("noaccess");
    try {
      await api(u.roles.includes("privacy_officer") && !u.roles.includes("admin") && !u.roles.includes("researcher") ? "/admin/privacy-requests" : "/admin/models");
      setPhase("ready");
    } catch (err) {
      if (err instanceof ApiError && err.code === "mfa_required") setPhase(u.mfa_enabled ? "mfa_verify" : "mfa_setup");
      else setPhase("noaccess");
    }
  }, []);
  useEffect(() => {
    void evaluate();
  }, [evaluate]);

  const submit = async (e: FormEvent<HTMLFormElement>, fn: (fd: FormData) => Promise<unknown>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await fn(new FormData(e.currentTarget));
      await evaluate();
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  };

  if (phase === "loading") return <div className="flex min-h-dvh items-center justify-center"><Spinner label={t("common.loading")} /></div>;

  if (phase !== "ready") {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4">
        <div className="flex items-center justify-between">
          <Logo size={34} label={t("meta.name")} />
          <div className="flex gap-1"><LanguageSwitch /><ThemeToggle /></div>
        </div>
        <Card className="space-y-4 p-7">
          <h1 className="text-xl font-bold">{t("admin.loginTitle")}</h1>
          {error && <Alert tone="danger">{error}</Alert>}
          {phase === "login" && (
            <form className="space-y-4" onSubmit={(e) => submit(e, (fd) => api<SessionOut>("/auth/login", { json: { email: fd.get("email"), password: fd.get("password"), client: "admin" } }))}>
              <Field id="email" label={t("auth.email")}><Input id="email" name="email" type="email" required dir="ltr" autoComplete="username" /></Field>
              <Field id="password" label={t("auth.password")}><Input id="password" name="password" type="password" required dir="ltr" autoComplete="current-password" /></Field>
              <Button type="submit" loading={busy} className="w-full">{t("auth.submitLogin")}</Button>
            </form>
          )}
          {phase === "noaccess" && (
            <>
              <Alert tone="danger">{t("admin.noAccess")}</Alert>
              <Button variant="ghost" onClick={async () => { await api("/auth/logout", { method: "POST" }).catch(() => undefined); await evaluate(); }}>{t("nav.logout")}</Button>
            </>
          )}
          {phase === "mfa_verify" && (
            <form className="space-y-4" onSubmit={(e) => submit(e, (fd) => api("/auth/mfa/verify", { json: { code: fd.get("code") } }))}>
              <Alert tone="info">{t("admin.mfaRequired")}</Alert>
              <Field id="code" label={t("auth.mfaCode")}><Input id="code" name="code" inputMode="numeric" pattern="[0-9]{6}" required dir="ltr" autoComplete="one-time-code" /></Field>
              <Button type="submit" loading={busy} className="w-full">{t("auth.mfaSubmit")}</Button>
            </form>
          )}
          {phase === "mfa_setup" && (
            <div className="space-y-4">
              <Alert tone="info">{t("admin.mfaRequired")}</Alert>
              {!secret ? (
                <Button onClick={async () => setSecret((await api<{ secret: string }>("/auth/mfa/setup", { method: "POST" })).secret)}>{t("settings.mfaSetup")}</Button>
              ) : (
                <form className="space-y-3" onSubmit={(e) => submit(e, (fd) => api("/auth/mfa/enable", { json: { code: fd.get("code") } }))}>
                  <p className="text-sm text-[var(--text-2)]">{t("admin.mfaSetupLead")}</p>
                  <code className="block rounded-xl bg-[var(--surface-2)] p-3 font-mono text-sm break-all" dir="ltr">{secret}</code>
                  <Field id="code" label={t("auth.mfaCode")}><Input id="code" name="code" inputMode="numeric" pattern="[0-9]{6}" required dir="ltr" /></Field>
                  <Button type="submit" loading={busy} className="w-full">{t("auth.mfaSubmit")}</Button>
                </form>
              )}
            </div>
          )}
        </Card>
      </main>
    );
  }

  const roles = user?.roles ?? [];
  const base = `/${locale}`;
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_1fr]">
      <aside className="border-e border-[var(--border)] bg-[var(--surface)] p-4 lg:sticky lg:top-0 lg:h-dvh">
        <div className="mb-5 flex items-center justify-between lg:block">
          <Logo size={30} label={t("meta.name")} />
          <p className="mt-2 text-xs font-semibold text-[var(--accent-ink)]">{t("admin.title")}</p>
        </div>
        <nav aria-label="admin">
          <ul className="flex flex-wrap gap-1 lg:block lg:space-y-1">
            {NAV.filter(([, , , allowed]) => allowed.some((r) => roles.includes(r))).map(([p, k, Icon]) => {
              const active = p === "" ? pathname === base : pathname.startsWith(`${base}${p}`);
              return (
                <li key={p}>
                  <Link href={`${base}${p}`} aria-current={active ? "page" : undefined} className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-[var(--text-2)] hover:bg-[var(--surface-2)] aria-[current=page]:bg-[var(--accent-soft)] aria-[current=page]:font-semibold aria-[current=page]:text-[var(--text)]">
                    <Icon aria-hidden className="size-4" />
                    {t(k)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="mt-6 border-t border-[var(--border)] pt-4 text-sm">
          <p className="truncate" dir="ltr">{user?.email}</p>
          <div className="mt-2 flex items-center gap-1">
            <LanguageSwitch />
            <ThemeToggle />
            <button type="button" aria-label={t("nav.logout")} className="pressable inline-flex size-10 items-center justify-center rounded-full hover:bg-[var(--surface-2)]" onClick={async () => { await api("/auth/logout", { method: "POST" }).catch(() => undefined); await evaluate(); }}>
              <LogOut aria-hidden className="size-5 rtl:-scale-x-100" />
            </button>
          </div>
        </div>
      </aside>
      <main id="main" className="min-w-0 px-4 py-8 sm:px-8">
        <p className="mb-6 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-xs text-[var(--text-2)]">{t("admin.noContent")}</p>
        {children}
      </main>
    </div>
  );
}
