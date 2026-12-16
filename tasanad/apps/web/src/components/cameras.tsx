'use client';

/**
 * مكونات صفحات الكاميرات (القسم ٣٧).
 * - ما فيه أي صورة من الكاميرا هنا: الإطار في محرر المنطقة رسم تخطيطي بالنسب فقط.
 * - رمز الربط يُعرض مرة واحدة بعد إنشائه، والخادم يحفظ بصمته فقط.
 */
import { useId, useState, type ReactNode } from 'react';
import { isValidLine, isValidZone, type CameraLine, type CameraZone } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { CONNECTION_LABELS, OFFLINE_REASON_LABELS, type CameraConnection, type CameraView, type PairingCode } from '@/lib/cameras';
import { Alert, Badge, Button, Field, Input, Modal, Num, Select } from './ui';

const TONE: Record<CameraConnection, 'success' | 'danger' | 'warning' | 'neutral'> = {
  ONLINE: 'success',
  OFFLINE: 'danger',
  PAUSED: 'warning',
  NEVER: 'neutral',
  REVOKED: 'neutral',
};
const ICON: Record<CameraConnection, string> = { ONLINE: '●', OFFLINE: '⚠', PAUSED: '⏸', NEVER: '○', REVOKED: '⨯' };

/** حالة الاتصال: لون + رمز + نص (ما نعتمد على اللون وحده) */
export function ConnectionBadge({ connection }: { connection: CameraConnection }) {
  const { t } = useI18n();
  const [ar, en] = CONNECTION_LABELS[connection];
  return (
    <span data-testid="camera-connection" data-connection={connection}>
      <Badge tone={TONE[connection]}>
        <span aria-hidden>{ICON[connection]}</span> {t(ar, en)}
      </Badge>
    </span>
  );
}

/** وقت انتظار: الأرقام معزولة LTR والوحدة نص عادي (ما تنقلب في العربي) */
export function WaitText({ seconds }: { seconds: number | null }) {
  const { t, number } = useI18n();
  if (seconds === null) return <>—</>;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return (
    <span>
      {m > 0 && (
        <>
          <Num>{number(m)}</Num>
          {t(' د', 'm')}
        </>
      )}
      {m > 0 && s > 0 && ' '}
      {(s > 0 || m === 0) && (
        <>
          <Num>{number(s)}</Num>
          {t(' ث', 's')}
        </>
      )}
    </span>
  );
}

export function offlineReasonText(reason: CameraView['offlineReason'], t: (ar: string, en: string) => string): string | null {
  if (!reason) return null;
  const [ar, en] = OFFLINE_REASON_LABELS[reason];
  return t(ar, en);
}

/** تنبيه الخصوصية الثابت في صفحات الكاميرات */
export function CameraPrivacyNotice() {
  const { t } = useI18n();
  return (
    <Alert tone="info" title={t('الخصوصية أولًا', 'Privacy first')}>
      <ul className="list-disc space-y-0.5 ps-5" data-testid="camera-privacy">
        <li>
          {t(
            'ما نخزن فيديو ولا صور: خدمة التحليل تقرأ البث المصرح به في الذاكرة وترسل أرقامًا مجمعة لكل دقيقة فقط.',
            'No video or images are stored: the analysis service reads the authorised stream in memory and sends per-minute totals only.',
          )}
        </li>
        <li>{t('ما فيه تعرف على الوجوه ولا بصمات حيوية ولا تتبع لهوية أي شخص.', 'No face recognition, no biometrics and no identity tracking.')}</li>
        <li>
          {t(
            'التسجيلات تبقى في أجهزتك. العرض المباشر غير متاح في تسنّد حاليًا: شاهد البث من تطبيق الكاميرا نفسها.',
            'Recordings stay on your devices. Live view is not available in TASANAD yet: watch from the camera’s own app.',
          )}
        </li>
        <li>{t('تقدر توقف التحليل أو تفك ربط أي كاميرا في أي وقت.', 'You can pause analysis or unlink any camera at any time.')}</li>
      </ul>
    </Alert>
  );
}

