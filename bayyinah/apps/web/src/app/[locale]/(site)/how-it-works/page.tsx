import { PhoneOff } from "lucide-react";
import { PageHeader } from "@/components/SiteChrome";
import { pageDict } from "../_dict";

export default async function HowItWorks({ params }: { params: Promise<{ locale: string }> }) {
  const { d } = await pageDict(params);
  const h = d.how;
  const steps: [string, string][] = [
    [h.s1, h.s1d],
    [h.s2, h.s2d],
    [h.s3, h.s3d],
    [h.s4, h.s4d],
    [h.s5, h.s5d],
  ];
  return (
    <>
      <PageHeader title={h.title} />
      <ol className="mx-auto max-w-3xl space-y-4 px-4 sm:px-6">
        {steps.map(([title, body], i) => (
          <li key={title} className="flex gap-4 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-6">
            <span aria-hidden className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] font-bold text-[var(--on-accent)]">
              {i + 1}
            </span>
            <div>
              <h2 className="font-semibold">{title}</h2>
              <p className="mt-1.5 text-[var(--text-2)]">{body}</p>
            </div>
          </li>
        ))}
      </ol>
      <section className="mx-auto mt-8 max-w-3xl px-4 sm:px-6">
        <div className="flex gap-4 rounded-[var(--radius-card)] border border-[color-mix(in_srgb,var(--warn-ink)_35%,transparent)] bg-[var(--warn-soft)] p-6">
          <PhoneOff aria-hidden className="mt-1 size-6 shrink-0 text-[var(--warn-ink)]" />
          <div>
            <h2 className="font-semibold">{h.callTitle}</h2>
            <p className="mt-1.5 text-[var(--text-2)]">{h.callBody}</p>
          </div>
        </div>
      </section>
    </>
  );
}
