"use client";

import type { TrustContact, VerificationRequest } from "@bayyinah/contracts";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Skeleton, Textarea } from "@bayyinah/ui";
import { Copy, KeyRound, ShieldCheck, Users } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type FormEvent, Suspense, useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

type Contacts = { contacts: TrustContact[]; trusted_by: TrustContact[] };
type Requests = { outgoing: VerificationRequest[]; incoming: VerificationRequest[] };

export default function TrustPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <TrustCircle />
    </Suspense>
  );
}

function TrustCircle() {
  const { t, pick, locale } = useI18n();
  const caseId = useSearchParams().get("case");
  const [contacts, setContacts] = useState<Contacts | null>(null);
  const [requests, setRequests] = useState<Requests | null>(null);
  const [invite, setInvite] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [c, r] = await Promise.all([api<Contacts>("/trust/contacts"), api<Requests>("/trust/requests")]);
      setContacts(c);
      setRequests(r);
    } catch (err) {
      setError(errorMessage(t, err));
    }
  }, [t]);
  useEffect(() => {
    void refresh();
    const id = setInterval(refresh, 5000);
    return () => clearInterval(id);
  }, [refresh]);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(null);
    }
  };

  const active = contacts?.contacts.filter((c) => c.status === "active") ?? [];

  return (
    <div className="space-y-6">
      <h1 className="display text-2xl font-bold">{t("trust.title")}</h1>
      <p className="text-[var(--text-2)]">{t("trust.lead")}</p>
      <Alert tone="info">{t("trust.how")}</Alert>
      {error && <Alert tone="danger">{error}</Alert>}

      {!contacts || !requests ? (
        <Skeleton className="h-96" />
      ) : (
        <>
          {requests.incoming.some((r) => r.status === "pending" || r.challenge_code) && (
            <section aria-labelledby="incoming" className="space-y-3">
              <h2 id="incoming" className="text-lg font-semibold">{t("trust.incoming")}</h2>
              {requests.incoming.filter((r) => r.status === "pending" || r.challenge_code).map((r) => (
                <Card key={r.id} className="space-y-4 border-[color-mix(in_srgb,var(--warn-ink)_40%,transparent)] p-6">
                  <p className="text-sm text-[var(--text-2)]">{t("trust.requestFrom", { name: r.requester_display_name ?? "—" })} · {formatDate(r.created_at, locale)}</p>
                  <p className="font-medium" dir="auto">{r.summary}</p>
                  {r.challenge_code && (
                    <div className="rounded-2xl bg-[var(--surface-2)] p-4 text-center">
                      <p className="text-sm text-[var(--text-2)]">{t("trust.yourCode")}</p>
                      <p className="mt-1 font-mono text-4xl font-bold tracking-[0.3em]" dir="ltr" aria-live="polite">{r.challenge_code}</p>
                      <p className="mt-2 text-xs text-[var(--text-2)]">{t("trust.codeOnlyHere")}</p>
                    </div>
                  )}
                  {r.status === "pending" && (
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" loading={busy === `c-${r.id}`} onClick={() => run(`c-${r.id}`, () => api(`/trust/requests/${r.id}/respond`, { json: { response: "confirm" } }))}>
                        {t("trust.confirmSent")}
                      </Button>
                      <Button variant="danger" loading={busy === `d-${r.id}`} onClick={() => run(`d-${r.id}`, () => api(`/trust/requests/${r.id}/respond`, { json: { response: "deny" } }))}>
                        {t("trust.denySent")}
                      </Button>
                    </div>
                  )}
                </Card>
              ))}
            </section>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="space-y-4 p-6">
              <h2 className="flex items-center gap-2 font-semibold"><Users aria-hidden className="size-5" />{t("trust.contacts")}</h2>
              {contacts.contacts.length === 0 ? (
                <p className="text-sm text-[var(--text-2)]">{t("trust.noContacts")}</p>
              ) : (
                <ul className="space-y-2">
                  {contacts.contacts.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] p-3 text-sm">
                      <span>
                        <span className="font-medium">{c.label}</span>
                        {c.person_display_name && <span className="text-[var(--text-2)]"> · {c.person_display_name}</span>}
                      </span>
                      <span className="flex items-center gap-2">
                        <Badge tone={c.status === "active" ? "accent" : "neutral"}>{t(`trust.states.${c.status}`)}</Badge>
                        <button type="button" className="text-xs text-[var(--danger-ink)] hover:underline" onClick={() => run(`r-${c.id}`, () => api(`/trust/contacts/${c.id}`, { method: "DELETE" }))}>
                          {t("trust.revoke")}
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e: FormEvent<HTMLFormElement>) => {
                  e.preventDefault();
                  const label = String(new FormData(e.currentTarget).get("label") ?? "").trim();
                  if (!label) return;
                  const form = e.currentTarget;
                  void run("invite", async () => {
                    const r = await api<TrustContact>("/trust/contacts", { json: { label } });
                    setInvite(r.invite_code ?? null);
                    setCopied(false);
                    form.reset();
                  });
                }}
              >
                <div className="min-w-48 flex-1">
                  <Field id="label" label={t("trust.label")}>
                    <Input id="label" name="label" maxLength={60} required />
                  </Field>
                </div>
                <Button type="submit" loading={busy === "invite"}>{t("trust.createInvite")}</Button>
              </form>
              {invite && (
                <div className="rounded-2xl border border-[var(--accent-ink)] bg-[var(--accent-soft)] p-4">
                  <p className="text-sm">{t("trust.inviteCode")}</p>
                  <div className="mt-1 flex items-center gap-3">
                    <code className="font-mono text-2xl font-bold tracking-widest" dir="ltr">{invite}</code>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--accent-ink)]"
                      onClick={async () => {
                        await navigator.clipboard.writeText(invite);
                        setCopied(true);
                      }}
                    >
                      <Copy aria-hidden className="size-4" />
                      {copied ? t("common.copied") : t("common.copy")}
                    </button>
                  </div>
                  <p className="mt-2 text-xs text-[var(--text-2)]">{t("trust.inviteNote")}</p>
                </div>
              )}
            </Card>

            <Card className="space-y-4 p-6">
              <h2 className="flex items-center gap-2 font-semibold"><KeyRound aria-hidden className="size-5" />{t("trust.redeemTitle")}</h2>
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e: FormEvent<HTMLFormElement>) => {
                  e.preventDefault();
                  const code = String(new FormData(e.currentTarget).get("code") ?? "").trim();
                  const form = e.currentTarget;
                  void run("redeem", async () => {
                    await api("/trust/contacts/redeem", { json: { code } });
                    form.reset();
                  });
                }}
              >
                <div className="min-w-48 flex-1">
                  <Field id="code" label={t("trust.redeemCode")}>
                    <Input id="code" name="code" required minLength={6} maxLength={20} dir="ltr" autoComplete="off" className="font-mono uppercase" />
                  </Field>
                </div>
                <Button type="submit" variant="secondary" loading={busy === "redeem"}>{t("trust.redeem")}</Button>
              </form>
              <h3 className="pt-2 text-sm font-semibold">{t("trust.trustedBy")}</h3>
              {contacts.trusted_by.length === 0 ? (
                <p className="text-sm text-[var(--text-2)]">{t("common.none")}</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {contacts.trusted_by.map((c) => (
                    <li key={c.id} className="flex items-center justify-between rounded-xl border border-[var(--border)] p-3">
                      {c.person_display_name}
                      <button type="button" className="text-xs text-[var(--danger-ink)] hover:underline" onClick={() => run(`r-${c.id}`, () => api(`/trust/contacts/${c.id}`, { method: "DELETE" }))}>
                        {t("trust.revoke")}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <Card className="space-y-4 p-6">
            <h2 className="flex items-center gap-2 font-semibold"><ShieldCheck aria-hidden className="size-5" />{t("trust.newRequest")}</h2>
            {active.length === 0 ? (
              <EmptyState title={t("trust.noContacts")} />
            ) : (
              <form
                className="space-y-3"
                onSubmit={(e: FormEvent<HTMLFormElement>) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  const form = e.currentTarget;
                  void run("request", async () => {
                    await api("/trust/requests", { json: { contact_id: fd.get("contact"), summary: fd.get("summary"), case_id: caseId || null }, idempotent: true });
                    form.reset();
                  });
                }}
              >
                <Field id="contact" label={t("trust.contacts")}>
                  <select id="contact" name="contact" className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3" required>
                    {active.map((c) => (
                      <option key={c.id} value={c.id}>{c.label} {c.person_display_name ? `· ${c.person_display_name}` : ""}</option>
                    ))}
                  </select>
                </Field>
                <Field id="summary" label={t("trust.summary")}>
                  <Textarea id="summary" name="summary" required minLength={3} maxLength={280} placeholder={t("trust.summaryPlaceholder")} className="min-h-20" dir="auto" />
                </Field>
                <Button type="submit" loading={busy === "request"}>{t("trust.send")}</Button>
              </form>
            )}
          </Card>

          <section aria-labelledby="outgoing" className="space-y-3">
            <h2 id="outgoing" className="text-lg font-semibold">{t("trust.outgoing")}</h2>
            {requests.outgoing.length === 0 && <p className="text-sm text-[var(--text-2)]">{t("common.none")}</p>}
            {requests.outgoing.map((r) => (
              <Card key={r.id} className="space-y-3 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{r.contact_label}</span>
                  <Badge tone={r.status === "denied" || r.status === "challenge_failed" ? "danger" : r.status === "pending" ? "warn" : "neutral"}>
                    {t(`result.identityStatus.${r.status === "cancelled" ? "expired" : r.status}`)}
                  </Badge>
                </div>
                <p className="text-sm text-[var(--text-2)]" dir="auto">{r.summary}</p>
                {(r.status === "pending" || r.status === "confirmed") && (
                  <ChallengeForm request={r} onDone={refresh} />
                )}
                <p className="text-xs text-[var(--text-2)]">{pick(r.note)}</p>
              </Card>
            ))}
          </section>
        </>
      )}
    </div>
  );
}

function ChallengeForm({ request, onDone }: { request: VerificationRequest; onDone: () => void }) {
  const { t } = useI18n();
  const [result, setResult] = useState<{ matched: boolean; attempts_left: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const code = String(new FormData(e.currentTarget).get("code") ?? "");
          setBusy(true);
          setError(null);
          try {
            setResult(await api(`/trust/requests/${request.id}/challenge`, { json: { code } }));
            onDone();
          } catch (err) {
            setError(errorMessage(t, err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="w-40">
          <Field id={`ch-${request.id}`} label={t("trust.enterCode")}>
            <Input id={`ch-${request.id}`} name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required dir="ltr" className="font-mono tracking-widest" autoComplete="off" />
          </Field>
        </div>
        <Button type="submit" size="sm" loading={busy}>{t("trust.check")}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={async () => { await api(`/trust/requests/${request.id}/no-code`, { method: "POST" }).catch(() => undefined); onDone(); }}>
          {t("trust.noCode")}
        </Button>
      </form>
      {result && (
        <Alert tone={result.matched ? "info" : "danger"}>{result.matched ? t("trust.match") : t("trust.noMatch", { n: result.attempts_left })}</Alert>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
    </div>
  );
}