/** رمز الربط مع طريقة استخدامه — يظهر مرة واحدة */
export function PairingCodePanel({ pairing }: { pairing: PairingCode }) {
  const { t, date } = useI18n();
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return (
    <div className="space-y-3" data-testid="camera-pairing">
      <p className="text-sm">{t('رمز الربط (يظهر مرة وحدة فقط):', 'Pairing code (shown only once):')}</p>
      <p className="num rounded-xl border border-border bg-surface-2 py-3 text-center text-3xl font-bold tracking-[0.2em]" dir="ltr" data-testid="camera-pairing-code">
        {pairing.code}
      </p>
      <p className="text-xs text-muted">
        {t('صالح حتى', 'Valid until')} {date(pairing.expiresAt, true)} · {t('يُستخدم مرة وحدة', 'Single use')}
      </p>
      <div className="space-y-1.5 text-sm">
        <p>{t('شغّل خدمة التحليل على الجهاز اللي يوصل لبث الكاميرا واربطها بهذا الرمز:', 'Run the analysis service on a machine that can reach the camera stream and pair it with this code:')}</p>
        <pre className="overflow-x-auto rounded-lg bg-surface-2 px-3 py-2 text-xs" dir="ltr">
          tasanad-vision pair --api {origin}/api --code {pairing.code}
        </pre>
        <p className="text-xs text-muted">
          {t(
            'الخدمة تطبع رمزًا دائمًا مرة وحدة: احفظه في متغير البيئة CAMERA_TOKEN بجهاز التحليل. رابط البث وكلمة مروره يبقون في ذاك الجهاز وما يوصلون لتسنّد.',
            'The service prints a permanent token once: keep it in the CAMERA_TOKEN environment variable on that machine. The stream URL and its password stay there and never reach TASANAD.',
          )}
        </p>
      </div>
    </div>
  );
}

function errorText(e: unknown, locale: 'ar' | 'en', fallback: string) {
  return e instanceof ApiError ? e.text(locale) : fallback;
}

