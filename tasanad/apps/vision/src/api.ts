import type { CameraLine, CameraZone } from '@tasanad/domain';
import type { MinuteBucket } from '@tasanad/vision';

/**
 * عميل مسارات خدمة التحليل في خادم تسنّد (`/api/cameras/agent/*`).
 * لا جلسة مستخدم ولا كوكي: الربط برمز مؤقت، والباقي بترويسة `Authorization: Camera <token>`.
 * ما يُرسل إلا نبضة الاتصال وأرقام الدقائق — لا صورة ولا مقطع.
 */

export type AgentStatus = 'ACTIVE' | 'PAUSED' | 'REVOKED';

export interface AgentConfig {
  status: AgentStatus;
  queueZone: CameraZone | null;
  entryLine: CameraLine | null;
}

export interface PairResult {
  cameraId: string;
  token: string;
  name: string;
  branchName: string;
  config: AgentConfig & { bucketSeconds: number };
}

export interface Heartbeat {
  at: number;
  streamUp: boolean;
  fps: number | null;
  latencyMs: number | null;
  droppedFrames: number;
  reconnects: number;
}

export type IngestSource = 'SYNTHETIC' | 'LIVE';

export interface IngestBody {
  source: IngestSource;
  heartbeat: Heartbeat;
  buckets: MinuteBucket[];
}

export interface IngestResult {
  accepted: number;
  duplicates: number;
  rejected: { start: number; problem: string }[];
  config: AgentConfig;
}

export type ApiResult<T> =
  | { ok: true; status: number; body: T; ms: number }
  | { ok: false; status: number; code: string | null; message: string; details: unknown; ms: number };

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  statusText: string;
  text(): Promise<string>;
}>;

export class AgentApi {
  private readonly base: string;

  constructor(
    base: string,
    private readonly token: string | null,
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike,
    private readonly timeoutMs = 15_000,
  ) {
    this.base = base.replace(/\/+$/, '');
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown, auth = true): Promise<ApiResult<T>> {
    const t0 = performance.now();
    const headers: Record<string, string> = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (auth) {
      if (!this.token) throw new Error('camera token missing');
      headers.authorization = `Camera ${this.token}`;
    }
    try {
      const res = await this.fetchImpl(this.base + path, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const text = await res.text();
      const ms = Math.round(performance.now() - t0);
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      if (res.ok) return { ok: true, status: res.status, body: parsed as T, ms };
      const err = (parsed as { error?: { code?: string; messageEn?: string; details?: unknown } } | null)?.error;
      return { ok: false, status: res.status, code: err?.code ?? null, message: err?.messageEn ?? res.statusText, details: err?.details ?? null, ms };
    } catch (e) {
      return { ok: false, status: 0, code: 'NETWORK', message: (e as Error).message, details: null, ms: Math.round(performance.now() - t0) };
    }
  }

  pair(code: string): Promise<ApiResult<PairResult>> {
    return this.call<PairResult>('POST', '/cameras/agent/pair', { code }, false);
  }

  config(): Promise<ApiResult<AgentConfig & { cameraId: string; bucketSeconds: number }>> {
    return this.call('GET', '/cameras/agent/config');
  }

  ingest(body: IngestBody): Promise<ApiResult<IngestResult>> {
    return this.call<IngestResult>('POST', '/cameras/agent/ingest', body);
  }
}
