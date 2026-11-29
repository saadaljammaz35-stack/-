import { type Locale, getDictionary, isLocale } from "@bayyinah/localization";
import { Fingerprint, Gauge, Image as ImageIcon, Link2, Lock, MessageSquareWarning, Mic, ScanFace, ShieldCheck, Users, Video, Workflow } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

const ENGINES = [
  { key: "voice", Icon: Mic },
  { key: "vision", Icon: Video },
  { key: "image", Icon: ImageIcon },
  { key: "language", Icon: MessageSquareWarning },
  { key: "link", Icon: Link2 },
  { key: "provenance", Icon: Fingerprint },
] as const;

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const d = getDictionary(locale as Locale);
  const h = d.home;
  const tech = d.technology as Record<string, string>;
  const measures = [
    [h.m1, h.m1d, ScanFace],
    [h.m2, h.m2d, MessageSquareWarning],
    [h.m3, h.m3d, Users],
    [h.m4, h.m4d, Gauge],
    [h.m5, h.m5d, Workflow],
  ] as const;
  return (
    <>
      <section className="relative overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute -top-40 start-1/2 size-[42rem] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--accent)_18%,transparent),transparent)] rtl:translate-x-1/2" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 pt-16 pb-20 sm:px-6 md:grid-cols-[1.25fr_1fr] md:pt-24">
          <div className="rise">
            <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-sm text-[var(--accent-ink)]">
              <ShieldCheck aria-hidden className="size-4" />
              {h.eyebrow}
            </p>
            <h1 className="display text-[clamp(2rem,4.6vw,3.4rem)] font-bold text-balance">{h.headline}</h1>
            <p className="mt-5 max-w-xl text-lg text-[var(--text-2)]">{h.sub}</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href={`/${locale}/app/scan`} className="pressable inline-flex h-12 items-center rounded-full bg-[var(--accent)] px-7 font-semibold text-[var(--on-accent)]">
                {h.ctaScan}
              </Link>
              <Link href={`/${locale}/technology`} className="pressable inline-flex h-12 items-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-7 font-semibold">
                {h.ctaTech}
              </Link>
            </div>
            <p className="mt-6 max-w-xl text-sm text-[var(--text-2)]">{h.honesty}</p>
          </div>
          <div className="rise mx-auto w-full max-w-sm" style={{ animationDelay: "80ms" }}>
            <div className="logo-plate rounded-[2rem] p-6 shadow-[var(--shadow-card)] ring-1 ring-[var(--border)]">
              {/* The supplied logo artwork, unmodified. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/bayyinah-logo.png" alt={d.meta.name} width={1254} height={1254} className="h-auto w-full" />
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid gap-6 rounded-[2rem] border border-[var(--border)] bg-[var(--surface)] p-8 md:grid-cols-[1fr_1.4fr] md:p-12">
          <h2 className="display text-2xl font-bold">{h.problemTitle}</h2>
          <p className="text-lg text-[var(--text-2)]">{h.problemBody}</p>
        </div>
      </section>

      <section className="mx-auto mt-20 max-w-6xl px-4 sm:px-6" aria-labelledby="measures">
        <h2 id="measures" className="display text-center text-2xl font-bold sm:text-3xl">{h.measuresTitle}</h2>
        <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {measures.map(([title, desc, Icon]) => (
            <li key={title} className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-5">
              <Icon aria-hidden className="size-6 text-[var(--accent-ink)]" />
              <p className="mt-3 font-semibold">{title}</p>
              <p className="mt-1.5 text-sm text-[var(--text-2)]">{desc}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-auto mt-20 max-w-6xl px-4 sm:px-6" aria-labelledby="engines">
        <h2 id="engines" className="display text-center text-2xl font-bold sm:text-3xl">{h.enginesTitle}</h2>
        <ul className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {ENGINES.map(({ key, Icon }) => (
            <li key={key} className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-6">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-10 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-ink)]">
                  <Icon aria-hidden className="size-5" />
                </span>
                <p className="font-semibold">{(d.engines as Record<string, string>)[key]}</p>
              </div>
              <p className="mt-3 text-sm text-[var(--text-2)]">{tech[key]}</p>
            </li>
          ))}
        </ul>
        <div className="mt-4 rounded-[var(--radius-card)] border border-[color-mix(in_srgb,var(--accent-ink)_35%,transparent)] bg-[var(--accent-soft)] p-6">
          <p className="font-semibold">{d.engines.fusion}</p>
          <p className="mt-1.5 text-sm text-[var(--text-2)]">{tech.fusion}</p>
        </div>
      </section>

      <section className="mx-auto mt-20 grid max-w-6xl gap-6 px-4 sm:px-6 md:grid-cols-2">
        <div className="rounded-[2rem] bg-[var(--brand)] p-8 text-[var(--on-brand)] md:p-10">
          <Users aria-hidden className="size-7" />
          <h2 className="display mt-4 text-2xl font-bold">{h.trustTitle}</h2>
          <p className="mt-3 opacity-90">{h.trustBody}</p>
          <Link href={`/${locale}/app/trust`} className="pressable mt-6 inline-flex h-11 items-center rounded-full bg-[var(--accent)] px-6 font-semibold text-[var(--on-accent)]">
            {d.nav.dashboard}
          </Link>
        </div>
        <div className="rounded-[2rem] border border-[var(--border)] bg-[var(--surface)] p-8 md:p-10">
          <Lock aria-hidden className="size-7 text-[var(--accent-ink)]" />
          <h2 className="display mt-4 text-2xl font-bold">{h.privacyTitle}</h2>
          <p className="mt-3 text-[var(--text-2)]">{h.privacyBody}</p>
          <Link href={`/${locale}/privacy`} className="mt-6 inline-flex font-semibold text-[var(--accent-ink)] underline-offset-4 hover:underline">
            {d.common.learnMore}
          </Link>
        </div>
      </section>

      <section className="mx-auto mt-20 max-w-3xl px-4 text-center sm:px-6">
        <h2 className="display text-2xl font-bold sm:text-3xl">{h.researchTitle}</h2>
        <p className="mt-3 text-lg text-[var(--text-2)]">{h.researchBody}</p>
        <Link href={`/${locale}/research`} className="pressable mt-6 inline-flex h-12 items-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-7 font-semibold">
          {h.researchCta}
        </Link>
      </section>
    </>
  );
}
