"use client";

import { Logo } from "@bayyinah/ui";
import { Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { LanguageSwitch, ThemeToggle } from "./Preferences";

const LINKS = [
  ["/about", "nav.about"],
  ["/technology", "nav.technology"],
  ["/how-it-works", "nav.howItWorks"],
  ["/research", "nav.research"],
  ["/demo", "nav.demo"],
  ["/faq", "nav.faq"],
] as const;

export function SiteHeader() {
  const { t, href, locale } = useI18n();
  const { user, loading } = useAuth();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  const isActive = (p: string) => pathname === `/${locale}${p}`;
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--header-bg)] backdrop-blur-xl backdrop-saturate-150">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
        <Link href={href("/")} className="shrink-0 rounded-xl" aria-label={t("nav.home")}>
          <Logo size={36} label={t("meta.name")} />
        </Link>
        <nav aria-label={t("nav.menu")} className="ms-4 hidden items-center gap-1 lg:flex">
          {LINKS.map(([p, k]) => (
            <Link
              key={p}
              href={href(p)}
              aria-current={isActive(p) ? "page" : undefined}
              className="rounded-full px-3 py-2 text-sm text-[var(--text-2)] hover:text-[var(--text)] aria-[current=page]:font-semibold aria-[current=page]:text-[var(--text)]"
            >
              {t(k)}
            </Link>
          ))}
        </nav>
        <div className="ms-auto flex items-center gap-1">
          <LanguageSwitch />
          <ThemeToggle />
          {!loading && (
            <Link
              href={user ? href("/app") : href("/login")}
              className="pressable ms-1 hidden h-10 items-center rounded-full bg-[var(--brand)] px-4 text-sm font-semibold text-[var(--on-brand)] sm:inline-flex"
            >
              {user ? t("nav.dashboard") : t("nav.login")}
            </Link>
          )}
          <button
            type="button"
            className="pressable inline-flex size-10 items-center justify-center rounded-full hover:bg-[var(--surface-2)] lg:hidden"
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={t("nav.menu")}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X aria-hidden className="size-5" /> : <Menu aria-hidden className="size-5" />}
          </button>
        </div>
      </div>
      {open && (
        <nav id="mobile-nav" aria-label={t("nav.menu")} className="rise border-t border-[var(--border)] bg-[var(--bg)] px-4 py-3 lg:hidden">
          <ul className="grid gap-1">
            {[...LINKS, ["/privacy", "nav.privacy"], ["/contact", "nav.contact"]].map(([p, k]) => (
              <li key={p}>
                <Link href={href(p as string)} className="block rounded-xl px-3 py-2.5 hover:bg-[var(--surface-2)]">
                  {t(k as string)}
                </Link>
              </li>
            ))}
            <li>
              <Link href={user ? href("/app") : href("/login")} className="mt-2 block rounded-xl bg-[var(--brand)] px-3 py-2.5 text-center font-semibold text-[var(--on-brand)]">
                {user ? t("nav.dashboard") : t("nav.login")}
              </Link>
            </li>
          </ul>
        </nav>
      )}
    </header>
  );
}

export function SiteFooter() {
  const { t, href } = useI18n();
  return (
    <footer className="mt-24 border-t border-[var(--border)]">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="space-y-3">
          <Logo size={34} label={t("meta.name")} />
          <p className="text-sm text-[var(--text-2)]">{t("footer.disclaimer")}</p>
          <p className="text-xs text-[var(--text-2)]">{t("footer.notGov")}</p>
        </div>
        <ul className="space-y-2 text-sm">
          {[["/about", "nav.about"], ["/technology", "nav.technology"], ["/how-it-works", "nav.howItWorks"], ["/research", "nav.research"]].map(([p, k]) => (
            <li key={p}>
              <Link className="text-[var(--text-2)] hover:text-[var(--text)]" href={href(p!)}>
                {t(k!)}
              </Link>
            </li>
          ))}
        </ul>
        <ul className="space-y-2 text-sm">
          {[["/privacy", "nav.privacy"], ["/faq", "nav.faq"], ["/contact", "nav.contact"], ["/demo", "nav.demo"]].map(([p, k]) => (
            <li key={p}>
              <Link className="text-[var(--text-2)] hover:text-[var(--text)]" href={href(p!)}>
                {t(k!)}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <p className="border-t border-[var(--border)] py-6 text-center text-xs text-[var(--text-2)]">
        {t("footer.rights")} · {t("meta.tagline")}
      </p>
    </footer>
  );
}

export function PageHeader({ title, lead, eyebrow }: { title: string; lead?: string; eyebrow?: string }) {
  return (
    <div className="rise mx-auto max-w-3xl px-4 pt-14 pb-8 text-center sm:px-6">
      {eyebrow && <p className="mb-3 text-sm font-semibold text-[var(--accent-ink)]">{eyebrow}</p>}
      <h1 className="display text-3xl font-bold sm:text-4xl">{title}</h1>
      {lead && <p className="mx-auto mt-4 max-w-2xl text-lg text-[var(--text-2)]">{lead}</p>}
    </div>
  );
}
