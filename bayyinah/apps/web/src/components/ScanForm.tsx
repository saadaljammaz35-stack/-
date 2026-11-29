"use client";

import type { Analysis, Media } from "@bayyinah/contracts";
import { Alert, Button, Card, Checkbox, Field, Input, ProgressBar, Textarea } from "@bayyinah/ui";
import { FileAudio, Mic, Square, Trash2, UploadCloud } from "lucide-react";
import { useRouter } from "next/navigation";
import { type DragEvent, useEffect, useRef, useState } from "react";
import { api, uploadFile } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatBytes } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

type Kind = "audio" | "video" | "image" | "text" | "link" | "case";

const ACCEPT: Record<string, string> = {
  audio: "audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus",
  video: "video/*,.mp4,.mov,.webm,.avi",
  image: "image/jpeg,image/png,image/webp",
  case: "audio/*,video/*,image/jpeg,image/png,image/webp,.mp3,.wav,.m4a,.ogg,.flac,.mp4,.mov,.webm,.avi",
};

export function ScanForm({ kind }: { kind: Kind }) {
  const { t, href, locale } = useI18n();
  const router = useRouter();
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [title, setTitle] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ name: string; pct: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const takesFiles = kind in ACCEPT;
  const multi = kind === "case";

  const addFiles = (list: FileList | File[]) => {
    const arr = Array.from(list);
    setFiles((prev) => (multi ? [...prev, ...arr].slice(0, 6) : arr.slice(0, 1)));
  };

  const ready =
    consent &&
    ((kind === "text" && text.trim().length > 0) ||
      (kind === "link" && link.trim().length > 0) ||
      (takesFiles && !multi && files.length === 1) ||
      (multi && (files.length > 0 || text.trim() || link.trim())));

  async function start() {
    setBusy(true);
    setError(null);
    abort.current = new AbortController();
    let created: Analysis | null = null;
    try {
      created = await api<Analysis>("/analyses", {
        json: { kind, title: title.trim() || null, consent_processing: true },
        idempotent: true,
      });
      for (const f of files) {
        setProgress({ name: f.name, pct: 0 });
        await uploadFile<Media>(`/analyses/${created.id}/upload`, f, (pct) => setProgress({ name: f.name, pct }), abort.current.signal);
      }
      setProgress(null);
      if ((kind === "text" || multi) && text.trim()) await api(`/analyses/${created.id}/content`, { json: { kind: "text", value: text.trim() } });
      if ((kind === "link" || multi) && link.trim()) await api(`/analyses/${created.id}/content`, { json: { kind: "link", value: link.trim() } });
      await api(`/analyses/${created.id}/start`, { method: "POST", idempotent: true });
      router.push(href(`/app/analyses/${created.id}`));
    } catch (err) {
      setError(errorMessage(t, err));
      // never leave a half-created draft behind
      if (created) await api(`/analyses/${created.id}`, { method: "DELETE" }).catch(() => undefined);
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="display text-2xl font-bold">
        {t("scan.title")} — {t(`kinds.${kind}`)}
      </h1>

      <Card className="space-y-5 p-6">
        {takesFiles && (
          <div>
            <div
              onDragOver={(e: DragEvent) => e.preventDefault()}
              onDrop={(e: DragEvent) => {
                e.preventDefault();
                if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
              }}
              className="flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--surface-2)] px-6 py-10 text-center"
            >
              <UploadCloud aria-hidden className="size-9 text-[var(--accent-ink)]" />
              <p className="font-medium">{t("scan.dropzone")}</p>
              <Button type="button" variant="ghost" onClick={() => inputRef.current?.click()} disabled={busy}>
                {t("scan.chooseFile")}
              </Button>
              <input
                ref={inputRef}
                type="file"
                className="visually-hidden"
                accept={ACCEPT[kind]}
                multiple={multi}
                onChange={(e) => e.target.files && addFiles(e.target.files)}
                aria-label={t("scan.chooseFile")}
              />
              <p className="text-xs text-[var(--text-2)]">{t("scan.limits")}</p>
            </div>
            {files.length > 0 && (
              <ul className="mt-3 space-y-2" aria-label={t("scan.inputs")}>
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center gap-3 rounded-xl border border-[var(--border)] px-3 py-2 text-sm">
                    <FileAudio aria-hidden className="size-4 text-[var(--text-2)]" />
                    <span className="min-w-0 flex-1 truncate" dir="auto">{f.name}</span>
                    <span className="text-[var(--text-2)] tabular-nums">{formatBytes(f.size, locale)}</span>
                    <button
                      type="button"
                      onClick={() => setFiles((p) => p.filter((_, j) => j !== i))}
                      className="rounded-lg p-1 text-[var(--text-2)] hover:text-[var(--danger-ink)]"
                      aria-label={`${t("scan.removeInput")} ${f.name}`}
                      disabled={busy}
                    >
                      <Trash2 aria-hidden className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {kind === "audio" && <Recorder onRecorded={(f) => setFiles([f])} disabled={busy} />}
          </div>
        )}

        {(kind === "text" || multi) && (
          <Field id="scan-text" label={t("kinds.text")}>
            <Textarea id="scan-text" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("scan.textPlaceholder")} maxLength={20000} dir="auto" disabled={busy} />
          </Field>
        )}
        {(kind === "link" || multi) && (
          <Field id="scan-link" label={t("kinds.link")}>
            <Input id="scan-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder={t("scan.linkPlaceholder")} dir="ltr" inputMode="url" autoComplete="off" spellCheck={false} disabled={busy} />
          </Field>
        )}

        <Field id="scan-title" label={t("scan.titleLabel")}>
          <Input id="scan-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} disabled={busy} />
        </Field>

        <Checkbox checked={consent} onChange={setConsent} label={t("scan.consent")} required />

        {progress && <ProgressBar value={progress.pct} label={t("scan.uploading", { percent: progress.pct })} />}
        {error && <Alert tone="danger">{error}</Alert>}

        <div className="flex flex-wrap gap-3">
          <Button onClick={start} disabled={!ready} loading={busy}>
            {t("scan.start")}
          </Button>
          {busy && progress && (
            <Button variant="ghost" onClick={() => abort.current?.abort()}>
              {t("common.cancel")}
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}

/** In-browser recording. Requires an explicit statement that everyone recorded consents,
 *  and shows a persistent, announced indicator while recording. Nothing is uploaded
 *  until the user starts the analysis. */
function Recorder({ onRecorded, disabled }: { onRecorded: (f: File) => void; disabled?: boolean }) {
  const { t } = useI18n();
  const [allowed, setAllowed] = useState(false);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
    rec.current?.stream.getTracks().forEach((tr) => tr.stop());
  }, []);

  async function startRec() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/ogg;codecs=opus";
      const r = new MediaRecorder(stream, { mimeType: mime });
      chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(chunks.current, { type: mime });
        const ext = mime.includes("webm") ? "webm" : "ogg";
        onRecorded(new File([blob], `recording-${Date.now()}.${ext}`, { type: mime }));
      };
      r.start(1000);
      rec.current = r;
      setRecording(true);
      setSeconds(0);
      timer.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    } catch {
      setError(t("common.errorGeneric"));
    }
  }
  function stopRec() {
    rec.current?.stop();
    setRecording(false);
    if (timer.current) clearInterval(timer.current);
  }

  return (
    <div className="mt-4 space-y-3 rounded-2xl border border-[var(--border)] p-4">
      <p className="font-medium">{t("scan.recordTitle")}</p>
      <Checkbox checked={allowed} onChange={setAllowed} label={t("scan.recordConsent")} />
      {recording && (
        <p role="status" aria-live="polite" className="flex items-center gap-2 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-sm font-medium text-[var(--danger-ink)]">
          <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-[var(--danger)] motion-reduce:animate-none" />
          {t("scan.recordingNotice")} · {seconds}s
        </p>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      {recording ? (
        <Button type="button" variant="danger" icon={<Square className="size-4" />} onClick={stopRec}>
          {t("scan.stop")}
        </Button>
      ) : (
        <Button type="button" variant="ghost" icon={<Mic className="size-4" />} onClick={startRec} disabled={!allowed || disabled}>
          {t("scan.record")}
        </Button>
      )}
    </div>
  );
}
