/** مولد أرقام شبه عشوائية ثابت البذرة (mulberry32): نفس البذرة = نفس المشهد بالضبط في كل تشغيل. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** جدول قيم طبيعية معيارية (متوسط ٠ وانحراف ١) لتوليد ضوضاء الكاميرا بسرعة. */
export function gaussianTable(rand: () => number, size = 1 << 16): Float32Array {
  const t = new Float32Array(size);
  for (let i = 0; i < size; i += 2) {
    const u = Math.max(rand(), 1e-12);
    const v = rand();
    const r = Math.sqrt(-2 * Math.log(u));
    t[i] = r * Math.cos(2 * Math.PI * v);
    if (i + 1 < size) t[i + 1] = r * Math.sin(2 * Math.PI * v);
  }
  return t;
}

/** عينة من توزيع أسي بمتوسط `mean` */
export function exponential(rand: () => number, mean: number): number {
  return -Math.log(1 - rand()) * mean;
}
