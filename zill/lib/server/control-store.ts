/**
 * ZILL Control state: operator-defined route restrictions, service availability
 * overrides and an append-only audit log.
 *
 * Storage: a local JSON file (`.data/control-state.json`, default) or memory
 * (`ZILL_CONTROL_STORE=memory`). No external database is required.
 *
 * Authorisation (enforced on the SERVER for every write):
 *   - `ZILL_CONTROL_TOKEN` (≥ 16 chars) set → writes need `Authorization: Bearer <token>`.
 *   - else `ZILL_CONTROL_LOCAL_MODE=true` or `next dev` → writes allowed only for
 *     requests addressed to a loopback host (local single-machine use).
 *   - otherwise → READ-ONLY: every write is refused with 403.
 * There is no fake login screen: either a real bearer token is checked, or the
 * panel is read-only.
 */
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AuditLogEntry, Availability, RouteRestriction, ServicePoint } from '@/types/domain';
import { ApiError } from './http';

export type ControlAuthMode = 'token' | 'local' | 'read-only';

interface ServiceOverride {
  availability: Availability;
  note: string | null;
  updatedAtIso: string;
}

interface ControlState {
  version: 1;
  restrictions: RouteRestriction[];
  serviceOverrides: Record<string, ServiceOverride>;
  audit: AuditLogEntry[];
}

const MAX_AUDIT = 2000;
const empty = (): ControlState => ({ version: 1, restrictions: [], serviceOverrides: {}, audit: [] });

const g = globalThis as unknown as { __zillControl?: { state: ControlState | null } };
const holder = (g.__zillControl ??= { state: null });

function storeMode(): 'file' | 'memory' {
  return process.env.ZILL_CONTROL_STORE === 'memory' ? 'memory' : 'file';
}

function storeFile(): string {
  return path.join(process.env.ZILL_CONTROL_DATA_DIR || path.join(process.cwd(), '.data'), 'control-state.json');
}

function load(): ControlState {
  if (holder.state) return holder.state;
  let s = empty();
  if (storeMode() === 'file' && existsSync(storeFile())) {
    try {
      const parsed = JSON.parse(readFileSync(storeFile(), 'utf8')) as ControlState;
      if (parsed.version === 1) s = { ...empty(), ...parsed };
    } catch {
      console.error('[zill] control-state.json unreadable — starting empty (file left untouched)');
    }
  }
  holder.state = s;
  return s;
}

function persist(s: ControlState): void {
  holder.state = s;
  if (storeMode() !== 'file') return;
  const file = storeFile();
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2));
  renameSync(tmp, file);
}

export function resetControlStore(): void {
  holder.state = empty();
  if (storeMode() === 'file') persist(holder.state);
}

// ---- Authorisation -----------------------------------------------------------

export function controlAuthMode(): ControlAuthMode {
  const token = process.env.ZILL_CONTROL_TOKEN ?? '';
  if (token.length >= 16) return 'token';
  if (process.env.ZILL_CONTROL_LOCAL_MODE === 'true' || process.env.NODE_ENV === 'development') return 'local';
  return 'read-only';
}

export function controlConfigWarnings(): string[] {
  const w: string[] = [];
  const token = process.env.ZILL_CONTROL_TOKEN ?? '';
  if (token.length > 0 && token.length < 16) w.push('ZILL_CONTROL_TOKEN is shorter than 16 characters and is ignored.');
  return w;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const sha = (s: string) => createHash('sha256').update(s).digest();

/** Throws 401/403 unless the request may modify control state. Returns the actor label. */
export function authorizeControlWrite(req: Request): string {
  const mode = controlAuthMode();
  const host = (req.headers.get('host') ?? new URL(req.url).host).toLowerCase();
  const origin = req.headers.get('origin');
  if (origin) {
    let originHost = '';
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      originHost = '';
    }
    if (originHost !== host) throw new ApiError('CONTROL_READ_ONLY', 'Cross-origin control writes are refused');
  }
  if (mode === 'token') {
    const auth = req.headers.get('authorization') ?? '';
    const m = /^Bearer\s+(.+)$/i.exec(auth);
    if (!m || !timingSafeEqual(sha((m[1] as string).trim()), sha(process.env.ZILL_CONTROL_TOKEN as string))) {
      throw new ApiError('UNAUTHORIZED', 'A valid control token is required');
    }
    return 'token-holder';
  }
  if (mode === 'local') {
    const hostname = host.replace(/:\d+$/, '');
    if (!LOOPBACK.has(hostname)) throw new ApiError('CONTROL_READ_ONLY', 'Local mode accepts writes only on a loopback host');
    return 'local-operator';
  }
  throw new ApiError('CONTROL_READ_ONLY', 'ZILL Control is read-only on this deployment');
}

