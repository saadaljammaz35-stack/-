"use client";

import type { User } from "@bayyinah/contracts";
import { Alert, Button, Card, Checkbox, ConfirmDialog, Field, Input } from "@bayyinah/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { applyTheme } from "@/components/Preferences";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { useI18n } from "@/lib/i18n";

export default function SettingsPage() {
  const { t, href, locale } = useI18n();
  const { user, setUser, refresh } = useAuth();
  const router = useRouter();
  const [msg, setMsg] = useState<{ tone: "info" | "danger"; text: string } | null>(null);
  const [mfaSecret, setMfaSecret] = useState<string | null>(null);
  const [exportUrl, setExportUrl] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"analyses" | "account" | null>(null);
  const [delPassword, setDelPassword] = useState("");
  const [delWord, setDelWord] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [guardian, setGuardian] = useState(false);
  if (!user) return null;

  const act = async (key: string, fn: () => Promise<void>, ok?: string) => {
    setBusy(key);
    setMsg(null);
    try {
      await fn();
      if (ok) setMsg({ tone: "info", text: ok });
    } catch (err) {
      setMsg({ tone: "danger", text: errorMessage(t, err) });
    } finally {
      setBusy(null);
    }
  };

  async function saveProfile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    await act(
      "profile",
      async () => {
        const u = await api<User>("/auth/me", {
          method: "PATCH",
          json: {
            display_name: fd.get("display_name"),
            locale: fd.get("locale"),
            theme: fd.get("theme"),
            text_scale: Number(fd.get("text_scale")),
            reduced_motion: fd.get("reduced_motion") === "on",
          },
        });
        setUser(u);
        applyTheme(u.theme);
        if (u.locale !== locale) router.replace(`/${u.locale}/app/settings`);
      },
      t("common.saved"),
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="display text-2xl font-bold">{t("settings.title")}</h1>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}

      {user.is_minor && !user.guardian_consent && (
        <Card className="space-y-4 border-[color-mix(in_srgb,var(--warn-ink)_40%,transparent)] p-6">
          <h2 className="font-semibold">{t("settings.guardian")}</h2>
          <form
            className="space-y-3"
            onSubmit={(e: FormEvent<HTMLFormElement>) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              void act("guardian", async () => {
                setUser(await api<User>("/auth/guardian-consent", { json: { guardian_name: fd.get("guardian_name"), relationship: fd.get("relationship"), confirm: guardian } }));
              }, t("settings.guardianDone"));
            }}
          >
            <Field id="guardian_name" label={t("settings.guardianName")}>
              <Input id="guardian_name" name="guardian_name" required minLength={2} maxLength={80} />
            </Field>
            <Field id="relationship" label={t("settings.guardianRelation")}>
              <select id="relationship" name="relationship" className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3">
                <option value="parent">{t("settings.parent")}</option>
                <option value="legal_guardian">{t("settings.legalGuardian")}</option>
              </select>
            </Field>
            <Checkbox checked={guardian} onChange={setGuardian} label={t("settings.guardianConfirm")} required />
            <Button type="submit" disabled={!guardian} loading={busy === "guardian"}>{t("common.save")}</Button>
          </form>
        </Card>
      )}

      <Card className="p-6">
        <h2 className="font-semibold">{t("settings.account")}</h2>
        <form onSubmit={saveProfile} className="mt-4 space-y-4">
          <Field id="display_name" label={t("settings.displayName")}>
            <Input id="display_name" name="display_name" defaultValue={user.display_name} maxLength={80} required />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="locale" label={t("settings.language")}>
              <select id="locale" name="locale" defaultValue={user.locale} className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3">
                <option value="ar">العربية</option>
                <option value="en">English</option>
              </select>
            </Field>
            <Field id="theme" label={t("settings.theme")}>
              <select id="theme" name="theme" defaultValue={user.theme} className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3">
                <option value="system">{t("nav.themeSystem")}</option>
                <option value="light">{t("nav.themeLight")}</option>
                <option value="dark">{t("nav.themeDark")}</option>
              </select>
            </Field>
          </div>
          <Field id="text_scale" label={`${t("settings.textScale")} (${Math.round(user.text_scale * 100)}%)`}>
            <input id="text_scale" name="text_scale" type="range" min={0.8} max={2} step={0.1} defaultValue={user.text_scale} className="w-full accent-[var(--accent-ink)]" />
          </Field>
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" name="reduced_motion" defaultChecked={user.reduced_motion} className="size-5 accent-[var(--accent-ink)]" />
            {t("settings.reducedMotion")}
          </label>
          <Button type="submit" loading={busy === "profile"}>{t("common.save")}</Button>
        </form>
      </Card>

      <Card className="space-y-5 p-6">
        <h2 className="font-semibold">{t("settings.security")}</h2>
        <form
          className="space-y-3"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const form = e.currentTarget;
            void act("password", async () => {
              await api("/auth/password", { json: { current_password: fd.get("current"), new_password: fd.get("new") } });
              form.reset();
            }, t("common.saved"));
          }}
        >
          <p className="text-sm font-medium">{t("settings.changePassword")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="current" label={t("settings.currentPassword")}>
              <Input id="current" name="current" type="password" autoComplete="current-password" required dir="ltr" />
            </Field>
            <Field id="new" label={t("settings.newPassword")} hint={t("auth.passwordHint")}>
              <Input id="new" name="new" type="password" autoComplete="new-password" minLength={10} required dir="ltr" />
            </Field>
          </div>
          <Button type="submit" variant="ghost" loading={busy === "password"}>{t("settings.changePassword")}</Button>
        </form>

        <div className="space-y-3 border-t border-[var(--border)] pt-5">
          <p className="text-sm font-medium">{t("settings.mfa")}: {user.mfa_enabled ? t("settings.mfaEnabled") : "—"}</p>
          {!user.mfa_enabled && !mfaSecret && (
            <Button variant="ghost" loading={busy === "mfa"} onClick={() => act("mfa", async () => setMfaSecret((await api<{ secret: string }>("/auth/mfa/setup", { method: "POST" })).secret))}>
              {t("settings.mfaSetup")}
            </Button>
          )}
          {mfaSecret && (
            <form
              className="space-y-3"
              onSubmit={(e: FormEvent<HTMLFormElement>) => {
                e.preventDefault();
                const code = String(new FormData(e.currentTarget).get("mfa_code") ?? "");
                void act("mfa-enable", async () => {
                  setUser(await api<User>("/auth/mfa/enable", { json: { code } }));
                  setMfaSecret(null);
                }, t("common.saved"));
              }}
            >
              <p className="text-sm text-[var(--text-2)]">{t("settings.mfaScan")}</p>
              <code className="block rounded-xl bg-[var(--surface-2)] p-3 font-mono text-sm break-all" dir="ltr">{mfaSecret}</code>
              <Field id="mfa_code" label={t("auth.mfaCode")}>
                <Input id="mfa_code" name="mfa_code" inputMode="numeric" pattern="[0-9]{6}" required dir="ltr" autoComplete="one-time-code" />
              </Field>
              <Button type="submit" loading={busy === "mfa-enable"}>{t("auth.mfaSubmit")}</Button>
            </form>
          )}
        </div>
        <div className="border-t border-[var(--border)] pt-5">
          <Button
            variant="ghost"
            loading={busy === "logout-all"}
            onClick={() => act("logout-all", async () => {
              await api("/auth/logout-all", { method: "POST" });
              await refresh();
              router.replace(href("/login"));
            })}
          >
            {t("settings.logoutAll")}
          </Button>
        </div>
      </Card>

      <Card className="space-y-4 p-6">
        <h2 className="font-semibold">{t("settings.privacy")}</h2>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="ghost" loading={busy === "export"} onClick={() => act("export", async () => setExportUrl((await api<{ download: string }>("/privacy/export", { method: "POST" })).download))}>
            {t("settings.export")}
          </Button>
          {exportUrl && (
            <a href={exportUrl} className="font-semibold text-[var(--accent-ink)] underline">
              {t("settings.exportReady")} — {t("settings.download")}
            </a>
          )}
        </div>
        <div className="flex flex-wrap gap-3 border-t border-[var(--border)] pt-4">
          <Button variant="danger" onClick={() => setConfirm("analyses")}>{t("settings.deleteAnalyses")}</Button>
          <Button variant="danger" onClick={() => setConfirm("account")}>{t("settings.deleteAccount")}</Button>
        </div>
      </Card>

      <ConfirmDialog
        open={confirm !== null}
        title={confirm === "account" ? t("settings.deleteAccount") : t("settings.deleteAnalyses")}
        body={confirm === "account" ? t("settings.deleteAccountConfirm") : t("settings.deleteAnalysesConfirm")}
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
        busy={busy === "delete"}
        onCancel={() => {
          setConfirm(null);
          setDelPassword("");
          setDelWord("");
        }}
        onConfirm={() =>
          act("delete", async () => {
            if (confirm === "account") {
              if (delWord !== "DELETE") throw new Error("confirm");
              await api("/privacy/delete", { json: { scope: "account", confirm: "DELETE", password: delPassword } });
              setUser(null);
              router.replace(href("/"));
            } else {
              await api("/privacy/delete", { json: { scope: "analyses", confirm: "DELETE" } });
              setConfirm(null);
            }
          }, confirm === "analyses" ? t("result.deleted") : undefined)
        }
      >
        {confirm === "account" && (
          <div className="space-y-3">
            <Field id="del-pw" label={t("auth.password")}>
              <Input id="del-pw" type="password" value={delPassword} onChange={(e) => setDelPassword(e.target.value)} autoComplete="current-password" dir="ltr" />
            </Field>
            <Field id="del-word" label={t("settings.typeDelete")}>
              <Input id="del-word" value={delWord} onChange={(e) => setDelWord(e.target.value)} dir="ltr" autoComplete="off" />
            </Field>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
