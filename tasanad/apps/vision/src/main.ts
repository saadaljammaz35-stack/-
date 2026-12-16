#!/usr/bin/env node
import { cpus } from 'node:os';
import { SCENE_CONDITIONS, type SceneCondition } from '@tasanad/vision';
import { AgentApi, type IngestSource } from './api.js';
import { fullBench } from './bench.js';
import { replay } from './replay.js';
import { CameraRunner } from './runner.js';
import { FfmpegSource, redactUrl, SyntheticLiveSource } from './sources.js';
import { Uplink, type Logger } from './uplink.js';

/**
 * tasanad-vision — خدمة تحليل الكاميرات (منفصلة عن الخادم، تشتغل قريب من الكاميرات أو في السحابة).
 *
 *   pair   --api <url> --code <XXXX-XXXX>          ربط كاميرا برمز من لوحة التاجر، يطبع الرمز الدائم مرة واحدة
 *   run    --api <url> (--source synthetic | --input <rtsp-url|file>) [--declare synthetic]
 *   replay --api <url> --minutes <n> [--cut-after <m>]   مشهد اصطناعي بوقت سريع (للتجربة)
 *   bench  [--decode] [--accuracy] [--seconds 20]        قياس التكلفة والدقة على هذا الجهاز
 *
 * الرمز الدائم يُقرأ من متغير البيئة CAMERA_TOKEN (لا من سطر الأوامر حتى ما يظهر في قائمة العمليات).
 * السجلات JSON على stderr، وما فيها رمز ولا رابط بث ولا صورة.
 */

const USAGE = `tasanad-vision <pair|run|replay|bench> [options]
  pair   --api URL --code CODE
  run    --api URL (--source synthetic [--condition normal] [--seed N] [--cut-after-sec S] | --input RTSP_OR_FILE [--declare synthetic]) [--fps 5]
  replay --api URL --minutes N [--cut-after M] [--condition normal] [--seed N]
  bench  [--decode] [--accuracy] [--seconds 20] [--ffmpeg PATH]
env: CAMERA_TOKEN (run, replay)`;

function parseArgs(argv: string[]): { cmd: string | undefined; flags: Map<string, string | true> } {
  const [cmd, ...rest] = argv;
  const flags = new Map<string, string | true>();
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (!a.startsWith('--')) throw new UsageError(`unexpected argument: ${a}`);
    const key = a.slice(2);
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags.set(key, next);
      i++;
    } else flags.set(key, true);
  }
  return { cmd, flags };
}

class UsageError extends Error {}

const log: Logger = (event, data) => {
  process.stderr.write(JSON.stringify({ at: new Date().toISOString(), event, ...data }) + '\n');
};

function str(flags: Map<string, string | true>, key: string, required = false): string | undefined {
  const v = flags.get(key);
  if (v === undefined || v === true) {
    if (required) throw new UsageError(`--${key} is required`);
    return undefined;
  }
  return v;
}

function num(flags: Map<string, string | true>, key: string, min: number, max: number): number | undefined {
  const v = str(flags, key);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new UsageError(`--${key} must be between ${min} and ${max}`);
  return n;
}

function condition(flags: Map<string, string | true>): SceneCondition | undefined {
  const c = str(flags, 'condition');
  if (c === undefined) return undefined;
  if (!(SCENE_CONDITIONS as readonly string[]).includes(c)) throw new UsageError(`--condition must be one of ${SCENE_CONDITIONS.join(', ')}`);
  return c as SceneCondition;
}

