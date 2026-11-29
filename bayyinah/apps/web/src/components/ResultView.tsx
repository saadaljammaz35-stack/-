"use client";

import type { Analysis, EngineResult, Evidence, EvidenceResponse, FusionSummary, Job } from "@bayyinah/contracts";
import { defangUrl } from "@bayyinah/security";
import { Alert, Badge, Button, Card, ConfirmDialog, LevelBadge, Meter, ProgressBar, Skeleton, Spinner } from "@bayyinah/ui";
import { AlertTriangle, CheckCircle2, Download, FileJson, ListChecks, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatBytes, formatDate, pct100 } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { Timeline } from "./Timeline";

const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const MODEL_SHORT: Record<string, string> = {
  "voice.xlsr-deepfake": "XLS-R",
  "voice.ast-asvspoof5": "AST",
  "vision.deepfake-face-vit": "Face ViT",
  "image.communityforensics-vit": "CF-ViT",
  "language.rules-v1": "Rules v1",
  "language.mdeberta-xnli": "mDeBERTa NLI",
  "link.static-v1": "Link static",
  "provenance.c2pa": "C2PA",
  "image.metadata-v1": "Metadata",
};

export function AnalysisView({ id }: { id: string }) {
  const { t } = useI18n();
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [evidence, setEvidence] = useState<EvidenceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const a = await api<Analysis>(`/analyses/${id}`);
      setAnalysis(a);
      if (TERMINAL.has(a.status)) setEvidence(await api<EvidenceResponse>(`/analyses/${id}/evidence`));
      return a;
    } catch (err) {
      setError(errorMessage(t, err));
      return null;
    }
  }, [id, t]);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const a = await load();
      if (!stop && a && !TERMINAL.has(a.status)) timer = setTimeout(tick, 1500);
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [load]);

  if (error) return <Alert tone="danger" title={t("common.error")}>{error}</Alert>;
  if (!analysis) return <Skeleton className="h-96" />;
  if (!TERMINAL.has(analysis.status)) return <JobProgress analysis={analysis} onChange={load} />;
  if (!evidence) return <Skeleton className="h-96" />;
  return <AnalysisResult analysis={analysis} evidence={evidence} />;
}

function JobProgress({ analysis, onChange }: { analysis: Analysis; onChange: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const media = analysis.jobs.filter((j) => j.job_type === "analyze_media");
  const overall = media.length ? Math.round(media.reduce((s, j) => s + (j.status === "succeeded" ? 100 : j.progress), 0) / media.length) : 0;
  const stage = (j: Job) => {
    const key = j.stage.replace(/^audio:/, "");
    const label = t(`scan.stages.${key}`);
    return label.startsWith("scan.stages.") ? key : label;
  };
  return (
    <Card className="mx-auto max-w-2xl space-y-6 p-6" aria-live="polite">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-bold">{t("scan.progressTitle")}</h1>
        <Spinner label={t(`status.${analysis.status}`)} />
      </div>
      <ProgressBar value={overall} label={t("levels.pending")} />
      <ul className="space-y-3">
        {media.map((j) => {
          const m = analysis.media.find((x) => x.id === j.media_file_id);
          return (
            <li key={j.id} className="rounded-xl border border-[var(--border)] p-3 text-sm">
              <div className="flex justify-between gap-3">
                <span>{m ? t(`kinds.${m.kind}`) : "—"}</span>
                <span className="text-[var(--text-2)]">{t(`status.${j.status}`)} · {stage(j)}</span>
              </div>
            </li>
          );
        })}
      </ul>
      <Button
        variant="ghost"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          await api(`/analyses/${analysis.id}/cancel`, { method: "POST" }).catch(() => undefined);
          setBusy(false);
          onChange();
        }}
      >
        {t("scan.cancelAnalysis")}
      </Button>
    </Card>
  );
}

function engineResults(ev: EvidenceResponse): { id: string; engine: string; mediaId: string | null; r: EngineResult }[] {
  return ev.results.filter((x) => x.engine !== "fusion").map((x) => ({ id: x.id, engine: x.engine, mediaId: x.media_file_id, r: x.result as EngineResult }));
}

