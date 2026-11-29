import { ContactForm } from "@/components/ContactForm";
import { PageHeader } from "@/components/SiteChrome";
import { pageDict } from "../_dict";

export default async function Contact({ params }: { params: Promise<{ locale: string }> }) {
  const { d } = await pageDict(params);
  return (
    <>
      <PageHeader title={d.contact.title} lead={d.contact.lead} />
      <div className="mx-auto max-w-2xl space-y-6 px-4 sm:px-6">
        <p className="rounded-2xl border border-[color-mix(in_srgb,var(--warn-ink)_35%,transparent)] bg-[var(--warn-soft)] p-4 text-sm">{d.contact.reportScam}</p>
        <ContactForm />
      </div>
    </>
  );
}