function apiUrl(flags: Map<string, string | true>): string {
  const api = str(flags, 'api', true)!;
  if (!/^https?:\/\//.test(api)) throw new UsageError('--api must be an http(s) URL, e.g. https://tasanad.example/api');
  if (api.startsWith('http://') && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(api)) {
    throw new UsageError('--api must use https outside localhost (the camera token is sent with every request)');
  }
  return api;
}

function token(): string {
  const t = process.env.CAMERA_TOKEN ?? '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(t)) throw new UsageError('CAMERA_TOKEN env var is missing or malformed (run `pair` first)');
  return t;
}

async function main(argv: string[]): Promise<number> {
  const { cmd, flags } = parseArgs(argv);
  switch (cmd) {
    case 'pair': {
      const api = new AgentApi(apiUrl(flags), null);
      const r = await api.pair(str(flags, 'code', true)!);
      if (!r.ok) {
        log('pair_failed', { status: r.status, code: r.code, message: r.message });
        return 1;
      }
      process.stderr.write('Store this token securely (env CAMERA_TOKEN). It is shown only once; pairing again replaces it.\n');
      process.stdout.write(JSON.stringify({ cameraId: r.body.cameraId, name: r.body.name, branchName: r.body.branchName, token: r.body.token }) + '\n');
      return 0;
    }
    case 'run': {
      const api = new AgentApi(apiUrl(flags), token());
      const input = str(flags, 'input');
      const synthetic = flags.get('source') === 'synthetic';
      if (!input === !synthetic) throw new UsageError('use exactly one of --source synthetic or --input <rtsp-url|file>');
      const fps = num(flags, 'fps', 1, 15) ?? 5;
      // مقطع اختباري عبر --input يجب أن يُعلن «اصطناعي» حتى ما يختلط بأرقام حقيقية
      const ingestSource: IngestSource = synthetic || flags.get('declare') === 'synthetic' ? 'SYNTHETIC' : 'LIVE';
      const cutAfterSec = num(flags, 'cut-after-sec', 1, 86_400);
      const seed = num(flags, 'seed', 0, 2 ** 31);
      const cond = condition(flags);
      const makeSource = synthetic
        ? () => new SyntheticLiveSource({ fps, ...(seed !== undefined ? { seed } : {}), ...(cond ? { condition: cond } : {}), ...(cutAfterSec !== undefined ? { cutAfterMs: cutAfterSec * 1000 } : {}) })
        : () => new FfmpegSource({ input: input!, fps, log, ...(str(flags, 'ffmpeg') ? { ffmpeg: str(flags, 'ffmpeg')! } : {}) });
      const uplink = new Uplink({ api, source: ingestSource, log });
      const runner = new CameraRunner({ uplink, makeSource, log });
      log('start', { source: synthetic ? 'synthetic' : redactUrl(input!), ingestSource, fps });
      let stopping = false;
      const onSignal = () => {
        if (stopping) return;
        stopping = true;
        log('stopping');
        void runner.stop();
      };
      process.on('SIGINT', onSignal);
      process.on('SIGTERM', onSignal);
      const end = await runner.run();
      log('end', { end, counters: runner.counters, uplink: uplink.stats });
      if (end === 'revoked') {
        process.stderr.write('Camera was unlinked by the business owner. Pair again with a new code to resume.\n');
        return 3;
      }
      return end === 'fatal' ? 4 : 0;
    }
    case 'replay': {
      const api = new AgentApi(apiUrl(flags), token());
      const minutes = num(flags, 'minutes', 1, 1440);
      if (minutes === undefined) throw new UsageError('--minutes is required');
      const cut = num(flags, 'cut-after', 0, minutes);
      const seed = num(flags, 'seed', 0, 2 ** 31);
      const cond = condition(flags);
      const uplink = new Uplink({ api, source: 'SYNTHETIC', log, settleMs: 0 });
      const s = await replay({ uplink, minutes, log, ...(cut !== undefined ? { cutAfterMinutes: cut } : {}), ...(seed !== undefined ? { seed } : {}), ...(cond ? { condition: cond } : {}) });
      process.stdout.write(JSON.stringify(s) + '\n');
      if (s.end === 'revoked') return 3;
      return s.end === 'done' ? 0 : 4;
    }
    case 'bench': {
      const c = cpus();
      const report = fullBench({
        decode: flags.has('decode'),
        accuracy: flags.has('accuracy'),
        seconds: num(flags, 'seconds', 5, 300) ?? 20,
        cpus: c.length,
        model: c[0]?.model ?? 'unknown',
        ...(str(flags, 'ffmpeg') ? { ffmpeg: str(flags, 'ffmpeg')! } : {}),
      });
      process.stdout.write(JSON.stringify(report, null, 2) + '\n');
      return 0;
    }
    default:
      throw new UsageError(cmd ? `unknown command: ${cmd}` : 'missing command');
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    if (e instanceof UsageError) {
      process.stderr.write(`${e.message}\n\n${USAGE}\n`);
      process.exitCode = 2;
      return;
    }
    log('crash', { message: (e as Error).message });
    process.exitCode = 1;
  },
);
