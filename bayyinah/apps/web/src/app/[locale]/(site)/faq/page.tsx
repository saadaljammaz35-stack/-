import { PageHeader } from "@/components/SiteChrome";
import { pageDict } from "../_dict";

export default async function Faq({ params }: { params: Promise<{ locale: string }> }) {
  const { d } = await pageDict(params);
  return (
    <>
      <PageHeader title={d.faq.title} />
      <div className="mx-auto max-w-3xl space-y-3 px-4 sm:px-6">
        {d.faq.items.map((item) => (
          <details key={item.q} className="group rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-5 open:shadow-[var(--shadow-card)]">
            <summary className="cursor-pointer list-none font-semibold marker:hidden">
              <span className="flex items-center justify-between gap-4">
                {item.q}
                <span aria-hidden className="text-[var(--text-2)] transition-transform group-open:rotate-45 motion-reduce:transition-none">+</span>
              </span>
            </summary>
            <p className="mt-3 text-[var(--text-2)]">{item.a}</p>
          </details>
        ))}
      </div>
    </>
  );
}
