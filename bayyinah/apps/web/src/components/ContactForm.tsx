"use client";

import { Alert, Button, Field, Input, Textarea } from "@bayyinah/ui";
import { type FormEvent, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

const TOPICS = ["general", "research", "partnership", "privacy", "security", "media"] as const;

export function ContactForm() {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setState("sending");
    setError(null);
    try {
      await api("/contact", {
        json: { name: fd.get("name"), email: fd.get("email"), topic: fd.get("topic"), message: fd.get("message"), website: fd.get("website") || null },
      });
      setState("sent");
    } catch (err) {
      setState("error");
      setError(err instanceof ApiError && err.code === "rate_limited" ? t("auth.errors.rate_limited") : t("common.errorGeneric"));
    }
  }
  if (state === "sent") return <Alert tone="info" title={t("contact.sent")} />;
  return (
    <form onSubmit={submit} className="space-y-4 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-6" noValidate={false}>
      <Field id="c-name" label={t("contact.name")}>
        <Input id="c-name" name="name" required maxLength={80} autoComplete="name" />
      </Field>
      <Field id="c-email" label={t("contact.email")}>
        <Input id="c-email" name="email" type="email" required autoComplete="email" dir="ltr" />
      </Field>
      <Field id="c-topic" label={t("contact.topic")}>
        <select id="c-topic" name="topic" className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3" defaultValue="general">
          {TOPICS.map((k) => (
            <option key={k} value={k}>
              {t(`contact.topics.${k}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field id="c-message" label={t("contact.message")}>
        <Textarea id="c-message" name="message" required minLength={10} maxLength={3000} />
      </Field>
      {/* Honeypot: hidden from people and assistive tech; bots tend to fill it. */}
      <div aria-hidden className="hidden">
        <input name="website" tabIndex={-1} autoComplete="off" />
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      <Button type="submit" loading={state === "sending"}>
        {t("contact.send")}
      </Button>
    </form>
  );
}
