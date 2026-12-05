/**
 * ZILL Control state (platform-neutral): operator-defined route restrictions, service
 * availability overrides and an append-only audit log.
 *
 * Persistence and write authorisation are supplied by the platform:
 *   - server (`lib/server/control-store.ts`): JSON file or memory; bearer token, loopback-only
 *     local mode, or read-only — enforced on the server for every write;
 *   - device (`lib/device/…`, iOS build): kept on the phone only (localStorage), single local user.
 */
import type { AuditLogEntry, Availability, RouteRestriction, ServicePoint } from '@/types/domain';
import { ApiError, newId } from './errors';

/** 'device': the iOS build — state lives on this phone only and is never shared. */
export type ControlAuthMode = 'token' | 'local' | 'read-only' | 'device';
export type ControlStoreMode = 'file' | 'memory' | 'device';

interface ServiceOverride {
  availability: Availability;
  note: string | null;
  updatedAtIso: string;
}

export interface ControlState {
  version: 1;
  restrictions: RouteRestriction[];
  serviceOverrides: Record<string, ServiceOverride>;
  audit: AuditLogEntry[];
}

export interface ControlBackend {
  storeMode(): ControlStoreMode;
  authMode(): ControlAuthMode;
  warnings(): string[];
  /** Stored state, or null when nothing is stored yet. */
  load(): ControlState | null;
  save(state: ControlState): void;
}

const MAX_AUDIT = 2000;
export const emptyControlState = (): ControlState => ({ version: 1, restrictions: [], serviceOverrides: {}, audit: [] });

const memoryBackend: ControlBackend = {
  storeMode: () => 'memory',
  authMode: () => 'read-only',
  warnings: () => [],
  load: () => null,
  save: () => undefined,
};

const g = globalThis as unknown as { __zillControl?: { state: ControlState | null; backend: ControlBackend } };
const holder = (g.__zillControl ??= { state: null, backend: memoryBackend });

/** Install the platform backend. The in-memory state is re-read from it on next use. */
export function installControlBackend(backend: ControlBackend): void {
  if (holder.backend === backend) return;
  holder.backend = backend;
  holder.state = null;
}

function load(): ControlState {
  if (holder.state) return holder.state;
  let s = emptyControlState();
  try {
    const stored = holder.backend.load();
    if (stored && stored.version === 1) s = { ...emptyControlState(), ...stored };
  } catch {
    console.error('[zill] stored control state unreadable — starting empty (stored copy left untouched)');
  }
  holder.state = s;
  return s;
}

function persist(s: ControlState): void {
  holder.state = s;
  holder.backend.save(s);
}

export function resetControlStore(): void {
  persist(emptyControlState());
}

/** The current state (for the device API to hand back to its host for storage). */
export function controlSnapshot(): ControlState {
  return load();
}

// ---- Restrictions ------------------------------------------------------------

export function listRestrictions(datasetId?: string): RouteRestriction[] {
  const all = load().restrictions;
  return datasetId ? all.filter((r) => r.datasetId === datasetId) : [...all];
}

function audit(s: ControlState, e: Omit<AuditLogEntry, 'id' | 'atIso'>): void {
  s.audit.push({ id: newId(), atIso: new Date().toISOString(), ...e });
  if (s.audit.length > MAX_AUDIT) s.audit.splice(0, s.audit.length - MAX_AUDIT);
}

export function createRestriction(input: Omit<RouteRestriction, 'id' | 'createdAtIso' | 'updatedAtIso' | 'source'>, actor: string): RouteRestriction {
  const s = load();
  const now = new Date().toISOString();
  const r: RouteRestriction = { ...input, id: newId(), source: 'ZILL_CONTROL_DEMO', createdAtIso: now, updatedAtIso: now };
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

export function controlStoreInfo(): { mode: ControlStoreMode; authMode: ControlAuthMode; warnings: string[] } {
  return { mode: holder.backend.storeMode(), authMode: holder.backend.authMode(), warnings: holder.backend.warnings() };
}
