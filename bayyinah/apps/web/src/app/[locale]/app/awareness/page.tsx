"use client";

import { Alert, Card } from "@bayyinah/ui";
import { ShieldAlert } from "lucide-react";
import { getDictionary } from "@bayyinah/localization";
import { useI18n } from "@/lib/i18n";

export default function AwarenessPage() {
  const { t, locale } = useI18n();
  const items = getDictionary(locale).awareness.items;
  return (
    <div className="space-y-6">
      <h1 className="display text-2xl font-bold">{t("awareness.title")}</h1>
      <p className="text-[var(--text-2)]">{t("awareness.lead")}</p>
      <ul className="grid gap-4 md:grid-cols-2">
        {items.map((it) => (
          <Card as="li" key={it.t} className="p-5">
            <p className="flex items-center gap-2 font-semibold"><ShieldAlert aria-hidden className="size-5 text-[var(--warn-ink)]" />{it.t}</p>
            <p className="mt-2 text-sm text-[var(--text-2)]">{it.d}</p>
          </Card>
        ))}
      </ul>
      <Alert tone="warn">{t("awareness.ifVictim")}</Alert>
    </div>
  );
}
