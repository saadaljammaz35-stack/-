/**
 * يولّد أصوات التطبيق من الصفر: `pnpm sounds`. نغمات وترية قصيرة مؤلفة هنا، بلا أي ملف خارجي.
 * الراتب ثلاث نغمات صاعدة، والصفقة نغمتان. القسم 36: اختياري وقصير وما يتكرر مع كل ضغطة.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const RATE = 22_050;
interface Pluck {
  /** ثانية البداية. */
  readonly at: number;
  readonly hz: number;
  readonly volume: number;
}

function render(plucks: readonly Pluck[], seconds: number): Float64Array {
  const out = new Float64Array(Math.round(seconds * RATE));
  for (const { at, hz, volume } of plucks) {
    const from = Math.round(at * RATE);
    for (let i = from; i < out.length; i += 1) {
      const time = (i - from) / RATE;
      const attack = Math.min(1, time / 0.006);
      // كل توافقية تخفت أسرع من اللي تحتها، مثل الوتر الحقيقي.
      const tone = [1, 0.42, 0.2, 0.08].reduce(
        (sum, share, index) =>
          sum +
          share *
            Math.exp(-time * (5.2 + index * 4.4)) *
            Math.sin(2 * Math.PI * hz * (index + 1) * time),
        0,
      );
      out[i]! += tone * attack * volume;
    }
  }
  // آخر 40 مللي ثانية تنزل للصفر حتى ما يطلع طقّة.
  const tail = Math.round(0.04 * RATE);
  for (let i = 0; i < tail; i += 1) out[out.length - 1 - i]! *= i / tail;
  return out;
}

function wav(samples: Float64Array): Buffer {
  const peak = samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
  const gain = 0.55 / peak;
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((value, index) =>
    data.writeInt16LE(Math.round(value * gain * 32_767), index * 2),
  );
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

const out = join(import.meta.dirname, '../../apps/mobile/assets/sounds');
await mkdir(out, { recursive: true });
await writeFile(
  join(out, 'salary.wav'),
  wav(
    render(
      [
        { at: 0, hz: 392, volume: 0.8 },
        { at: 0.13, hz: 523.25, volume: 0.9 },
        { at: 0.26, hz: 783.99, volume: 1 },
      ],
      1,
    ),
  ),
);
await writeFile(
  join(out, 'deal.wav'),
  wav(
    render(
      [
        { at: 0, hz: 523.25, volume: 0.9 },
        { at: 0.09, hz: 659.25, volume: 1 },
      ],
      0.55,
    ),
  ),
);
console.log('الأصوات جاهزة في apps/mobile/assets/sounds');
