import { DemoMode } from "@/components/DemoMode";
import { ResearchResults } from "@/components/ResearchResults";
import { PageHeader } from "@/components/SiteChrome";
import { pageDict } from "../_dict";

export default async function Demo({ params }: { params: Promise<{ locale: string }> }) {
  const { d } = await pageDict(params);
  return (
    <>
      <PageHeader title={d.demo.title} lead={d.demo.lead} />
      <div className="mx-auto max-w-5xl space-y-10 px-4 sm:px-6">
        <DemoMode />
        <section aria-labelledby="arch">
          <h2 id="arch" className="mb-4 text-xl font-bold">{d.demo.architecture}</h2>
          <Architecture labels={d.engines} />
        </section>
        <section aria-labelledby="res">
          <h2 id="res" className="mb-4 text-xl font-bold">{d.demo.results}</h2>
          <ResearchResults />
        </section>
        <section aria-labelledby="lim" className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-6">
          <h2 id="lim" className="text-xl font-bold">{d.demo.limits}</h2>
          <ul className="mt-3 list-disc space-y-2 ps-5 text-[var(--text-2)]">
            {d.faq.items.slice(0, 4).map((x) => (
              <li key={x.q}>{x.a}</li>
            ))}
            <li>{d.how.callBody}</li>
            <li>{d.about.status}</li>
          </ul>
        </section>
      </div>
    </>
  );
}

function Box({ title, sub, accent }: { title: string; sub?: string; accent?: boolean }) {
  return (
    <div className={`rounded-2xl border p-3 text-center text-sm ${accent ? "border-[var(--accent-ink)] bg-[var(--accent-soft)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
      <p className="font-semibold">{title}</p>
      {sub && <p className="mt-0.5 text-xs text-[var(--text-2)]" dir="ltr">{sub}</p>}
    </div>
  );
}

function Arrow() {
  return <div aria-hidden className="mx-auto h-6 w-0.5 bg-[var(--border)]" />;
}

function Architecture({ labels }: { labels: Record<string, string> }) {
  return (
    <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-2)] p-6" role="img" aria-label="architecture">
      <div className="grid gap-3 sm:grid-cols-3">
        <Box title="Web (Next.js)" sub="AR RTL · EN LTR" />
        <Box title="Mobile (Flutter)" sub="iOS · Android" />
        <Box title="Admin" sub="RBAC + MFA" />
      </div>
      <Arrow />
      <Box title="BAYYINAH API" sub="FastAPI · sessions + CSRF · rate limits · audit" />
      <Arrow />
      <div className="grid gap-3 sm:grid-cols-3">
        <Box title="PostgreSQL" sub="26 tables · SKIP LOCKED queue" />
        <Box title="Encrypted storage" sub="AES-256-GCM · auto-delete" />
        <Box title="Redis" sub="rate limiting" />
      </div>
      <Arrow />
      <Box title="Worker → isolated inference process" sub="timeouts · memory ceiling · cancellation" />
      <Arrow />
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {["voice", "vision", "image", "language", "link", "provenance"].map((k) => (
          <Box key={k} title={labels[k] ?? k} />
        ))}
      </div>
      <Arrow />
      <Box title={labels.fusion ?? "Fusion"} sub="quality × reliability · correlation-aware · uncertainty · abstention" accent />
    </div>
  );
}
