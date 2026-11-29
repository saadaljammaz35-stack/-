import Link from "next/link";
import { PageHeader } from "@/components/SiteChrome";
import { pageDict } from "../_dict";

const FORMULA = `w_i = base_i × quality_i × reliability_i          (unavailable analyses never enter the sums)
s_g = Σ w_i s_i / Σ w_i                            (per correlation group g)
W_g = max(w) + ρ · (Σ w − max(w))                  (correlated evidence is not double counted)
S_d = Σ W_g s_g / Σ W_g                            (per dimension: authenticity, fraud intent)
u_d = 1 − (1 − K/(K + N_d)) · (1 − min(1, 2·σ_d))  (thin evidence + disagreement)
R   = 1 − (1 − F) · (1 − c · A)                    (decision indicator, abstains when uncertain)`;

export default async function Technology({ params }: { params: Promise<{ locale: string }> }) {
  const { locale, d } = await pageDict(params);
  const t = d.technology;
  const rows: [string, string][] = [
    [d.engines.voice, t.voice],
    [d.engines.vision, t.vision],
    [d.engines.image, t.image],
    [d.engines.language, t.language],
    [d.engines.link, t.link],
    [d.engines.provenance, t.provenance],
    [d.engines.fusion, t.fusion],
  ];
  return (
    <>
      <PageHeader title={t.title} lead={t.lead} />
      <div className="mx-auto max-w-4xl space-y-4 px-4 sm:px-6">
        {rows.map(([name, body]) => (
          <section key={name} className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-6">
            <h2 className="text-lg font-semibold">{name}</h2>
            <p className="mt-2 text-[var(--text-2)]">{body}</p>
          </section>
        ))}
        <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-6">
          <h2 className="text-lg font-semibold">{t.formulaTitle}</h2>
          <pre dir="ltr" className="mt-3 overflow-x-auto rounded-xl bg-[var(--surface-2)] p-4 text-start text-xs leading-6">
            <code>{FORMULA}</code>
          </pre>
        </section>
        <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-6">
          <h2 className="text-lg font-semibold">{t.modesTitle}</h2>
          <ul className="mt-3 list-disc space-y-2 ps-5 text-[var(--text-2)]">
            <li>{t.modeCpu}</li>
            <li>{t.modeGpu}</li>
            <li>{t.modeRemote}</li>
          </ul>
          <Link href={`/${locale}/app/engines`} className="mt-4 inline-flex font-semibold text-[var(--accent-ink)] underline-offset-4 hover:underline">
            {t.modelsLink}
          </Link>
        </section>
      </div>
    </>
  );
}
