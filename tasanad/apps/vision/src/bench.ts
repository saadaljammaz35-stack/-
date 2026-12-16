import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { benchAnalyzer, evaluate, SCENE_CONDITIONS } from '@tasanad/vision';

/**
 * قياس التكلفة على هذا الجهاز: (١) زمن المعالج للمحلل لكل إطار ١٦٠×٩٠،
 * (٢) اختياري: زمن فك ترميز مقاطع H.264 اختبارية (نمط ffmpeg الملوّن، بدون أشخاص) بدقات وبمعدلات بث كاميرات شائعة،
 * (٣) اختياري: دقة المحلل على المشاهد الاصطناعية. الأرقام تقديرية لهذا الجهاز، والتشغيل التجريبي في محل حقيقي هو الحكم.
 */

export interface DecodeProfile {
  name: string;
  width: number;
  height: number;
  fps: number;
  kbps: number;
}

export const DECODE_PROFILES: DecodeProfile[] = [
  { name: 'sub-360p-5fps', width: 640, height: 360, fps: 5, kbps: 256 },
  { name: 'sub-360p-15fps', width: 640, height: 360, fps: 15, kbps: 512 },
  { name: 'main-720p-15fps', width: 1280, height: 720, fps: 15, kbps: 2048 },
  { name: 'main-1080p-15fps', width: 1920, height: 1080, fps: 15, kbps: 4096 },
];

export interface DecodeResult extends DecodeProfile {
  clipSeconds: number;
  actualKbps: number;
  cpuSecPerVideoSec: number;
  wallSecPerVideoSec: number;
  /** ذاكرة عملية فك الترميز (لكل كاميرا عملية مستقلة) */
  decoderMaxRssMb: number;
}

const DAY = 86_400;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

function ffmpegBench(args: string[], ffmpeg: string): { utime: number; stime: number; rtime: number; maxrssKb: number | null } {
  // سطر -benchmark يُطبع بمستوى info
  const p = spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-nostats', '-loglevel', 'info', '-benchmark', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (p.status !== 0) throw new Error(`ffmpeg failed: ${(p.stderr ?? '').slice(-400)}`);
  const m = /bench:\s+utime=([\d.]+)s\s+stime=([\d.]+)s\s+rtime=([\d.]+)s/.exec(p.stderr ?? '');
  if (!m) throw new Error('ffmpeg -benchmark output not found');
  const rss = /bench:\s+maxrss=(\d+)kB/.exec(p.stderr ?? '');
  return { utime: Number(m[1]), stime: Number(m[2]), rtime: Number(m[3]), maxrssKb: rss ? Number(rss[1]) : null };
}

