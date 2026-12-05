/**
 * Page side of the on-device API (iOS build): turns `fetch('/api/…')` calls into requests to
 * the API worker and returns ordinary `Response` objects, so pages behave exactly as with the
 * server. If a worker cannot start, the same runtime runs inline on the page.
 *
 * ZILL Control changes are stored in this device's localStorage only.
 */
import type { ControlState } from '@/lib/core/control-state';
import type { DeviceRequest, DeviceResponse } from './runtime';
import type { FromWorker, ToWorker } from './protocol';

export const CONTROL_STORAGE_KEY = 'zill.device.control.v1';

function readStoredControl(): ControlState | null {
  try {
    const raw = localStorage.getItem(CONTROL_STORAGE_KEY);
    const s = raw ? (JSON.parse(raw) as ControlState) : null;
    return s && s.version === 1 ? s : null;
  } catch {
    return null;
  }
}

function storeControl(state: ControlState): void {
  try {
    localStorage.setItem(CONTROL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    console.error('[zill] could not store ZILL Control state on this device');
  }
}

type Pending = { req: DeviceRequest; resolve: (r: DeviceResponse) => void };

/** Built by scripts/build-device.mjs next to the exported pages. */
export const WORKER_URL = '/device/zill-api-worker.js';

/** Where the on-device API runs ('worker' once the worker is ready, 'inline' after a fallback). */
function setMode(mode: 'starting' | 'worker' | 'inline'): void {
  (globalThis as { __zillApiMode?: string }).__zillApiMode = mode;
}

let worker: Worker | null = null;
let workerFailed = false;
let nextId = 1;
const pending = new Map<number, Pending>();

async function runInline(req: DeviceRequest): Promise<DeviceResponse> {
  const rt = await import('./runtime');
  await rt.initDeviceRuntime({ controlState: readStoredControl(), onControlChange: storeControl });
  return rt.handleDeviceRequest(req);
}

function failOver(reason: string): void {
  if (workerFailed) return;
  workerFailed = true;
  setMode('inline');
  console.warn(`[zill] API worker unavailable (${reason}) — running on the page instead`);
  worker?.terminate();
  worker = null;
  const left = [...pending.values()];
  pending.clear();
  for (const p of left) void runInline(p.req).then(p.resolve);
}

function getWorker(): Worker | null {
  if (worker || workerFailed) return worker;
  try {
    setMode('starting');
    worker = new Worker(WORKER_URL, { name: 'zill-api' });
  } catch (e) {
    failOver(e instanceof Error ? e.message : 'construct');
    return null;
  }
  worker.onmessage = (ev: MessageEvent<FromWorker>) => {
    const m = ev.data;
    if (m.type === 'ready') {
      setMode('worker');
      // One line for the app log (the iOS Simulator check in CI looks for it).
      console.info('[zill] on-device API ready (worker)');
    } else if (m.type === 'control') storeControl(m.state);
    else if (m.type === 'fatal') failOver(m.message);
    else {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      p.resolve(m.res);
    }
  };
  worker.onerror = (ev) => {
    ev.preventDefault();
    failOver(ev.message || 'error');
  };
  const init: ToWorker = { type: 'init', controlState: readStoredControl() };
  worker.postMessage(init);
  return worker;
}

function bodyText(body: BodyInit | null | undefined): string | null {
  if (body === null || body === undefined) return null;
  if (typeof body === 'string') return body;
  throw new Error('Only string request bodies are supported by the on-device API');
}

/** `fetch` replacement for `/api/…` URLs in the iOS build. */
export async function deviceFetch(url: string, init?: RequestInit): Promise<Response> {
  const req: DeviceRequest = { method: (init?.method ?? 'GET').toUpperCase(), url, body: bodyText(init?.body) };
  const w = getWorker();
  const res = w
    ? await new Promise<DeviceResponse>((resolve) => {
        const id = nextId++;
        pending.set(id, { req, resolve });
        const msg: ToWorker = { type: 'request', id, req };
        w.postMessage(msg);
      })
    : await runInline(req);
  return new Response(JSON.stringify(res.body), { status: res.status, headers: res.headers });
}
