/** العامل: ينفّذ المهام المجدولة. تشغيل أكثر من نسخة آمن، فكل مهمة تُقفل لعامل واحد. */
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadNoiseKey, runDueJobs } from '@sumu/server';
import { createDeps, createPool, loadConfig } from '@sumu/server/node';
import manifest from '../package.json' with { type: 'json' };

const config = loadConfig(manifest.version);
const pool = createPool(config.databaseUrl, 4);
const deps = createDeps(pool, config);
pool.on('error', (error) => deps.log.error('db.idle_client_failed', { message: error.message }));

const workerId = `${hostname()}-${randomUUID().slice(0, 8)}`;
const intervalMs = Number(process.env['WORKER_INTERVAL_MS'] ?? 5_000);
const stop = new AbortController();
process.on('SIGTERM', () => stop.abort());
process.on('SIGINT', () => stop.abort());

await loadNoiseKey(deps);
deps.log.info('worker.started', { workerId });
while (!stop.signal.aborted) {
  try {
    const processed = await runDueJobs(deps, workerId);
    if (processed > 0) deps.log.info('worker.processed', { processed });
  } catch (error) {
    deps.log.error('worker.tick_failed', {
      message: error instanceof Error ? error.message : String(error),
    });
  }
  await sleep(intervalMs, undefined, { signal: stop.signal }).catch(() => undefined);
}
await deps.db.destroy();
deps.log.info('worker.stopped', { workerId });
