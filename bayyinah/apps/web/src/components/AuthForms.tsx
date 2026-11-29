"use client";

import type { SessionOut } from "@bayyinah/contracts";
import { safeNextPath } from "@bayyinah/security";
import { Alert, Button, Card, Checkbox, Field, Input } from "@bayyinah/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

function errorText(t: (k: string) => string, err: unknown): string {
  if (err instanceof ApiError) {
    const known = ["invalid_credentials", "account_locked", "email_taken", "weak_password", "rate_limited"];
    if (known.includes(err.code)) return t(`auth.errors.${err.code}`);
    if (err.code === "network_error") return t("common.errorNetwork");
  }
  return t("common.errorGeneric");
}

export function LoginForm() {
  const { t, href } = useI18n();
  const { setUser } = useAuth();
  const router = useRouter();
  const next = safeNextPath(useSearchParams().get("next"), href("/app"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mfa, setMfa] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      if (!mfa) {
        const s = await api<SessionOut>("/auth/login", { json: { email: fd.get("email"), password: fd.get("password"), client: "web" } });
        if (s.mfa_required) {
          setMfa(true);
          return;
        }
        setUser(s.user);
      } else {
        setUser(await api("/auth/mfa/verify", { json: { code: String(fd.get("code") ?? "").trim() } }));
      }
      router.replace(next);
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="rise p-7">
      <h1 className="text-2xl font-bold">{mfa ? t("auth.mfaTitle") : t("auth.loginTitle")}</h1>
      <form onSubmit={submit} className="mt-6 space-y-4">
        {!mfa ? (
          <>
            <Field id="email" label={t("auth.email")}>
              <Input id="email" name="email" type="email" autoComplete="username" required dir="ltr" />
            </Field>
            <Field id="password" label={t("auth.password")}>
              <Input id="password" name="password" type="password" autoComplete="current-password" required dir="ltr" />
            </Field>
          </>
        ) : (
          <Field id="code" label={t("auth.mfaCode")}>
            <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,8}" required dir="ltr" autoFocus />
          </Field>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        <Button type="submit" loading={busy} className="w-full">
          {mfa ? t("auth.mfaSubmit") : t("auth.submitLogin")}
        </Button>
      </form>
      <p className="mt-5 text-center text-sm text-[var(--text-2)]">
        {t("auth.noAccount")}{" "}
        <Link className="font-semibold text-[var(--accent-ink)] hover:underline" href={href("/register")}>
          {t("nav.register")}
        </Link>
      </p>
    </Card>
  );
}

export function RegisterForm() {
  const { t, href, locale } = useI18n();
  const { setUser } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [minor, setMinor] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const s = await api<SessionOut>("/auth/register", {
        json: {
          email: fd.get("email"),
          password: fd.get("password"),
          display_name: fd.get("display_name"),
          locale,
          accept_terms: terms,
          accept_privacy_notice: privacy,
          is_minor: minor,
          client: "web",
        },
      });
      setUser(s.user);
      router.replace(minor ? href("/app/settings") : href("/app"));
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="rise p-7">
      <h1 className="text-2xl font-bold">{t("auth.registerTitle")}</h1>
      <form onSubmit={submit} className="mt-6 space-y-4">
        <Field id="display_name" label={t("auth.displayName")}>
          <Input id="display_name" name="display_name" required maxLength={80} autoComplete="nickname" />
        </Field>
        <Field id="email" label={t("auth.email")}>
          <Input id="email" name="email" type="email" required autoComplete="email" dir="ltr" />
        </Field>
        <Field id="password" label={t("auth.password")} hint={t("auth.passwordHint")}>
          <Input id="password" name="password" type="password" required minLength={10} autoComplete="new-password" dir="ltr" />
        </Field>
        <Checkbox checked={terms} onChange={setTerms} label={t("auth.acceptTerms")} required />
        <Checkbox
          checked={privacy}
          onChange={setPrivacy}
          required
          label={
            <>
              {t("auth.acceptPrivacy")}{" "}
              <Link href={href("/privacy")} className="text-[var(--accent-ink)] underline" target="_blank">
                ({t("nav.privacy")})
              </Link>
            </>
          }
        />
        <Checkbox checked={minor} onChange={setMinor} label={t("auth.isMinor")} />
        {error && <Alert tone="danger">{error}</Alert>}
        <Button type="submit" loading={busy} disabled={!terms || !privacy} className="w-full">
          {t("auth.submitRegister")}
        </Button>
      </form>
      <p className="mt-5 text-center text-sm text-[var(--text-2)]">
        {t("auth.haveAccount")}{" "}
        <Link className="font-semibold text-[var(--accent-ink)] hover:underline" href={href("/login")}>
          {t("nav.login")}
        </Link>
      </p>
    </Card>
  );
}