/** إضافة كاميرا لفرع: تُنشأ بحالة «بانتظار الاتصال» ويظهر رمز الربط */
export function AddCameraModal({ branches, onClose, onCreated }: { branches: { id: string; nameAr: string }[]; onClose: () => void; onCreated: () => void }) {
  const { t, locale } = useI18n();
  const [branchId, setBranchId] = useState(branches[0]?.id ?? '');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pairing, setPairing] = useState<PairingCode | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError(t('اكتب اسمًا للكاميرا (حرفين على الأقل)', 'Enter a camera name (at least 2 characters)'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ camera: CameraView; pairing: PairingCode }>('/cameras', { method: 'POST', body: { branchId, name: name.trim() } });
      setPairing(r.pairing);
      onCreated();
    } catch (err) {
      setError(errorText(err, locale, t('ما قدرنا نضيف الكاميرا', 'Could not add the camera')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={pairing ? t('اربط الكاميرا', 'Pair the camera') : t('إضافة كاميرا', 'Add a camera')}>
      {pairing ? (
        <div className="space-y-4">
          <PairingCodePanel pairing={pairing} />
          <div className="flex justify-end">
            <Button onClick={onClose} data-testid="camera-pairing-done">
              {t('تم', 'Done')}
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label={t('الفرع', 'Branch')} htmlFor="cam-branch">
            <Select id="cam-branch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('اسم الكاميرا', 'Camera name')} htmlFor="cam-name" hint={t('مثل: كاميرا الكاونتر أو الباب', 'e.g. Counter camera or Door')}>
            <Input id="cam-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} data-testid="camera-name" />
          </Field>
          <p className="text-xs text-muted">
            {t(
              'الكاميرا من عندك (أي كاميرا تعطي بث RTSP). تسنّد يحلل البث ويرسل أرقامًا فقط، وكل كاميرا تحسب من عدد الكاميرات في اشتراكك.',
              'You supply the camera (any camera with an RTSP stream). TASANAD analyses it into numbers only; each camera counts toward your subscription.',
            )}
          </p>
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('إلغاء', 'Cancel')}
            </Button>
            <Button type="submit" loading={busy} disabled={!branchId} data-testid="camera-create">
              {t('أضف واعرض رمز الربط', 'Add and show pairing code')}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// ───────────── محرر منطقة الطابور وخط الدخول ─────────────

const W = 160;
const H = 90;
const DEFAULT_ZONE: CameraZone = { x: 35, y: 25, w: 40, h: 50 };
const DEFAULT_LINE: CameraLine = { x1: 15, y1: 90, x2: 15, y2: 10 };

/** رسم تخطيطي لإطار الكاميرا (ليس صورة منها): المنطقة والخط وسهم جهة الدخول */
export function CameraFrame({ zone, line, className }: { zone: CameraZone | null; line: CameraLine | null; className?: string }) {
  const { t } = useI18n();
  const marker = useId().replace(/:/g, '');
  let arrow: ReactNode = null;
  if (line) {
    const ax = (line.x1 / 100) * W;
    const ay = (line.y1 / 100) * H;
    const bx = (line.x2 / 100) * W;
    const by = (line.y2 / 100) * H;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    // الداخل = يمين الخط للماشي من النقطة ١ إلى ٢ (نفس قاعدة خدمة التحليل)
    const nx = -dy / len;
    const ny = dx / len;
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    arrow = (
      <g>
        <line x1={ax} y1={ay} x2={bx} y2={by} stroke="var(--primary)" strokeWidth={1.6} strokeLinecap="round" />
        <line x1={mx - nx * 6} y1={my - ny * 6} x2={mx + nx * 10} y2={my + ny * 10} stroke="var(--accent)" strokeWidth={1.4} markerEnd={`url(#${marker})`} />
        {[
          [ax, ay, '1'],
          [bx, by, '2'],
        ].map(([x, y, n]) => (
          <g key={n as string}>
            <circle cx={x as number} cy={y as number} r={3.6} fill="var(--surface)" stroke="var(--primary)" strokeWidth={1} />
            <text x={x as number} y={(y as number) + 1.6} fontSize={4.6} textAnchor="middle" fill="var(--text)" fontWeight={700}>
              {n}
            </text>
          </g>
        ))}
        <text x={mx + nx * 15} y={my + ny * 15 + 1.5} fontSize={5} textAnchor="middle" fill="var(--text)">
          {t('دخول', 'In')}
        </text>
      </g>
    );
  }
  // الإطار صورة الكاميرا كما هي: ما ينعكس مع اتجاه الصفحة (dir=ltr على الغلاف حتى تثبت محاذاة النصوص داخل الرسم)
  return (
    <div dir="ltr" className={className}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="aspect-video w-full rounded-xl border border-border bg-surface-2"
        role="img"
        aria-label={t('رسم تخطيطي لإطار الكاميرا يوضح منطقة الطابور وخط الدخول', 'Schematic of the camera frame showing the queue zone and entry line')}
        data-testid="camera-frame"
      >
        <defs>
          <marker id={marker} viewBox="0 0 6 6" refX={5} refY={3} markerWidth={4} markerHeight={4} orient="auto-start-reverse">
            <path d="M0,0 L6,3 L0,6 z" fill="var(--accent)" />
          </marker>
        </defs>
        {Array.from({ length: 9 }, (_, i) => (
          <g key={i} stroke="var(--border)" strokeWidth={0.4}>
            <line x1={((i + 1) * W) / 10} y1={0} x2={((i + 1) * W) / 10} y2={H} />
            <line x1={0} y1={((i + 1) * H) / 10} x2={W} y2={((i + 1) * H) / 10} />
          </g>
        ))}
        {zone && (
          <g>
            <rect
              x={(zone.x / 100) * W}
              y={(zone.y / 100) * H}
              width={(zone.w / 100) * W}
              height={(zone.h / 100) * H}
              fill="var(--chart-1)"
              fillOpacity={0.16}
              stroke="var(--chart-1)"
              strokeWidth={1}
              rx={1.5}
            />
            <text x={(zone.x / 100) * W + 3} y={(zone.y / 100) * H + 7} fontSize={5.5} fill="var(--text)">
              {t('الطابور', 'Queue')}
            </text>
          </g>
        )}
        {arrow}
      </svg>
    </div>
  );
}

function PctSlider({ label, value, onChange, disabled }: { label: string; value: number; onChange: (v: number) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[minmax(0,7rem)_1fr_2.5rem] items-center gap-2 text-sm">
      <label htmlFor={id} className="text-muted">
        {label}
      </label>
      {/* المنزلق باتجاه صورة الكاميرا (يسار = ٠٪) مهما كان اتجاه الصفحة */}
      <input
        id={id}
        type="range"
        dir="ltr"
        min={0}
        max={100}
        step={1}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[var(--primary)]"
      />
      <output htmlFor={id} className="num text-end">
        {value}%
      </output>
    </div>
  );
}

/** تحديد منطقة الطابور وخط الدخول بالنسب (يسار الإطار = يسار صورة الكاميرا) */
export function ZoneEditor({ camera, onSaved }: { camera: CameraView; onSaved: (c: CameraView) => void }) {
  const { t, locale } = useI18n();
  const [zoneOn, setZoneOn] = useState(camera.queueZone !== null);
  const [zone, setZone] = useState<CameraZone>(camera.queueZone ?? DEFAULT_ZONE);
  const [lineOn, setLineOn] = useState(camera.entryLine !== null);
  const [line, setLine] = useState<CameraLine>(camera.entryLine ?? DEFAULT_LINE);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const zoneOk = !zoneOn || isValidZone(zone);
  const lineOk = !lineOn || isValidLine(line);
  const setZ = (k: keyof CameraZone) => (v: number) => {
    setMsg(null);
    setZone((z) => ({ ...z, [k]: v }));
  };
  const setL = (k: keyof CameraLine) => (v: number) => {
    setMsg(null);
    setLine((l) => ({ ...l, [k]: v }));
  };

  async function save() {
    if (!zoneOk || !lineOk) return;
    setBusy(true);
    setMsg(null);
    try {
      const v = await api<CameraView>(`/cameras/${camera.id}`, { method: 'PATCH', body: { queueZone: zoneOn ? zone : null, entryLine: lineOn ? line : null } });
      onSaved(v);
      setMsg({
        tone: 'success',
        text: t('انحفظت. توصل لخدمة التحليل مع أول اتصال وتُطبق من الدقيقة التالية.', 'Saved. The analysis service receives it on its next check-in and applies it from the next minute.'),
      });
    } catch (e) {
      setMsg({ tone: 'danger', text: errorText(e, locale, t('ما انحفظت', 'Not saved')) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2" data-testid="camera-zone-editor">
      <div className="space-y-2">
        <CameraFrame zone={zoneOn ? zone : null} line={lineOn ? line : null} />
        <p className="text-xs text-muted">
          {t(
            'رسم تخطيطي بالنسب، مو صورة من الكاميرا. افتح تطبيق الكاميرا وقدّر مكان الطابور والباب على هذا الإطار (يسار الإطار = يسار الصورة).',
            'A schematic in percentages, not an image from the camera. Open the camera’s app and estimate where the queue and door are (frame left = image left).',
          )}
        </p>
      </div>
      <div className="space-y-5">
        <fieldset className="space-y-2">
          <legend className="mb-1 flex items-center gap-2 text-sm font-bold">
            <input type="checkbox" checked={zoneOn} onChange={(e) => (setMsg(null), setZoneOn(e.target.checked))} id="cam-zone-on" data-testid="camera-zone-on" />
            <label htmlFor="cam-zone-on">{t('منطقة الطابور', 'Queue zone')}</label>
          </legend>
          <p className="text-xs text-muted">{t('من يقف داخلها يُحسب في الطابور، ومنها يُقدّر وقت الانتظار.', 'People standing inside count as the queue; wait time is estimated from it.')}</p>
          <PctSlider label={t('من اليسار', 'From left')} value={zone.x} onChange={setZ('x')} disabled={!zoneOn} />
          <PctSlider label={t('من الأعلى', 'From top')} value={zone.y} onChange={setZ('y')} disabled={!zoneOn} />
          <PctSlider label={t('العرض', 'Width')} value={zone.w} onChange={setZ('w')} disabled={!zoneOn} />
          <PctSlider label={t('الارتفاع', 'Height')} value={zone.h} onChange={setZ('h')} disabled={!zoneOn} />
          {!zoneOk && (
            <p className="text-xs font-medium text-danger">{t('المنطقة لازم تكون داخل الإطار وما تقل عن ٥٪ عرضًا وارتفاعًا.', 'The zone must fit inside the frame and be at least 5% wide and tall.')}</p>
          )}
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="mb-1 flex items-center gap-2 text-sm font-bold">
            <input type="checkbox" checked={lineOn} onChange={(e) => (setMsg(null), setLineOn(e.target.checked))} id="cam-line-on" data-testid="camera-line-on" />
            <label htmlFor="cam-line-on">{t('خط الدخول', 'Entry line')}</label>
          </legend>
          <p className="text-xs text-muted">
            {t('كل من يعبر الخط باتجاه السهم يُحسب داخلًا. ضعه على عتبة الباب.', 'Everyone crossing the line in the arrow’s direction counts as an entry. Put it on the doorway.')}
          </p>
          <PctSlider label={t('النقطة ١ أفقيًا', 'Point 1 across')} value={line.x1} onChange={setL('x1')} disabled={!lineOn} />
          <PctSlider label={t('النقطة ١ رأسيًا', 'Point 1 down')} value={line.y1} onChange={setL('y1')} disabled={!lineOn} />
          <PctSlider label={t('النقطة ٢ أفقيًا', 'Point 2 across')} value={line.x2} onChange={setL('x2')} disabled={!lineOn} />
          <PctSlider label={t('النقطة ٢ رأسيًا', 'Point 2 down')} value={line.y2} onChange={setL('y2')} disabled={!lineOn} />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!lineOn}
            onClick={() => {
              setMsg(null);
              setLine((l) => ({ x1: l.x2, y1: l.y2, x2: l.x1, y2: l.y1 }));
            }}
            data-testid="camera-line-flip"
          >
            {t('اعكس اتجاه الدخول', 'Flip entry direction')}
          </Button>
          {!lineOk && <p className="text-xs font-medium text-danger">{t('طول الخط لازم يكون ٥٪ على الأقل.', 'The line must be at least 5% long.')}</p>}
        </fieldset>
        {msg && (
          <div data-testid="camera-zone-msg">
            <Alert tone={msg.tone}>{msg.text}</Alert>
          </div>
        )}
        <Button onClick={save} loading={busy} disabled={!zoneOk || !lineOk} data-testid="camera-zone-save">
          {t('احفظ المنطقة والخط', 'Save zone and line')}
        </Button>
      </div>
    </div>
  );
}

/** اسم الكاميرا */
export function RenameCameraModal({ camera, onClose, onSaved }: { camera: CameraView; onClose: () => void; onSaved: (c: CameraView) => void }) {
  const { t, locale } = useI18n();
  const [name, setName] = useState(camera.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError(t('اكتب اسمًا (حرفين على الأقل)', 'Enter a name (at least 2 characters)'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onSaved(await api<CameraView>(`/cameras/${camera.id}`, { method: 'PATCH', body: { name: name.trim() } }));
      onClose();
    } catch (err) {
      setError(errorText(err, locale, t('ما انحفظ الاسم', 'Name not saved')));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={t('اسم الكاميرا', 'Camera name')}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label={t('الاسم', 'Name')} htmlFor="cam-rename">
          <Input id="cam-rename" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('إلغاء', 'Cancel')}
          </Button>
          <Button type="submit" loading={busy}>
            {t('احفظ', 'Save')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
