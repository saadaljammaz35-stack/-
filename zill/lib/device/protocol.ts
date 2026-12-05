/** Messages between the app page and the on-device API worker. */
import type { ControlState } from '@/lib/core/control-state';
import type { DeviceRequest, DeviceResponse } from './runtime';

export type ToWorker = { type: 'init'; controlState: ControlState | null } | { type: 'request'; id: number; req: DeviceRequest };

export type FromWorker =
  | { type: 'ready' }
  | { type: 'response'; id: number; res: DeviceResponse }
  | { type: 'control'; state: ControlState }
  | { type: 'fatal'; message: string };
