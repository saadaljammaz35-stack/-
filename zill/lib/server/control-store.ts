/**
 * Server backend of ZILL Control: storage and write authorisation.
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
 *
 * The state logic itself is platform-neutral (`lib/core/control-state.ts`); importing this
 * module installs the server backend and re-exports it.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { installControlBackend, type ControlAuthMode, type ControlBackend, type ControlState } from '@/lib/core/control-state';
import { ApiError } from '@/lib/core/errors';

export {
  applyServiceOverrides,
  controlStoreInfo,
  createRestriction,
  listAudit,
  listRestrictions,
  removeRestriction,
  resetControlStore,
  updateRestriction,
  updateServiceAvailability,
  type ControlAuthMode,
} from '@/lib/core/control-state';

function storeMode(): 'file' | 'memory' {
  return process.env.ZILL_CONTROL_STORE === 'memory' ? 'memory' : 'file';
}

function storeFile(): string {
  return path.join(process.env.ZILL_CONTROL_DATA_DIR || path.join(process.cwd(), '.data'), 'control-state.json');
}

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

export const serverControlBackend: ControlBackend = {
  storeMode,
  authMode: controlAuthMode,
  warnings: controlConfigWarnings,
  load() {
    if (storeMode() !== 'file' || !existsSync(storeFile())) return null;
    return JSON.parse(readFileSync(storeFile(), 'utf8')) as ControlState;
  },
  save(s) {
    if (storeMode() !== 'file') return;
    const file = storeFile();
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(s, null, 2));
    renameSync(tmp, file);
  },
};

installControlBackend(serverControlBackend);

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
