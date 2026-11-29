import { PageHeader } from "@/components/SiteChrome";
import { pageDict } from "../_dict";

export default async function About({ params }: { params: Promise<{ locale: string }> }) {
  const { d } = await pageDict(params);
  const a = d.about;
  return (
    <>
      <PageHeader title={a.title} lead={a.lead} />
      <article className="prose-byn mx-auto max-w-3xl px-4 sm:px-6">
        <h2>{a.missionTitle}</h2>
        <p>{a.mission}</p>
        <h2>{a.principlesTitle}</h2>
        <ul>
          {[a.p1, a.p2, a.p3, a.p4, a.p5].map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
        <h2>{a.statusTitle}</h2>
        <p>{a.status}</p>
      </article>
    </>
  );
}
