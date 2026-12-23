/** أدوات صغيرة لتأليف رسوم SVG من الشيفرة. كل رسم في التطبيق له مصدر هنا، ولا توجد صورة منسوخة من مرجع. */
export type Point = readonly [number, number];
export type Attributes = Readonly<Record<string, string | number | undefined>>;

const round = (value: number) => Number(value.toFixed(2)).toString();

export const polyline = (points: readonly Point[]) =>
  `M${points.map(([x, y]) => `${round(x)} ${round(y)}`).join('L')}`;
export const polygon = (points: readonly Point[]) => `${polyline(points)}Z`;

export function attributes(values: Attributes): string {
  return Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => ` ${key}="${typeof value === 'number' ? round(value) : value}"`)
    .join('');
}

/** منحنى ناعم يمر بالنقاط (Catmull-Rom) بأخذ عينات، ليسهل اشتقاق خطوط موازية منه. */
export function spline(points: readonly Point[], step = 8): (x: number) => number {
  const last = points.length - 1;
  const at = (index: number) => points[Math.min(last, Math.max(0, index))]!;
  const samples: Point[] = [];
  for (let i = 0; i < last; i += 1) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const count = Math.max(4, Math.ceil((p2[0] - p1[0]) / step));
    for (let j = 0; j < count; j += 1) {
      const t = j / count;
      const blend = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3);
      samples.push([blend(p0[0], p1[0], p2[0], p3[0]), blend(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  samples.push(at(last));
  return (x) => {
    let index = samples.findIndex((sample) => sample[0] >= x);
    if (index === -1) index = samples.length - 1;
    if (index === 0) return samples[0]![1];
    const [x0, y0] = samples[index - 1]!;
    const [x1, y1] = samples[index]!;
    return x1 === x0 ? y1 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  };
}

export function cubic(p0: Point, p1: Point, p2: Point, p3: Point, count = 24): Point[] {
  return Array.from({ length: count + 1 }, (_value, index) => {
    const t = index / count;
    const mix = (axis: 0 | 1) =>
      (1 - t) ** 3 * p0[axis] + 3 * t * (1 - t) ** 2 * p1[axis] + 3 * t ** 2 * (1 - t) * p2[axis] + t ** 3 * p3[axis];
    return [mix(0), mix(1)] as const;
  });
}

/** عشوائية ثابتة: الرسم نفسه في كل بناء. */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export class Drawing {
  readonly #defs: string[] = [];
  readonly #body: string[] = [];
  #ids = 0;

  #id(prefix: string) {
    this.#ids += 1;
    return `${prefix}${this.#ids}`;
  }

  path(d: string, values: Attributes = {}) {
    this.#body.push(`<path d="${d}"${attributes({ fill: 'none', ...values })}/>`);
  }
  line(from: Point, to: Point, values: Attributes = {}) {
    this.path(polyline([from, to]), values);
  }
  circle(cx: number, cy: number, r: number, values: Attributes = {}) {
    this.#body.push(`<circle${attributes({ cx, cy, r, ...values })}/>`);
  }
  rect(x: number, y: number, width: number, height: number, values: Attributes = {}) {
    this.#body.push(`<rect${attributes({ x, y, width, height, ...values })}/>`);
  }
  group(values: Attributes, draw: () => void) {
    this.#body.push(`<g${attributes(values)}>`);
    draw();
    this.#body.push('</g>');
  }
  clip(d: string, rule: 'nonzero' | 'evenodd' = 'nonzero'): string {
    const id = this.#id('c');
    this.#defs.push(`<clipPath id="${id}"><path d="${d}" clip-rule="${rule}"/></clipPath>`);
    return `url(#${id})`;
  }
  gradient(from: Point, to: Point, stops: readonly (readonly [number, string, number?])[]): string {
    const id = this.#id('g');
    const parts = stops.map(([offset, color, opacity]) =>
      `<stop${attributes({ offset, 'stop-color': color, 'stop-opacity': opacity })}/>`);
    this.#defs.push(
      `<linearGradient id="${id}" gradientUnits="userSpaceOnUse"${attributes({ x1: from[0], y1: from[1], x2: to[0], y2: to[1] })}>${parts.join('')}</linearGradient>`,
    );
    return `url(#${id})`;
  }
  toString(width: number, height: number, viewBox = `0 0 ${width} ${height}`) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${round(width)}" height="${round(height)}" viewBox="${viewBox}"><defs>${this.#defs.join('')}</defs>${this.#body.join('')}</svg>`;
  }
}
