import { CONFIG } from './config.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const nf = new Intl.NumberFormat('ar-SA');
const mf = new Intl.NumberFormat('ar-SA', { maximumFractionDigits: 2 });
export const num = (n) => nf.format(n);
export const money = (n) => `${mf.format(n)} ${CONFIG.currency}`;
export const moneyHTML = (n) => `${mf.format(n)} <small>${CONFIG.currency}</small>`;
export const people = (n) => (n === 1 ? 'شخص واحد' : n === 2 ? 'شخصين' : n <= 10 ? `${nf.format(n)} أشخاص` : `${nf.format(n)} شخص`);

const tf = new Intl.DateTimeFormat('ar-SA-u-ca-gregory', { timeZone: CONFIG.timezone, hour: 'numeric', minute: '2-digit' });
export const clock = (isoStr) => tf.format(new Date(isoStr));
export const hm12 = (hm) => tf.format(new Date(`2026-01-01T${hm}:00${CONFIG.utcOffset}`));

const L = 'ar-SA-u-ca-gregory';
const at = (day) => new Date(day + 'T12:00:00Z');
const df = new Intl.DateTimeFormat(L, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const wf = new Intl.DateTimeFormat(L, { timeZone: 'UTC', weekday: 'long' });
const dmf = new Intl.DateTimeFormat(L, { timeZone: 'UTC', day: 'numeric', month: 'short' });
export const dayName = (day) => df.format(at(day));
export const weekday = (day) => wf.format(at(day));
export const dayMonth = (day) => dmf.format(at(day));

export function ago(isoStr) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(isoStr)) / 60000));
  if (m < 1) return 'الآن';
  if (m < 60) return `منذ ${num(m)} د`;
  const h = Math.floor(m / 60);
  return `منذ ${num(h)} س${m % 60 ? ` و${num(m % 60)} د` : ''}`;
}

export const mmss = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${num(Math.floor(s / 60))}:${String(s % 60).padStart(2, '0').replace(/\d/g, (d) => num(+d))}`;
};

export const maskPhone = (p) => (p ? `${p.slice(0, 3)}••••${p.slice(-3)}` : '');
export const telLink = (p) => `tel:${p}`;
export const waLink = (p, text = '') => `https://wa.me/966${String(p).replace(/^0/, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`;

export function toast(msg, type = 'ok') {
  let box = $('#toasts');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toasts';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    document.body.append(box);
  }
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  box.append(t);
  setTimeout(() => t.remove(), 4200);
}

// يعبّي كل عنصر فيه data-cfg باسم الحقل من الإعدادات
export function applyBrand(root = document) {
  for (const el of $$('[data-cfg]', root)) el.textContent = CONFIG[el.dataset.cfg] ?? '';
  for (const el of $$('[data-cfg-href]', root)) el.href = CONFIG[el.dataset.cfgHref] ?? '#';
}

// حالة الدوام الآن بتوقيت الكوفي
export function openState(d = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: CONFIG.timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((p) => [p.type, p.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  const mins = (+parts.hour % 24) * 60 + +parts.minute;
  const toMin = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
  const span = (day) => {
    const h = CONFIG.hours.find((x) => x.day === day);
    if (!h) return null;
    let a = toMin(h.open), b = toMin(h.close);
    if (b <= a) b += 1440;
    return { a, b, h };
  };
  const t = span(wd), y = span((wd + 6) % 7);
  if (y && mins + 1440 < y.b) return { open: true, closes: y.h.close };
  if (t && mins >= t.a && mins < t.b) return { open: true, closes: t.h.close };
  if (t && mins < t.a) return { open: false, opens: t.h.open };
  const n = span((wd + 1) % 7);
  return { open: false, opens: n?.h.open };
}

let audioCtx;
export function beep(times = 2) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    for (let i = 0; i < times; i++) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      const t = audioCtx.currentTime + i * 0.28;
      o.frequency.value = i % 2 ? 660 : 880;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.connect(g).connect(audioCtx.destination);
      o.start(t); o.stop(t + 0.25);
    }
  } catch { /* بدون صوت */ }
}
export const unlockAudio = () => { try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch { /* لا شيء */ } };

export function modeBadge(store) {
  if (store.mode !== 'local') return '';
  return '<span class="badge warn" title="البيانات محفوظة في هذا المتصفح فقط">وضع تجريبي</span>';
}

export function busy(btn, on) {
  if (!btn) return;
  btn.disabled = on;
  btn.classList.toggle('loading', on);
}
