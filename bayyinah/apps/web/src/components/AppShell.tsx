"use client";

import { Logo, Spinner } from "@bayyinah/ui";
import { BookOpenCheck, Cpu, History, Home, LogOut, ScanSearch, Settings, Users } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { LanguageSwitch, ThemeToggle, applyTheme } from "./Preferences";

const NAV = [
  ["/app", "app.nav.home", Home],
  ["/app/scan", "app.nav.scan", ScanSearch],
  ["/app/analyses", "app.nav.history", History],
  ["/app/trust", "app.nav.trust", Users],
  ["/app/engines", "app.nav.engines", Cpu],
  ["/app/awareness", "app.nav.awareness", BookOpenCheck],
  ["/app/settings", "app.nav.settings", Settings],
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const { t, href, locale } = useI18n();
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname() ?? "";

  useEffect(() => {
    if (!loading && !user) router.replace(`${href("/login")}?next=${encodeURIComponent(pathname)}`);
  }, [loading, user, router, href, pathname]);

  // The account's saved display preferences win once signed in.
  useEffect(() => {
    if (!user) return;
    applyTheme(user.theme);
    const root = document.documentElement;
    root.style.setProperty("--text-scale", String(user.text_scale));
    root.dataset.motion = user.reduced_motion ? "reduce" : "";
    try {
      localStorage.setItem("bayyinah-scale", String(user.text_scale));
      localStorage.setItem("bayyinah-motion", user.reduced_motion ? "reduce" : "");
    } catch {
      /* ignore */
    }
  }, [user]);

  if (loading || !user) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner label={t("common.loading")} />
      </div>
    );
  }

  const active = (p: string) => (p === "/app" ? pathname === `/${locale}/app` : pathname.startsWith(`/${locale}${p}`));

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col border-e border-[var(--border)] bg-[var(--surface)] p-4 lg:flex">
        <Link href={href("/")} className="mb-6 rounded-xl px-2" aria-label={t("nav.home")}>
          <Logo size={34} label={t("meta.name")} />
        </Link>
        <nav aria-label={t("nav.menu")} className="flex-1">
          <ul className="space-y-1">
            {NAV.map(([p, k, Icon]) => (
              <li key={p}>
                <Link
                  href={href(p)}
                  aria-current={active(p) ? "page" : undefined}
                  className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] aria-[current=page]:bg-[var(--accent-soft)] aria-[current=page]:font-semibold aria-[current=page]:text-[var(--text)]"
                >
                  <Icon aria-hidden className="size-5" />
                  {t(k)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="border-t border-[var(--border)] pt-4">
          <p className="truncate px-3 text-sm font-medium">{user.display_name}</p>
          <p className="truncate px-3 text-xs text-[var(--text-2)]" dir="ltr">{user.email}</p>
          <button
            type="button"
            onClick={async () => {
              await logout();
              router.replace(href("/"));
            }}
            className="pressable mt-3 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <LogOut aria-hidden className="size-5 rtl:-scale-x-100" />
            {t("nav.logout")}
          </button>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-[var(--border)] bg-[var(--header-bg)] px-4 backdrop-blur-xl sm:px-6">
          <Link href={href("/")} className="lg:hidden" aria-label={t("nav.home")}>
            <Logo size={32} withWordmark={false} label={t("meta.name")} />
          </Link>
          <div className="ms-auto flex items-center gap-1">
            <LanguageSwitch />
            <ThemeToggle />
          </div>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-4 pt-8 pb-28 outline-none sm:px-6 lg:pb-12">
          {children}
        </main>
      </div>
      <nav aria-label={t("nav.menu")} className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[var(--surface)] pb-[env(safe-area-inset-bottom)] lg:hidden">
        <ul className="grid grid-cols-5">
          {NAV.filter(([p]) => p !== "/app/engines" && p !== "/app/awareness").map(([p, k, Icon]) => (
            <li key={p}>
              <Link
                href={href(p)}
                aria-current={active(p) ? "page" : undefined}
                className="flex flex-col items-center gap-1 py-2.5 text-[0.7rem] text-[var(--text-2)] aria-[current=page]:font-semibold aria-[current=page]:text-[var(--accent-ink)]"
              >
                <Icon aria-hidden className="size-5" />
                {t(k)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
