import type { CameraLine, CameraZone } from '@tasanad/domain';

/** منطقة وخط بالبكسل (من النسب المئوية المحفوظة في إعدادات الكاميرا) */
export interface PixelZone {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface PixelLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function zoneToPixels(z: CameraZone, width: number, height: number): PixelZone {
  return { x0: (z.x / 100) * width, y0: (z.y / 100) * height, x1: ((z.x + z.w) / 100) * width, y1: ((z.y + z.h) / 100) * height };
}

export function lineToPixels(l: CameraLine, width: number, height: number): PixelLine {
  return { x1: (l.x1 / 100) * width, y1: (l.y1 / 100) * height, x2: (l.x2 / 100) * width, y2: (l.y2 / 100) * height };
}

export function inZone(z: PixelZone, x: number, y: number): boolean {
  return x >= z.x0 && x < z.x1 && y >= z.y0 && y < z.y1;
}

/**
 * جهة النقطة من الخط (بإحداثيات الصورة: y للأسفل). موجب = «داخل»: يمين الماشي من النقطة الأولى للثانية.
 */
export function lineSide(l: PixelLine, x: number, y: number): number {
  return (l.x2 - l.x1) * (y - l.y1) - (l.y2 - l.y1) * (x - l.x1);
}

/** هل القطعة من (ax,ay) إلى (bx,by) تقطع الخط ضمن طوله (لا امتداده)؟ */
export function crossesSegment(l: PixelLine, ax: number, ay: number, bx: number, by: number): boolean {
  const s1 = lineSide(l, ax, ay);
  const s2 = lineSide(l, bx, by);
  if ((s1 > 0) === (s2 > 0)) return false;
  // موضع التقاطع على الخط: النقطة الأولى + t × اتجاه الخط، والمطلوب t بين ٠ و١
  const dx = bx - ax;
  const dy = by - ay;
  const ex = l.x2 - l.x1;
  const ey = l.y2 - l.y1;
  const denom = ex * dy - ey * dx;
  if (denom === 0) return false;
  const t = ((ax - l.x1) * dy - (ay - l.y1) * dx) / denom;
  return t >= 0 && t <= 1;
}