export function decodeBench(o: { seconds?: number; ffmpeg?: string; profiles?: DecodeProfile[] } = {}): DecodeResult[] {
  const ffmpeg = o.ffmpeg ?? 'ffmpeg';
  const seconds = o.seconds ?? 20;
  const dir = mkdtempSync(join(tmpdir(), 'tasanad-vision-bench-'));
  try {
    return (o.profiles ?? DECODE_PROFILES).map((p) => {
      const clip = join(dir, `${p.name}.mp4`);
      // مقطع اختباري: نمط ffmpeg المتحرك (لا أشخاص ولا صور حقيقية)، بترميز يشبه الكاميرات (GOP ثانيتين)
      ffmpegBench(
        [
          '-f', 'lavfi',
          '-i', `testsrc2=size=${p.width}x${p.height}:rate=${p.fps}`,
          '-t', String(seconds),
          '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency',
          '-g', String(p.fps * 2), '-b:v', `${p.kbps}k`, '-maxrate', `${p.kbps}k`, '-bufsize', `${p.kbps * 2}k`,
          '-pix_fmt', 'yuv420p', '-y', clip,
        ],
        ffmpeg,
      );
      const bytes = statSync(clip).size;
      // فك الترميز + التصغير لـ ١٦٠×٩٠ رمادي بخمسة إطارات في الثانية (نفس ما تفعله خدمة التحليل)
      const b = ffmpegBench(
        ['-i', clip, '-an', '-vf', 'fps=5,scale=160:90:flags=area,format=gray', '-f', 'rawvideo', '-pix_fmt', 'gray', '-y', '/dev/null'],
        ffmpeg,
      );
      return {
        ...p,
        clipSeconds: seconds,
        actualKbps: Math.round((bytes * 8) / seconds / 1000),
        cpuSecPerVideoSec: r4((b.utime + b.stime) / seconds),
        wallSecPerVideoSec: r4(b.rtime / seconds),
        decoderMaxRssMb: b.maxrssKb === null ? -1 : Math.round(b.maxrssKb / 1024),
      };
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface BenchReport {
  host: { cpus: number; model: string; node: string };
  analyzer: { msPerFrame: number; p95MsPerFrame: number; cpuSecPerCameraDay: number };
  decode: (DecodeResult & { cpuSecPerCameraDay: number; totalCpuSecPerCameraDay: number; camerasPerVcpuAt60: number; gbPerMonth: number; maxVcpuMonthSarFor5970: number })[] | null;
  ingest: { requestsPerDay: number; bytesPerRequestApprox: number; mbPerMonthApprox: number };
  accuracy: ReturnType<typeof evaluate>[] | null;
}

/**
 * التقرير الكامل. maxVcpuMonthSarFor5970 = أعلى سعر شهري لنواة معالج (vCPU) يبقي تكلفة المعالجة وحدها
 * تحت ٥٩٫٧٠ ريال للكاميرا بالسنة عند تشغيل الأنوية بنسبة ٦٠٪ — بدون نقل البيانات والتخزين والتشغيل.
 */
export function fullBench(o: { decode: boolean; accuracy: boolean; seconds?: number; ffmpeg?: string; cpus: number; model: string }): BenchReport {
  const a = benchAnalyzer({ frames: 3000, passes: 3 });
  const analyzerDay = (a.msPerFrame / 1000) * 5 * DAY;
  const decode = o.decode
    ? decodeBench({ seconds: o.seconds ?? 20, ...(o.ffmpeg ? { ffmpeg: o.ffmpeg } : {}) }).map((d) => {
        const decodeDay = d.cpuSecPerVideoSec * DAY;
        const total = decodeDay + analyzerDay;
        const perVcpu = (DAY * 0.6) / total;
        return {
          ...d,
          cpuSecPerCameraDay: Math.round(decodeDay),
          totalCpuSecPerCameraDay: Math.round(total),
          camerasPerVcpuAt60: Math.round(perVcpu * 10) / 10,
          gbPerMonth: Math.round(((d.actualKbps * 1000) / 8) * DAY * 30 / 1e9 * 10) / 10,
          maxVcpuMonthSarFor5970: Math.round((59.7 / 12) * perVcpu * 100) / 100,
        };
      })
    : null;
  // نبضة كل ١٥ ثانية (دقيقة أرقام مع كل رابعة تقريبًا): ~٤٥٠ بايت جسم + ~٨٠٠ ترويسات و TLS تقريبًا
  const requestsPerDay = DAY / 15;
  const bytesPerRequest = 1250;
  return {
    host: { cpus: o.cpus, model: o.model, node: process.version },
    analyzer: { msPerFrame: a.msPerFrame, p95MsPerFrame: a.p95MsPerFrame, cpuSecPerCameraDay: Math.round(analyzerDay) },
    decode,
    ingest: { requestsPerDay, bytesPerRequestApprox: bytesPerRequest, mbPerMonthApprox: Math.round((requestsPerDay * bytesPerRequest * 30) / 1e6) },
    accuracy: o.accuracy ? SCENE_CONDITIONS.map((condition) => evaluate({ condition, minutes: 30 })) : null,
  };
}
