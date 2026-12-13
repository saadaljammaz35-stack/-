'use client';

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { api, ApiError } from './api';

/**
 * تخزين نقطة البيع على الجهاز (IndexedDB):
 * - queue: عمليات بيع لم تصل للخادم بعد. المعرف (UUID) يُنشأ على الجهاز ويبقى ثابتًا، والحمولة تُحفظ كما هي
 *   فإعادة الإرسال تعطي نفس البصمة والخادم لا يكررها.
 * - menus: آخر منيو لكل فرع للبيع بدون اتصال.
 * - rejected: عمليات رفضها الخادم نهائيًا (تبقى ظاهرة للمراجعة ولا تُحذف بصمت).
 */
export interface QueuedOp {
  opId: string;
  tenantId: string;
  kind: 'order.create';
  payload: Record<string, unknown>;
  createdAt: string;
  attempts: number;
  lastError?: string | null;
}

export interface RejectedOp extends QueuedOp {
  rejectedAt: string;
  error: { code: string; message: string };
}

interface PosDB extends DBSchema {
  queue: { key: string; value: QueuedOp; indexes: { byTenant: string } };
  menus: { key: string; value: { key: string; savedAt: string; menu: unknown } };
  rejected: { key: string; value: RejectedOp; indexes: { byTenant: string } };
}

let dbPromise: Promise<IDBPDatabase<PosDB>> | null = null;
function db() {
  if (!dbPromise) {
    dbPromise = openDB<PosDB>('tasanad-pos', 1, {
      upgrade(d) {
        const q = d.createObjectStore('queue', { keyPath: 'opId' });
        q.createIndex('byTenant', 'tenantId');
        d.createObjectStore('menus', { keyPath: 'key' });
        const r = d.createObjectStore('rejected', { keyPath: 'opId' });
        r.createIndex('byTenant', 'tenantId');
      },
    });
  }
  return dbPromise;
}

export async function enqueue(op: Omit<QueuedOp, 'attempts' | 'createdAt'>): Promise<void> {
  const d = await db();
  // put وليس add: لو انحفظت نفس العملية مرتين (نقرتين) تبقى سجل واحد
  await d.put('queue', { ...op, attempts: 0, createdAt: new Date().toISOString() });
}

export async function pendingOps(tenantId: string): Promise<QueuedOp[]> {
  const d = await db();
  const all = await d.getAllFromIndex('queue', 'byTenant', tenantId);
  return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function rejectedOps(tenantId: string): Promise<RejectedOp[]> {
  const d = await db();
  return d.getAllFromIndex('rejected', 'byTenant', tenantId);
}

export async function dismissRejected(opId: string): Promise<void> {
  const d = await db();
  await d.delete('rejected', opId);
}

export async function saveMenu(tenantId: string, branchId: string, menu: unknown) {
  const d = await db();
  await d.put('menus', { key: `${tenantId}:${branchId}`, savedAt: new Date().toISOString(), menu });
}

export async function loadMenu<T>(tenantId: string, branchId: string): Promise<{ savedAt: string; menu: T } | null> {
  const d = await db();
  const r = await d.get('menus', `${tenantId}:${branchId}`);
  return r ? { savedAt: r.savedAt, menu: r.menu as T } : null;
}

export interface SyncSummary {
  applied: number;
  rejected: number;
  retry: number;
  offline: boolean;
}

type SyncResult = { opId: string; status: 'APPLIED' | 'REJECTED' | 'RETRY'; error?: { code: string; message: string } };

let running: Promise<SyncSummary> | null = null;

/** يرسل الطابور للخادم على دفعات. لا تعمل مزامنتان معًا في نفس الصفحة، وبين التبويبات عبر Web Locks. */
export function syncQueue(tenantId: string): Promise<SyncSummary> {
  if (running) return running;
  const work = async (): Promise<SyncSummary> => {
    const sum: SyncSummary = { applied: 0, rejected: 0, retry: 0, offline: false };
    const d = await db();
    const ops = await pendingOps(tenantId);
    for (let i = 0; i < ops.length; i += 50) {
      const chunk = ops.slice(i, i + 50);
      let results: SyncResult[];
      try {
        const r = await api<{ results: SyncResult[] }>('/pos/sync', { body: { ops: chunk.map((o) => ({ opId: o.opId, kind: o.kind, payload: o.payload })) } });
        results = r.results;
      } catch (e) {
        if (e instanceof ApiError && (e.status === 0 || e.status >= 500 || e.status === 429)) {
          sum.offline = e.status === 0;
          sum.retry += chunk.length;
          break;
        }
        // خطأ في الطلب كله (صلاحية/جلسة): نبقي العمليات كما هي ونوقف
        sum.retry += chunk.length;
        break;
      }
      for (const res of results) {
        const op = chunk.find((o) => o.opId === res.opId);
        if (!op) continue;
        if (res.status === 'APPLIED') {
          await d.delete('queue', op.opId);
          sum.applied++;
        } else if (res.status === 'REJECTED') {
          const tx = d.transaction(['queue', 'rejected'], 'readwrite');
          await tx.objectStore('rejected').put({ ...op, rejectedAt: new Date().toISOString(), error: res.error ?? { code: 'REJECTED', message: '' } });
          await tx.objectStore('queue').delete(op.opId);
          await tx.done;
          sum.rejected++;
        } else {
          await d.put('queue', { ...op, attempts: op.attempts + 1, lastError: res.error?.message ?? null });
          sum.retry++;
        }
      }
    }
    return sum;
  };
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  running = (locks ? (locks.request(`tasanad-pos-sync:${tenantId}`, work) as unknown as Promise<SyncSummary>) : work()).finally(() => {
    running = null;
  });
  return running;
}
