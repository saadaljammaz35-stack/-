// يحاكي ترتيب واجهات Roblox (UDim2، القوائم، الشبكات، الحشو، الحجم التلقائي) ويرسمها كعناصر HTML للمعاينة.
const mod = (n, c) => n.children.find(x => x.class === c);
const kids = n => n.children.filter(x => x.size);
const css = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const ruler = document.createElement('div');
const WEIGHT = { Heavy: 800, Bold: 700, Medium: 500, Regular: 400 };
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const html = n => n.rich ? n.text.replace(/<font color="([^"]+)">/g, '<span style="color:$1">').replace(/<\/font>/g, '</span>') : esc(n.text);
const textStyle = (n, s) => `font-size:${n.textSize * s * 0.86}px;line-height:${n.textSize * s * 1.12}px;font-weight:${WEIGHT[n.weight] || 500};white-space:${n.wrap ? 'pre-wrap' : 'pre'};direction:rtl`;
function textSize(n, s, w) {
  ruler.style.cssText = `position:absolute;visibility:hidden;left:0;top:0;${textStyle(n, s)};${n.wrap && w ? `width:${w}px` : ''}`;
  ruler.innerHTML = html(n) || ' ';
  const r = ruler.getBoundingClientRect();
  return [n.wrap && w ? Math.min(w, r.width) : r.width, r.height];
}
function padding(n, s, w, h) {
  const p = mod(n, 'UIPadding');
  return p ? p.pad.map((v, i) => v * s + p.padScale[i] * (i % 2 ? h : w)) : [0, 0, 0, 0];
}
// يعيد [عرض، ارتفاع، مقياس الأبناء]
function sizeOf(n, pw, ph, s) {
  const own = s * (mod(n, 'UIScale')?.scale ?? 1);
  let w = (n.size[0] * pw + n.size[1] * s) * (own / s), h = (n.size[2] * ph + n.size[3] * s) * (own / s);
  const c = mod(n, 'UISizeConstraint');
  const clamp = () => { if (c) { w = Math.max(c.min[0] * own, Math.min(w, c.max[0] * own)); h = Math.max(c.min[1] * own, Math.min(h, c.max[1] * own)); } };
  clamp();
  const ax = n.auto === 'X' || n.auto === 'XY', ay = n.auto === 'Y' || n.auto === 'XY';
  if (ax || ay) {
    const p = padding(n, own, w, h);
    let cw = 0, ch = 0;
    if (n.text) { const t = textSize(n, own, ax ? 0 : w - p[0] - p[2]); cw = t[0]; ch = t[1]; }
    if (kids(n).length) { const m = arrange(n, w - p[0] - p[2], h - p[1] - p[3], own); cw = Math.max(cw, m.w); ch = Math.max(ch, m.h); }
    if (ax) w = Math.max(w, cw + p[0] + p[2]);
    if (ay) h = Math.max(h, ch + p[1] + p[3]);
    clamp();
  }
  return [w, h, own];
}
// أماكن الأبناء داخل مساحة المحتوى
function arrange(n, w, h, s) {
  const list = mod(n, 'UIListLayout'), grid = mod(n, 'UIGridLayout');
  const items = kids(n).map((k, i) => ({ k, i }));
  const out = [];
  if (list || grid) items.sort((a, b) => a.k.order - b.k.order || a.i - b.i);
  const ALIGN = { Left: 0, Top: 0, Center: 0.5, Right: 1, Bottom: 1 };
  if (grid) {
    const cw = grid.cell[0] * w + grid.cell[1] * s, ch = grid.cell[2] * h + grid.cell[3] * s;
    const gx = grid.cellGap[0] * w + grid.cellGap[1] * s, gy = grid.cellGap[2] * h + grid.cellGap[3] * s;
    let per = Math.max(1, Math.floor((w + gx + 0.01) / (cw + gx)));
    if (grid.max) per = Math.min(per, grid.max);
    const rows = Math.ceil(items.length / per), tw = Math.min(per, items.length) * (cw + gx) - gx, th = rows * (ch + gy) - gy;
    const x0 = (w - tw) * ALIGN[grid.ha], y0 = Math.max(0, (h - th) * ALIGN[grid.va]);
    items.forEach(({ k }, i) => {
      let c = i % per; if (grid.corner === 'TopRight' || grid.corner === 'BottomRight') c = Math.min(per, items.length) - 1 - c;
      out.push({ k, x: x0 + c * (cw + gx), y: y0 + Math.floor(i / per) * (ch + gy), w: cw, h: ch, s });
    });
    return { out, w: tw, h: th };
  }
  if (list) {
    const gap = list.gap * s + list.gapScale * (list.horizontal ? w : h);
    const sized = items.map(({ k }) => { const [a, b, c] = sizeOf(k, w, h, s); return { k, w: a, h: b, s: c }; });
    const along = list.horizontal ? 'w' : 'h';
    const total = sized.reduce((a, b) => a + b[along], 0) + gap * Math.max(0, sized.length - 1);
    let at = ((list.horizontal ? w : h) - total) * ALIGN[list.horizontal ? list.ha : list.va];
    let cross = 0;
    for (const i of sized) {
      if (list.horizontal) { i.x = at; i.y = (h - i.h) * ALIGN[list.va]; cross = Math.max(cross, i.h); } else { i.y = at; i.x = (w - i.w) * ALIGN[list.ha]; cross = Math.max(cross, i.w); }
      at += i[along] + gap; out.push(i);
    }
    return { out, w: list.horizontal ? total : cross, h: list.horizontal ? cross : total };
  }
  let mw = 0, mh = 0;
  for (const { k } of items) {
    const [a, b, c] = sizeOf(k, w, h, s);
    const x = k.pos[0] * w + k.pos[1] * s - k.anchor[0] * a, y = k.pos[2] * h + k.pos[3] * s - k.anchor[1] * b;
    out.push({ k, x, y, w: a, h: b, s: c }); mw = Math.max(mw, x + a); mh = Math.max(mh, y + b);
  }
  return { out, w: mw, h: mh };
}
const report = [];
function draw(host, item, path, clipRect, ox, oy, seen = [-1e9, -1e9, 1e9, 1e9]) {
  const { k: n, x, y, w, h, s } = item, d = document.createElement('div');
  const here = `${path}/${n.name}`;
  const corner = mod(n, 'UICorner'), g = mod(n, 'UIGradient');
  const strokes = n.children.filter(c => c.class === 'UIStroke');
  let style = `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;z-index:${n.z};box-sizing:border-box;`;
  if (n.bgt < 1) {
    if (g) {
      const at = (keys, t) => { let a = keys[0]; for (const q of keys) if (q[0] <= t) a = q; const b = keys.find(q => q[0] > t) || a; const f = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]); return [a, b, f]; };
      const times = [...new Set([...g.stops, ...g.fades].map(q => q[0]))].sort((a, b) => a - b);
      const stops = times.map(t => { const [a, b, f] = at(g.stops, t), [p, q, e] = at(g.fades, t); const c = a[1].map((v, i) => Math.round((v + (b[1][i] - v) * f) * n.bg[i] / 255)); return `${css(c, (1 - n.bgt) * (1 - (p[1] + (q[1] - p[1]) * e)))} ${t * 100}%`; });
      style += `background:linear-gradient(${g.rotation + 90}deg,${stops.join(',')});`;
    } else style += `background:${css(n.bg, 1 - n.bgt)};`;
  }
  if (corner) style += `border-radius:${Math.min(corner.radius * s + corner.radiusScale * Math.min(w, h), Math.min(w, h) / 2)}px;`;
  for (const k of strokes) if (k.border || !n.text) style += `box-shadow:0 0 0 ${k.thickness}px ${css(k.color, 1 - k.transparency)};`;
  if (n.rotation) style += `transform:rotate(${n.rotation}deg);`;
  if (n.clip || n.canvas) style += 'overflow:hidden;';
  d.style.cssText = style; host.appendChild(d);
  const p = padding(n, s, w, h);
  if (n.text) {
    const box = document.createElement('div');
    const just = { Left: 'flex-start', Center: 'center', Right: 'flex-end' }[n.xa], al = { Top: 'flex-start', Center: 'center', Bottom: 'flex-end' }[n.ya];
    const stroke = strokes.find(q => !q.border);
    box.style.cssText = `position:absolute;left:${p[0]}px;top:${p[1]}px;width:${w - p[0] - p[2]}px;height:${h - p[1] - p[3]}px;display:flex;justify-content:${just};align-items:${al};color:${css(n.color, 1 - n.textt)};${stroke ? `text-shadow:0 0 ${stroke.thickness * 2}px ${css(stroke.color, 1 - stroke.transparency)};` : ''}`;
    let scaled = n;
    if (n.scaled) { let q = 100; const fits = () => { const m = textSize({ ...n, textSize: q }, 1, w); return m[0] <= w && m[1] <= h; }; while (q > 6 && !fits()) q -= 2; scaled = { ...n, textSize: q / s }; }
    const inner = document.createElement('div');
    inner.style.cssText = `${textStyle(scaled, s)};text-align:${{ Left: 'left', Center: 'center', Right: 'right' }[n.xa]};${n.wrap ? 'max-width:100%' : ''}`;
    inner.innerHTML = html(n); box.appendChild(inner); d.appendChild(box);
    const m = textSize(scaled, s, n.wrap ? w - p[0] - p[2] : 0);
    if (n.textt < 0.9 && (m[1] > h - p[1] - p[3] + 5 || m[0] > w - p[0] - p[2] + 3)) report.push(`TEXT OVERFLOW ${here} "${n.text.slice(0, 40)}" needs ${m.map(Math.round)} has ${Math.round(w - p[0] - p[2])},${Math.round(h - p[1] - p[3])}`);
  }
  const ax = ox + x, ay = oy + y;
  let next = clipRect;
  if (n.clip || n.canvas) next = [Math.max(clipRect[0], ax), n.canvas ? -1e9 : Math.max(clipRect[1], ay), Math.min(clipRect[2], ax + w), n.canvas ? 1e9 : Math.min(clipRect[3], ay + h)];
  if ((n.text && n.textt < 0.9 || n.class === 'TextButton') && (ax < clipRect[0] - 2 || ay < clipRect[1] - 2 || ax + w > clipRect[2] + 2 || ay + h > clipRect[3] + 2)) report.push(`OFF SCREEN ${here} "${(n.text || '').slice(0, 30)}" at ${[ax, ay, w, h].map(Math.round)}`);
  if (n.clip || n.canvas) seen = [Math.max(seen[0], ax), Math.max(seen[1], ay), Math.min(seen[2], ax + w), Math.min(seen[3], ay + h)];
  let target = d;
  if (n.canvas) { target = document.createElement('div'); target.style.cssText = `position:absolute;left:0;top:${-n.scroll[1]}px;width:100%;height:100%`; d.appendChild(target); }
  const a = arrange(n, w - p[0] - p[2], h - p[1] - p[3], s);
  for (const c of a.out) { c.x += p[0]; c.y += p[1]; draw(target, c, here, next, ax, ay, seen); }
  if (n.class === 'TextButton') buttons.push({ here, r: [Math.max(ax, seen[0]), Math.max(ay, seen[1]), Math.min(ax + w, seen[2]), Math.min(ay + h, seen[3])], small: Math.min(w, h) });
}
let buttons = [];
const fix = n => { if (!Array.isArray(n.children)) n.children = []; n.children.forEach(fix); };
window.render = data => {
  if (!Array.isArray(data.screens)) data.screens = [];
  data.screens.forEach(fix);
  document.body.appendChild(ruler);
  for (const g of data.screens.sort((a, b) => a.order - b.order)) {
    const top = g.inset ? 0 : 58, host = document.createElement('div');
    host.style.cssText = `position:absolute;left:0;top:${top}px;width:${data.width}px;height:${data.height - top}px;z-index:${g.order + 10};isolation:isolate`;
    document.body.appendChild(host); buttons = [];
    for (const c of arrange(g, data.width, data.height - top, 1).out) draw(host, c, g.name, [0, -top, data.width, data.height - top], 0, 0);
    for (let i = 0; i < buttons.length; i++) for (let j = i + 1; j < buttons.length; j++) {
      const a = buttons[i], b = buttons[j]; if (b.here.startsWith(a.here + '/') || a.here.startsWith(b.here + '/')) continue;
      const ox = Math.min(a.r[2], b.r[2]) - Math.max(a.r[0], b.r[0]), oy = Math.min(a.r[3], b.r[3]) - Math.max(a.r[1], b.r[1]);
      if (ox > 3 && oy > 3) report.push(`BUTTONS OVERLAP ${a.here} & ${b.here}`);
    }
  }
  return report;
};
