"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";

type Theme = "system" | "light" | "dark";

export function applyTheme(theme: Theme) {
  try {
    localStorage.setItem("bayyinah-theme", theme);
  } catch {
    /* private mode */
  }
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

export function ThemeToggle() {
  const { t } = useI18n();
  const [theme, setTheme] = useState<Theme>("system");
  useEffect(() => {
    try {
      setTheme((localStorage.getItem("bayyinah-theme") as Theme) || "system");
    } catch {
      /* ignore */
    }
  }, []);
  const order: Theme[] = ["system", "light", "dark"];
  const next = order[(order.indexOf(theme) + 1) % order.length] ?? "system";
  const Icon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;
  const label = `${t("nav.theme")}: ${t(theme === "dark" ? "nav.themeDark" : theme === "light" ? "nav.themeLight" : "nav.themeSystem")}`;
  return (
    <button
      type="button"
      onClick={() => {
        setTheme(next);
        applyTheme(next);
      }}
      className="pressable inline-flex size-10 items-center justify-center rounded-full text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
      aria-label={label}
      title={label}
    >
      <Icon aria-hidden className="size-5" />
    </button>
  );
}

export function LanguageSwitch() {
  const { locale, t } = useI18n();
  const pathname = usePathname() || `/${locale}`;
  const other = locale === "ar" ? "en" : "ar";
  const target = pathname.replace(/^\/(ar|en)(?=\/|$)/, `/${other}`);
  return (
    <Link
      href={target}
      hrefLang={other}
      lang={other}
      className="pressable inline-flex h-10 items-center rounded-full px-3 text-sm font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
    >
      {t("nav.language")}
    </Link>
  );
}
