/**
 * On-device API runtime (iOS build). Runs the same endpoint table as the server
 * (`lib/core/endpoints.ts`) against the bundled datasets, inside a Web Worker (or inline as a
 * fallback). Nothing is sent to any ZILL server: there is none in this build.
 *
 * ZILL Control on the device: changes are kept on this phone only (the host page stores them in
 * localStorage) and are never shared with other devices. The UI says so.
 */
import './process-shim';
import type { Dataset } from '@/types/domain';
import { installDatasetSource } from '@/lib/core/datasets';
import { installControlBackend, type ControlBackend, type ControlState } from '@/lib/core/control-state';
import { setRuntimeInfo } from '@/lib/core/services';
import { matchEndpoint } from '@/lib/core/endpoints';
import { ApiError, ERROR_STATUS, errorEnvelope, parseJsonBody } from '@/lib/core/errors';
import { BUNDLED_DATASETS, type BundledDataset } from './datasets';

export const DEVICE_ACTOR = 'device-operator';

export interface DeviceRequest {
  method: string;
  /** Path and query, e.g. `/api/services?datasetId=demo-district`. */
  url: string;
  body: string | null;
}

export interface DeviceResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface DeviceRuntimeOptions {
  /** Control state stored on this device, or null. */
  controlState: ControlState | null;
  /** Called with the new state after every Control change, to be stored by the host. */
  onControlChange(state: ControlState): void;
  /** Override the bundled datasets (tests). */
  datasets?: BundledDataset[];
}

let ready: Promise<void> | null = null;

/** Install the device backends and load the bundled datasets (idempotent). */
export function initDeviceRuntime(opts: DeviceRuntimeOptions): Promise<void> {
  if (ready) return ready;
  const list = opts.datasets ?? BUNDLED_DATASETS;
  let stored = opts.controlState;
  const backend: ControlBackend = {
    storeMode: () => 'device',
    authMode: () => 'device',
    warnings: () => [],
    load: () => stored,
    save(s) {
      stored = s;
      opts.onControlChange(JSON.parse(JSON.stringify(s)) as ControlState);
    },
  };
  installControlBackend(backend);
  setRuntimeInfo({ platform: 'device', detail: 'On-device engines (iOS app build); no ZILL server' });
  ready = Promise.all(list.map(async (d) => [d.id, await d.load()] as const)).then((loaded) => {
    const byId = new Map<string, Dataset>(loaded);
    installDatasetSource({
      entries: () => list.map(({ id, mode }) => ({ id, mode })),
      read(id) {
        const ds = byId.get(id);
        if (!ds) throw new Error(`Dataset '${id}' is not bundled`);
        return ds;
      },
    });
  });
  ready.catch(() => {
    ready = null; // allow a retry on the next request
  });
  return ready;
}

const HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' };

function errorResult(err: unknown): DeviceResponse {
  if (err instanceof ApiError) return { status: ERROR_STATUS[err.code], headers: { ...HEADERS, ...err.headers }, body: errorEnvelope(err) };
  console.error('[zill] device API error', err instanceof Error ? `${err.name}: ${err.message}` : err);
  return { status: 500, headers: HEADERS, body: { error: { code: 'INTERNAL_ERROR', message: 'Internal error' } } };
}

/** Handle one API request on the device. Requires `initDeviceRuntime` first. */
export async function handleDeviceRequest(req: DeviceRequest): Promise<DeviceResponse> {
  try {
    if (!ready) throw new Error('Device runtime not initialised');
    await ready;
    const url = new URL(req.url, 'http://device.invalid');
    const match = matchEndpoint(req.method, url.pathname);
    if (match === null) throw new ApiError('NOT_FOUND', `No API endpoint at ${url.pathname}`);
    if (match === 'METHOD') return { status: 405, headers: HEADERS, body: { error: { code: 'BAD_REQUEST', message: `Method ${req.method} not allowed` } } };
    const result = await match.endpoint.run({
      query: Object.fromEntries(url.searchParams.entries()),
      params: match.params,
      readBody: async () => parseJsonBody(req.body ?? ''),
      authorizeWrite: () => DEVICE_ACTOR,
    });
    return { status: result.status ?? 200, headers: HEADERS, body: result.body };
  } catch (e) {
    return errorResult(e);
  }
}
