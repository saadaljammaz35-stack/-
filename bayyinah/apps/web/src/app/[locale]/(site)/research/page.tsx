import { PageHeader } from "@/components/SiteChrome";
import { ResearchResults } from "@/components/ResearchResults";
import { pageDict } from "../_dict";

export default async function Research({ params }: { params: Promise<{ locale: string }> }) {
  const { d } = await pageDict(params);
  return (
    <>
      <PageHeader title={d.research.title} lead={d.research.lead} />
      <div className="mx-auto max-w-5xl space-y-6 px-4 sm:px-6">
        <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-6">
          <h2 className="font-semibold">{d.research.hypothesisTitle}</h2>
          <p className="mt-2 text-[var(--text-2)]">{d.research.hypothesis}</p>
        </section>
        <ResearchResults />
      </div>
    </>
  );
}
