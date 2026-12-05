/// <reference lib="webworker" />
/**
 * Web Worker running the on-device API, so route planning, shadows, forecasts and research
 * batches never block the interface. Bundled by esbuild into `out/device/zill-api-worker.js`
 * (scripts/build-device.mjs) as a classic worker with the datasets inlined.
 */
import './process-shim';
import { handleDeviceRequest, initDeviceRuntime } from './runtime';
import type { FromWorker, ToWorker } from './protocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const send = (m: FromWorker) => scope.postMessage(m);

scope.onmessage = (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  if (m.type === 'init') {
    initDeviceRuntime({ controlState: m.controlState, onControlChange: (state) => send({ type: 'control', state }) }).then(
      () => send({ type: 'ready' }),
      (e: unknown) => send({ type: 'fatal', message: e instanceof Error ? e.message : String(e) }),
    );
    return;
  }
  void handleDeviceRequest(m.req).then((res) => send({ type: 'response', id: m.id, res }));
};
