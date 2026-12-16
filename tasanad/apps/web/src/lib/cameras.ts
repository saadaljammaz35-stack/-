/**
 * أنواع واجهة الكاميرات (القسم ٣٧) كما يرجعها الخادم، ونصوص الحالات.
 * كل الأرقام مجمعة لكل دقيقة من خدمة التحليل — لا صور ولا مقاطع في أي مكان.
 */

import type { CameraConnection, CameraLine, CameraSource, CameraStatus, CameraZone } from '@tasanad/domain';

export type { CameraConnection, CameraLine, CameraStatus, CameraZone };

export interface CameraView {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  status: CameraStatus;
  connection: CameraConnection;
  offlineReason: 'STREAM_LOST' | 'NO_HEARTBEAT' | null;
  paired: boolean;
  pairingExpiresAt: string | null;
  source: CameraSource | null;
  lastSeenAt: string | null;
  firstPairedAt: string | null;
  pairedAt: string | null;
  pausedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  queueZone: CameraZone | null;
  entryLine: CameraLine | null;
  metrics: { fps: number | null; latencyMs: number | null; droppedFrames: number; reconnects: number };
}

export interface CurrentReading {
  people: number;
  queue: number | null;
  at: number;
}

export interface CameraListItem extends CameraView {
  current: CurrentReading | null;
  today: { minutes: number; entries: number | null; peopleMax: number | null; synthetic: boolean };
}

export interface CameraSettings {
  queueAlertLength: number | null;
  servicePerStaffHour: number | null;
}

export interface CameraList {
  date: string;
  quota: { limit: number; used: number };
  settings: CameraSettings;
  cameras: CameraListItem[];
}

export interface CameraHour {
  hour: number;
  minutes: number;
  peopleAvg: number | null;
  peopleMax: number | null;
  queueAvg: number | null;
  entries: number | null;
  waitSeconds: number | null;
}

export interface CameraSummary {
  minutes: number;
  entries: number | null;
  peopleAvg: number | null;
  peopleMax: number | null;
  queueMax: number | null;
  waitSeconds: number | null;
  firstAt: number | null;
  lastAt: number | null;
}

export type CameraEventKind = 'CREATED' | 'PAIRING_CODE' | 'PAIRED' | 'ONLINE' | 'STREAM_LOST' | 'NO_HEARTBEAT' | 'PAUSED' | 'RESUMED' | 'UPDATED' | 'REVOKED' | 'QUEUE_ALERT';

export interface CameraDetail {
  camera: CameraView;
  date: string;
  hours: CameraHour[];
  summary: CameraSummary;
  synthetic: boolean;
  current: CurrentReading | null;
  events: { kind: CameraEventKind; at: string; data: Record<string, unknown> | null }[];
}

export interface CameraInsights {
  days: number;
  minutes: number;
  synthetic: boolean;
  profile: { hour: number; minutes: number; days: number; peopleAvg: number | null; arrivalsPerHour: number | null }[];
  peaks: { hour: number; peopleAvg: number }[];
  servicePerStaffHour: number | null;
  staffing: { hour: number; arrivalsPerHour: number | null; staff: number | null }[] | null;
}

export interface CameraCompare {
  from: string;
  to: string;
  branches: {
    branchId: string;
    branchName: string;
    cameras: number;
    minutes: number;
    entries: number | null;
    peopleMax: number | null;
    queueMax: number | null;
    waitSeconds: number | null;
    synthetic: boolean;
  }[];
}

export interface PairingCode {
  code: string;
  expiresAt: string;
}

export const CONNECTION_LABELS: Record<CameraConnection, readonly [string, string]> = {
  ONLINE: ['متصلة', 'Online'],
  OFFLINE: ['غير متصلة', 'Offline'],
  NEVER: ['بانتظار الاتصال', 'Waiting to connect'],
  PAUSED: ['التحليل موقوف', 'Analysis paused'],
  REVOKED: ['مفكوكة الربط', 'Unlinked'],
};

export const OFFLINE_REASON_LABELS: Record<'STREAM_LOST' | 'NO_HEARTBEAT', readonly [string, string]> = {
  STREAM_LOST: ['خدمة التحليل أبلغت أن البث مقطوع', 'The analysis service reported the stream is down'],
  NO_HEARTBEAT: ['ما وصلت إشارة من خدمة التحليل', 'No signal from the analysis service'],
};

export const EVENT_LABELS: Record<CameraEventKind, readonly [string, string]> = {
  CREATED: ['أُضيفت الكاميرا', 'Camera added'],
  PAIRING_CODE: ['رمز ربط جديد', 'New pairing code'],
  PAIRED: ['رُبطت بخدمة التحليل', 'Paired with the analysis service'],
  ONLINE: ['اتصلت', 'Came online'],
  STREAM_LOST: ['انقطع البث', 'Stream lost'],
  NO_HEARTBEAT: ['انقطعت الإشارة', 'Signal lost'],
  PAUSED: ['أُوقف التحليل', 'Analysis paused'],
  RESUMED: ['استُؤنف التحليل', 'Analysis resumed'],
  UPDATED: ['عُدلت الإعدادات', 'Settings changed'],
  REVOKED: ['فُك الربط', 'Unlinked'],
  QUEUE_ALERT: ['تنبيه طابور', 'Queue alert'],
};

/** الساعة بصيغة ٢٤ (بتوقيت الرياض) */
export const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** دقيقة وثوان من ثوان */
export function formatWait(seconds: number | null, locale: 'ar' | 'en'): string {
  if (seconds === null) return '—';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (locale === 'ar') return m ? `${m} د ${s ? `${s} ث` : ''}`.trim() : `${s} ث`;
  return m ? `${m}m${s ? ` ${s}s` : ''}` : `${s}s`;
}

/** يوم الرياض الحالي YYYY-MM-DD */
export function riyadhToday(now = Date.now()): string {
  return new Date(now + 3 * 3_600_000).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