// ---- Restrictions ------------------------------------------------------------

export function listRestrictions(datasetId?: string): RouteRestriction[] {
  const all = load().restrictions;
  return datasetId ? all.filter((r) => r.datasetId === datasetId) : [...all];
}

function audit(s: ControlState, e: Omit<AuditLogEntry, 'id' | 'atIso'>): void {
  s.audit.push({ id: randomUUID(), atIso: new Date().toISOString(), ...e });
  if (s.audit.length > MAX_AUDIT) s.audit.splice(0, s.audit.length - MAX_AUDIT);
}

export function createRestriction(input: Omit<RouteRestriction, 'id' | 'createdAtIso' | 'updatedAtIso' | 'source'>, actor: string): RouteRestriction {
  const s = load();
  const now = new Date().toISOString();
  const r: RouteRestriction = { ...input, id: randomUUID(), source: 'ZILL_CONTROL_DEMO', createdAtIso: now, updatedAtIso: now };
  s.restrictions.push(r);
  audit(s, { action: 'RESTRICTION_CREATED', targetType: 'restriction', targetId: r.id, datasetId: r.datasetId, previousValue: null, newValue: r, actor });
  persist(s);
  return r;
}

export function updateRestriction(id: string, patch: Partial<Pick<RouteRestriction, 'status' | 'reason' | 'validFromIso' | 'validToIso'>>, actor: string): RouteRestriction {
  const s = load();
  const i = s.restrictions.findIndex((r) => r.id === id);
  const prev = s.restrictions[i];
  if (i < 0 || !prev) throw new ApiError('NOT_FOUND', `Unknown restriction '${id}'`);
  const next: RouteRestriction = { ...prev, ...patch, updatedAtIso: new Date().toISOString() };
  s.restrictions[i] = next;
  audit(s, { action: 'RESTRICTION_UPDATED', targetType: 'restriction', targetId: id, datasetId: prev.datasetId, previousValue: prev, newValue: next, actor });
  persist(s);
  return next;
}

export function removeRestriction(id: string, actor: string): void {
  const s = load();
  const i = s.restrictions.findIndex((r) => r.id === id);
  const prev = s.restrictions[i];
  if (i < 0 || !prev) throw new ApiError('NOT_FOUND', `Unknown restriction '${id}'`);
  s.restrictions.splice(i, 1);
  audit(s, { action: 'RESTRICTION_REMOVED', targetType: 'restriction', targetId: id, datasetId: prev.datasetId, previousValue: prev, newValue: null, actor });
  persist(s);
}

// ---- Services ----------------------------------------------------------------

const okey = (datasetId: string, serviceId: string) => `${datasetId}::${serviceId}`;

export function applyServiceOverrides(datasetId: string, services: ServicePoint[]): ServicePoint[] {
  const o = load().serviceOverrides;
  return services.map((sv) => {
    const ov = o[okey(datasetId, sv.id)];
    if (!ov) return { ...sv, availabilitySource: 'DATASET', controlNote: null };
    return { ...sv, availability: ov.availability, lastVerifiedIso: ov.updatedAtIso, availabilitySource: 'ZILL_CONTROL', controlNote: ov.note };
  });
}

export function updateServiceAvailability(datasetId: string, service: ServicePoint, availability: Availability, note: string | null, actor: string): ServicePoint {
  const s = load();
  const k = okey(datasetId, service.id);
  const prev = s.serviceOverrides[k] ?? null;
  const next: ServiceOverride = { availability, note, updatedAtIso: new Date().toISOString() };
  s.serviceOverrides[k] = next;
  audit(s, { action: 'SERVICE_UPDATED', targetType: 'service', targetId: service.id, datasetId, previousValue: prev ?? { availability: service.availability }, newValue: next, actor });
  persist(s);
  return applyServiceOverrides(datasetId, [service])[0] as ServicePoint;
}

export function listAudit(datasetId?: string, limit = 200): AuditLogEntry[] {
  const a = load().audit;
  const f = datasetId ? a.filter((e) => e.datasetId === datasetId) : a;
  return f.slice(-limit).reverse();
}

export function controlStoreInfo(): { mode: 'file' | 'memory'; authMode: ControlAuthMode; warnings: string[] } {
  return { mode: storeMode(), authMode: controlAuthMode(), warnings: controlConfigWarnings() };
}
