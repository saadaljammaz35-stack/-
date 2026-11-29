import { PageHeader } from "@/components/SiteChrome";
import { pageDict } from "../_dict";

export default async function Privacy({ params }: { params: Promise<{ locale: string }> }) {
  const { d } = await pageDict(params);
  const p = d.privacy;
  return (
    <>
      <PageHeader title={p.title} />
      <article className="prose-byn mx-auto max-w-3xl px-4 sm:px-6">
        <p className="rounded-2xl border border-[var(--border)] bg-[var(--warn-soft)] p-4 text-sm">{p.draftNote}</p>
        <ul>
          {p.points.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        <h2>{p.retentionTitle}</h2>
        <p>{p.retention}</p>
      </article>
    </>
  );
}