export function AnalysisResult({ analysis, evidence, recorded }: { analysis: Analysis; evidence: EvidenceResponse; recorded?: boolean }) {
  const { t, pick, locale, href } = useI18n();
  const router = useRouter();
  const fusion = evidence.fusion as FusionSummary | null;
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [fb, setFb] = useState<string | null>(null);
  const results = useMemo(() => engineResults(evidence), [evidence]);

  if (!fusion) {
    return (
      <Alert tone="neutral" title={t(`status.${analysis.status}`)}>
        {analysis.jobs.find((j) => j.error_message)?.error_message ?? t("common.errorGeneric")}
      </Alert>
    );
  }
  const d = fusion.decision;
  const level = d.level;
  const th: [number, number] = [d.thresholds.tau_low, d.thresholds.tau_high];

  return (
    <div className="space-y-6">
      {recorded && <Alert tone="warn" title={t("demo.recordedNotice")} />}
      <header className="rise space-y-2">
        <p className="text-sm text-[var(--text-2)]">
          {t(`kinds.${analysis.kind}`)} · {formatDate(analysis.completed_at ?? analysis.created_at, locale)}
          {analysis.is_demo && <Badge className="ms-2" tone="accent">{t("nav.demo")}</Badge>}
        </p>
        <h1 className="display text-2xl font-bold">{analysis.title || t("result.title")}</h1>
      </header>

      <Card className="space-y-5 p-6">
        <div className="flex flex-wrap items-center gap-3">
          <LevelBadge size="lg" level={level} label={t(`levels.${level}`)} />
          {level === "low_risk" && <span className="text-sm text-[var(--text-2)]">{t("levels.low_risk_note")}</span>}
        </div>
        <Meter value={d.indicator} label={t("result.indicator")} thresholds={th} valueText={d.indicator === null ? "—" : `${pct100(d.indicator)} / 100`} />
        <p className="text-xs text-[var(--text-2)]">{d.indicator_is_probability ? "" : t("result.notProbability")}</p>
      </Card>

      <section aria-labelledby="measures">
        <h2 id="measures" className="mb-3 text-lg font-semibold">{t("result.measures")}</h2>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {([["media_authenticity_risk", "result.authenticity"], ["fraud_intent_risk", "result.fraud"]] as const).map(([key, label]) => {
            const dim = fusion[key];
            return (
              <Card key={key} className="space-y-2 p-5">
                <Meter
                  value={dim.status === "ok" ? dim.score : null}
                  label={t(label)}
                  thresholds={th}
                  interval={dim.interval_90}
                  valueText={dim.status === "ok" ? pct100(dim.score) : t(`status.${dim.status}`)}
                  muted={dim.status !== "ok"}
                />
                {dim.status === "ok" && dim.interval_90 && (
                  <p className="text-xs text-[var(--text-2)]">{t("result.interval", { low: pct100(dim.interval_90[0]), high: pct100(dim.interval_90[1]) })} · {t("result.uncertainty")}: {pct100(dim.uncertainty)}</p>
                )}
              </Card>
            );
          })}
          <Card className="space-y-2 p-5">
            <p className="text-sm text-[var(--text-2)]">{t("result.identity")}</p>
            <p className="font-semibold">{t(`result.identityStatus.${fusion.identity_verification.status}`)}</p>
            {!recorded && (
              <Link href={`${href("/app/trust")}?case=${analysis.id}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--accent-ink)] hover:underline">
                <Users aria-hidden className="size-4" />
                {t("result.verifyCta")}
              </Link>
            )}
          </Card>
          <Card className="p-5">
            <Meter value={fusion.evidence_coverage.score} label={t("result.coverage")} valueText={fusion.evidence_coverage.score === null ? "—" : `${pct100(fusion.evidence_coverage.score)}%`} muted />
          </Card>
          <Card className="p-5">
            <Meter value={fusion.analysis_uncertainty.score} label={t("result.uncertainty")} valueText={`${pct100(fusion.analysis_uncertainty.score)}`} muted />
          </Card>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-6">
          <h2 className="flex items-center gap-2 font-semibold"><AlertTriangle aria-hidden className="size-5 text-[var(--warn-ink)]" />{t("result.reasons")}</h2>
          <ul className="mt-3 list-disc space-y-2 ps-5 text-sm text-[var(--text-2)]">
            {fusion.reasons.map((r) => (
              <li key={r.code}>{pick(r.text)}</li>
            ))}
          </ul>
        </Card>
        <Card className="p-6">
          <h2 className="flex items-center gap-2 font-semibold"><ListChecks aria-hidden className="size-5 text-[var(--accent-ink)]" />{t("result.actions")}</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {fusion.recommended_actions.map((a) => (
              <li key={a.code} className="flex gap-2">
                <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--accent-ink)]" />
                <span>{pick(a.text)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card className="p-6">
        <h2 className="font-semibold">{t("result.missing")}</h2>
        {fusion.evidence_coverage.missing.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--text-2)]">{t("result.missingNone")}</p>
        ) : (
          <ul className="mt-3 space-y-2 text-sm">
            {fusion.evidence_coverage.missing.map((m) => (
              <li key={`${m.engine}-${m.dimension}`} className="rounded-xl bg-[var(--surface-2)] p-3">
                <span className="font-medium">{t(`engines.${m.engine}`)}</span>
                <span className="block text-[var(--text-2)]" dir="auto">{m.reasons.join(" · ")}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <section aria-labelledby="engines" className="space-y-4">
        <h2 id="engines" className="text-lg font-semibold">{t("result.engines")}</h2>
        {results.map(({ id, engine, mediaId, r }) => (
          <EngineCard key={id} resultId={id} engine={engine} r={r} analysisId={analysis.id} media={analysis.media.find((m) => m.id === mediaId) ?? null} recorded={recorded} />
        ))}
      </section>

      <Card className="space-y-3 p-6">
        <h2 className="font-semibold">{t("result.limitations")}</h2>
        <ul className="list-disc space-y-1.5 ps-5 text-sm text-[var(--text-2)]">
          {fusion.limitations.map((l) => (
            <li key={l.code}>{pick(l.text)}</li>
          ))}
        </ul>
        <p className="text-xs text-[var(--text-2)]">{t("engines.fusion")}: {fusion.engine_version} · {formatDate(fusion.analyzed_at, locale)}</p>
        {analysis.media.map((m) => (
          <p key={m.id} className="text-xs text-[var(--text-2)]">
            {t(`kinds.${m.kind}`)} · {formatBytes(m.size_bytes, locale)} · SHA-256 <span dir="ltr" className="font-mono break-all">{m.sha256}</span> ·{" "}
            {m.storage_state === "deleted" ? t("result.originalDeleted") : t("result.originalKept")}
          </p>
        ))}
        <p className="text-xs text-[var(--text-2)]">{t("result.sha")}</p>
      </Card>

      {!recorded && (
        <div className="flex flex-wrap gap-3">
          <a className="pressable inline-flex h-11 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 font-semibold" href={`/api/v1/analyses/${analysis.id}/report?format=html&lang=${locale}`}>
            <Download aria-hidden className="size-4" />
            {t("result.exportHtml")}
          </a>
          <a className="pressable inline-flex h-11 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 font-semibold" href={`/api/v1/analyses/${analysis.id}/report?format=json`}>
            <FileJson aria-hidden className="size-4" />
            {t("result.exportJson")}
          </a>
          <Button variant="danger" icon={<Trash2 className="size-4" />} onClick={() => setConfirm(true)}>
            {t("result.deleteAnalysis")}
          </Button>
        </div>
      )}

      {!recorded && (
        <Card className="p-5">
          <p className="font-medium">{t("result.feedback")}</p>
          {fb ? (
            <p className="mt-2 text-sm text-[var(--text-2)]">{t("result.feedbackThanks")}</p>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {(["helpful", "false_positive", "false_negative", "report_scam"] as const).map((k) => (
                <Button
                  key={k}
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await api("/feedback", { json: { case_id: analysis.id, feedback_type: k } }).catch(() => undefined);
                    setFb(k);
                  }}
                >
                  {t(`result.fb.${k}`)}
                </Button>
              ))}
            </div>
          )}
        </Card>
      )}

      <ConfirmDialog
        open={confirm}
        title={t("result.deleteAnalysis")}
        body={t("result.deleteConfirm")}
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
        busy={deleting}
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setDeleting(true);
          await api(`/analyses/${analysis.id}`, { method: "DELETE" }).catch(() => undefined);
          router.replace(href("/app/analyses"));
        }}
      />
    </div>
  );
}

function EngineCard({ resultId, engine, r, analysisId, media, recorded }: { resultId: string; engine: string; r: EngineResult; analysisId: string; media: Analysis["media"][number] | null; recorded?: boolean }) {
  const { t, em, locale } = useI18n();
  const summary = r.summary as Record<string, unknown>;
  const spans = r.evidence.filter((e) => e.kind === "span" && e.span_start !== null && e.span_end !== null);
  const text = (summary.input_text as string | null) ?? (summary.transcript as string | null) ?? null;
  return (
    <Card className="space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {t(`engines.${engine}`)}
          {summary.origin === "transcript" && <span className="ms-2 text-sm font-normal text-[var(--text-2)]">({t("result.transcript")})</span>}
        </h3>
        <Badge tone={r.status === "ok" ? "accent" : "neutral"}>{t(`status.${r.status}`)}</Badge>
      </div>

      {r.signals.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-[var(--text-2)]">
              <tr>
                <th scope="col" className="py-1.5 pe-3 text-start font-medium">{t("result.model")}</th>
                <th scope="col" className="py-1.5 pe-3 text-start font-medium">{t("result.score")}</th>
                <th scope="col" className="py-1.5 pe-3 text-start font-medium">{t("result.quality")}</th>
                <th scope="col" className="py-1.5 pe-3 text-start font-medium">{t("result.reliability")}</th>
                <th scope="col" className="py-1.5 text-start font-medium" />
              </tr>
            </thead>
            <tbody>
              {r.signals.map((s) => (
                <tr key={s.source} className="border-t border-[var(--border)]">
                  <th scope="row" className="py-2 pe-3 text-start font-medium"><bdi dir="ltr">{MODEL_SHORT[s.source] ?? s.source}</bdi></th>
                  <td className="py-2 pe-3 tabular-nums">{s.status === "ok" ? pct100(s.score) : t(`status.${s.status}`)}</td>
                  <td className="py-2 pe-3 tabular-nums">{s.status === "ok" ? pct100(s.input_quality) : "—"}</td>
                  <td className="py-2 pe-3 tabular-nums">{s.status === "ok" ? pct100(s.reliability) : "—"}</td>
                  <td className="py-2 text-xs text-[var(--text-2)]" dir="auto">{s.reason ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {engine === "voice" && <VoiceTimeline r={r} />}
      {engine === "vision" && <VisionPanel r={r} resultId={resultId} analysisId={analysisId} recorded={recorded} />}
      {engine === "image" && <ImageTiles r={r} />}
      {engine === "link" && <LinkPanel r={r} />}

      {text && (
        <div>
          <p className="mb-2 text-sm font-medium">{summary.origin === "transcript" ? t("result.transcript") : t("result.analyzedText")}</p>
          <HighlightedText text={text} spans={spans} />
        </div>
      )}

      {r.evidence.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold text-[var(--accent-ink)]">{t("result.evidence")} ({r.evidence.length})</summary>
          <ul className="mt-3 space-y-2 text-sm">
            {r.evidence.map((e, i) => (
              <li key={i} className="flex gap-2">
                <SeverityDot sev={e.severity} />
                <span>
                  {em(e.code, { ...e.detail, start: e.detail.start, end: e.detail.end, display: e.detail.display, url: e.detail.url ? defangUrl(String(e.detail.url)) : undefined })}
                  {typeof e.detail.matched === "string" && <span className="text-[var(--text-2)]"> — «{e.detail.matched}»</span>}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {r.models.length > 0 && (
        <p className="text-xs text-[var(--text-2)]" dir="ltr">
          {r.engine_version} · {r.models.map((m) => `${m.id}@${m.version ?? "-"}${m.latency_ms ? ` (${Math.round(m.latency_ms)} ms)` : ""}`).join(" · ")}
          {media ? ` · ${formatBytes(media.size_bytes, locale)}` : ""}
        </p>
      )}
    </Card>
  );
}

function SeverityDot({ sev }: { sev: Evidence["severity"] }) {
  const color = { info: "var(--text-2)", low: "var(--warn-ink)", medium: "var(--warn-ink)", high: "var(--danger-ink)" }[sev];
  return <span aria-hidden className="mt-1.5 inline-block size-2 shrink-0 rounded-full" style={{ background: color }} />;
}

/** Marks evidence spans in the user's own text. React escapes the text: no HTML injection. */
function HighlightedText({ text, spans }: { text: string; spans: Evidence[] }) {
  const { em } = useI18n();
  const parts: ReactNode[] = [];
  const sorted = [...spans].sort((a, b) => (a.span_start ?? 0) - (b.span_start ?? 0));
  let cursor = 0;
  sorted.forEach((s, i) => {
    const a = Math.max(cursor, s.span_start ?? 0);
    const b = Math.max(a, s.span_end ?? 0);
    if (a > cursor) parts.push(text.slice(cursor, a));
    if (b > a) {
      parts.push(
        <mark key={i} className="evidence" data-severity={s.severity} title={em(s.code, s.detail)}>
          {text.slice(a, b)}
        </mark>,
      );
    }
    cursor = Math.max(cursor, b);
  });
  parts.push(text.slice(cursor));
  return (
    <p dir="auto" className="rounded-xl bg-[var(--surface-2)] p-4 leading-8 whitespace-pre-wrap">
      {parts}
    </p>
  );
}

function VoiceTimeline({ r }: { r: EngineResult }) {
  const { t } = useI18n();
  const s = r.summary as { timeline?: { start_ms: number; end_ms: number; scores: Record<string, number> }[]; duration_s?: number; suspicious_segments?: { start_ms: number; end_ms: number }[] };
  if (!s.timeline?.length) return null;
  const models = Object.keys(s.timeline[0]?.scores ?? {});
  const colors = ["var(--series-1)", "var(--series-2)"];
  const series = models.map((m, i) => ({
    key: m,
    label: MODEL_SHORT[m] ?? m,
    color: colors[i % 2] ?? "var(--series-1)",
    points: s.timeline!.map((w) => ({ t: (w.start_ms + w.end_ms) / 2000, v: w.scores[m] ?? null })),
  }));
  const bands = (s.suspicious_segments ?? []).map((b) => ({ start: b.start_ms / 1000, end: b.end_ms / 1000 }));
  return <Timeline title={t("result.timeline")} series={series} duration={s.duration_s ?? 1} bands={bands} />;
}

function VisionPanel({ r, resultId, analysisId, recorded }: { r: EngineResult; resultId: string; analysisId: string; recorded?: boolean }) {
  const { t, em } = useI18n();
  const s = r.summary as { timeline?: { t: number; synthetic?: number; face?: number }[] };
  const frames = r.evidence.filter((e) => e.kind === "frame" && typeof e.detail.artifact === "string");
  const series = s.timeline?.length
    ? [
        { key: "face", label: MODEL_SHORT["vision.deepfake-face-vit"]!, color: "var(--series-1)", points: s.timeline.map((p) => ({ t: p.t, v: p.face ?? null })) },
        { key: "synthetic", label: MODEL_SHORT["image.communityforensics-vit"]!, color: "var(--series-2)", points: s.timeline.map((p) => ({ t: p.t, v: p.synthetic ?? null })) },
      ]
    : [];
  const duration = s.timeline?.length ? Math.max(...s.timeline.map((p) => p.t)) + 0.5 : 1;
  return (
    <div className="space-y-4">
      {series.length > 0 && <Timeline title={t("result.timeline")} series={series} duration={duration} />}
      {frames.length > 0 && !recorded && (
        <div>
          <p className="mb-2 text-sm font-medium">{t("result.frames")}</p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {frames.map((f) => (
              <li key={String(f.detail.artifact)} className="overflow-hidden rounded-xl border border-[var(--border)]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/v1/analyses/${analysisId}/artifacts/${resultId}/${String(f.detail.artifact)}`} alt={em(f.code, f.detail)} className="aspect-square w-full object-cover" loading="lazy" />
                <p className="p-2 text-xs text-[var(--text-2)]">{em(f.code, f.detail)}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ImageTiles({ r }: { r: EngineResult }) {
  const { t } = useI18n();
  const tiles = (r.summary as { tiles?: { box: number[]; score: number }[] }).tiles ?? [];
  if (tiles.length !== 9) return null;
  return (
    <figure>
      <figcaption className="mb-2 text-sm font-medium">{t("result.regions")}</figcaption>
      <div className="grid w-48 grid-cols-3 gap-1" role="table" aria-label="region scores">
        {tiles.map((tile, i) => (
          <div key={i} role="cell" className="flex aspect-square items-center justify-center rounded-md text-xs font-semibold tabular-nums" style={{ background: `color-mix(in srgb, var(--series-1) ${Math.round(tile.score * 85) + 8}%, var(--surface))`, color: tile.score > 0.55 ? "#fff" : "var(--text)" }}>
            {Math.round(tile.score * 100)}
          </div>
        ))}
      </div>
    </figure>
  );
}

function LinkPanel({ r }: { r: EngineResult }) {
  const urls = ((r.summary as { urls?: { input?: string; host_unicode?: string; registrable_domain?: string; score?: number }[] }).urls ?? []).filter((u) => typeof u === "object");
  if (!urls.length) return null;
  return (
    <ul className="space-y-2 text-sm">
      {urls.map((u, i) => (
        <li key={i} className="rounded-xl bg-[var(--surface-2)] p-3" dir="ltr">
          <span className="font-mono break-all">{defangUrl(String(u.input ?? u.host_unicode ?? ""))}</span>
          {u.registrable_domain && <span className="block text-xs text-[var(--text-2)]">{u.registrable_domain}</span>}
        </li>
      ))}
    </ul>
  );
}
