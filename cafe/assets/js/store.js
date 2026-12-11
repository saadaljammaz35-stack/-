// طبقة البيانات: نفس الواجهة تعمل بوضعين
//  • تجريبي: البيانات محفوظة في متصفح هذا الجهاز (localStorage)
//  • حقيقي: Supabase — عند تعبئة url و anonKey في config.js
import { CONFIG } from './config.js';

const TZ = CONFIG.timezone;
const AR = '٠١٢٣٤٥٦٧٨٩', FA = '۰۱۲۳۴۵۶۷۸۹';

export const normPhone = (v) => {
  let s = String(v ?? '')
    .replace(/[٠-٩]/g, (d) => AR.indexOf(d))
    .replace(/[۰-۹]/g, (d) => FA.indexOf(d))
    .replace(/\D/g, '');
  if (s.startsWith('00966')) s = s.slice(5);
  else if (s.startsWith('966')) s = s.slice(3);
  if (s.length === 9 && s[0] === '5') s = '0' + s;
  return s;
};
export const isPhone = (p) => /^05\d{8}$/.test(p);

export const today = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
export const nowHM = (d = new Date()) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
export const addDays = (day, n) => {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const dayStart = (day) => new Date(`${day}T00:00:00${CONFIG.utcOffset}`).toISOString();

const toMin = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const toHM = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function bookingSlots() {
  const { from, to, stepMinutes } = CONFIG.booking;
  let a = toMin(from), b = toMin(to);
  if (b <= a) b += 1440;
  const out = [];
  for (let m = a; m <= b; m += stepMinutes) out.push(toHM(m));
  return out;
}

const check = (cond, msg) => { if (!cond) throw new Error(msg); };
const clean = (s, max) => String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const round2 = (n) => Math.round(n * 100) / 100;
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const uid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  }));

const MSG = {
  name: 'اكتب اسمك (حرفين على الأقل)',
  phone: 'رقم الجوال غير صحيح، اكتبه بهذا الشكل 05XXXXXXXX',
};

// ─────────────────────────── الوضع التجريبي ───────────────────────────
function localStore() {
  const K = `cafe:${CONFIG.storageKey}:`;
  const mem = {};
  const listeners = new Set();
  const emit = (t) => listeners.forEach((f) => { try { f(t); } catch (e) { console.error(e); } });

  const read = (t, def) => {
    if (!(t in mem)) {
      let v = null;
      try { v = JSON.parse(localStorage.getItem(K + t)); } catch { /* غير متاح */ }
      mem[t] = v ?? (typeof def === 'function' ? def() : structuredClone(def));
    }
    return mem[t];
  };
  const write = (t, v) => {
    mem[t] = v;
    try { localStorage.setItem(K + t, JSON.stringify(v)); } catch { /* الذاكرة فقط */ }
    emit(t);
  };
  try {
    addEventListener('storage', (e) => {
      if (e.key && e.key.startsWith(K)) { delete mem[e.key.slice(K.length)]; emit(e.key.slice(K.length)); }
    });
  } catch { /* لا شيء */ }

  const defMenu = () => CONFIG.menu.map((m, i) => ({ ...m, available: true, sort: i }));
  const settings = () => ({ ...CONFIG.defaults, ...read('settings', {}) });
  const menu = () => read('menu', defMenu);
  const counters = () => read('counters', { order: 1000, booking: 100 });

  const touch = (phone, name) => {
    const cs = read('customers', {});
    const c = cs[phone];
    cs[phone] = { phone, name: name || c?.name || '', stamps: c?.stamps ?? 0, rewards: c?.rewards ?? 0,
      visits: c?.visits ?? 0, first_seen: c?.first_seen ?? iso(), last_seen: iso() };
    write('customers', cs);
  };
  const stamp = (phone, n = 1, visit = false) => {
    const cs = read('customers', {});
    const c = cs[phone] ?? { phone, name: '', stamps: 0, rewards: 0, visits: 0, first_seen: iso() };
    c.stamps += n;
    while (c.stamps >= CONFIG.loyaltyGoal) { c.stamps -= CONFIG.loyaltyGoal; c.rewards += 1; }
    if (visit) c.visits += 1;
    c.last_seen = iso();
    cs[phone] = c;
    write('customers', cs);
  };
  const visit = (phone) => {
    const cs = read('customers', {});
    if (cs[phone]) { cs[phone].visits += 1; cs[phone].last_seen = iso(); write('customers', cs); }
  };

  const expire = () => {
    const g = settings().grace_minutes * 60000;
    const q = read('queue', []);
    let changed = false;
    for (const t of q) {
      if (t.status === 'called' && Date.now() - Date.parse(t.called_at) > g) {
        t.status = 'expired';
        t.closed_at = iso(Date.parse(t.called_at) + g);
        changed = true;
      }
    }
    if (changed) write('queue', q);
    return q;
  };

  const sessKey = K + 'role';

  return {
    mode: 'local',
    onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },

    async getSettings() { return settings(); },
    async saveSettings(patch) { write('settings', { ...settings(), ...patch }); },

    async getMenu() { return [...menu()].sort((a, b) => a.sort - b.sort); },
    async saveMenuItem(item) {
      check(/^[a-z0-9-]{1,40}$/.test(item.id), 'معرّف الصنف غير صالح');
      check(clean(item.name, 60).length > 0, 'اكتب اسم الصنف');
      check(Number(item.price) >= 0, 'السعر غير صحيح');
      const m = menu();
      const i = m.findIndex((x) => x.id === item.id);
      const row = { ...(m[i] ?? { sort: m.length, art: 'hot', color: '#c9a27e', featured: false, available: true }), ...item, price: round2(+item.price) };
      if (i >= 0) m[i] = row; else m.push(row);
      write('menu', m);
    },
    async deleteMenuItem(id) { write('menu', menu().filter((x) => x.id !== id)); },

    async placeOrder({ name, phone, items, pickup, note }) {
      check(settings().ordering_open, 'الطلب المسبق متوقف مؤقتًا، تقدر تطلب من الكاشير');
      name = clean(name, 40); phone = normPhone(phone); pickup = pickup || 'asap';
      check(name.length >= 2, MSG.name);
      check(isPhone(phone), MSG.phone);
      check(/^(asap|[0-2]\d:[0-5]\d)$/.test(pickup), 'وقت الاستلام غير صحيح');
      check(Array.isArray(items) && items.length > 0 && items.length <= 30, 'السلة فاضية');
      const lines = items.map(({ id, qty }) => {
        const m = menu().find((x) => x.id === id);
        check(m && m.available !== false, 'أحد الأصناف غير متوفر حاليًا، حدّث السلة');
        qty = Math.floor(qty);
        check(qty >= 1 && qty <= 20, 'الكمية غير صحيحة');
        return { id, name: m.name, price: +m.price, qty };
      });
      const c = counters(); c.order += 1; write('counters', c);
      const o = { id: uid(), code: '#' + c.order, name, phone, items: lines,
        total: round2(lines.reduce((s, l) => s + l.price * l.qty, 0)), pickup, note: clean(note, 200),
        status: 'new', created_at: iso(), updated_at: iso() };
      write('orders', [...read('orders', []), o]);
      touch(phone, name);
      return { id: o.id, code: o.code };
    },
    async getOrder(id) { return read('orders', []).find((o) => o.id === id) ?? null; },
    async listOrders({ from, to } = {}) {
      return read('orders', []).filter((o) => (!from || o.created_at >= from) && (!to || o.created_at < to))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    async setOrderStatus(id, status) {
      check(['new', 'preparing', 'ready', 'done', 'cancelled'].includes(status), 'حالة غير معروفة');
      const os = read('orders', []);
      const o = os.find((x) => x.id === id);
      if (!o) return;
      const was = o.status;
      o.status = status; o.updated_at = iso();
      write('orders', os);
      if (status === 'done' && was !== 'done') stamp(o.phone, 1, true);
    },

    async slotAvailability(day) {
      const out = {};
      for (const b of read('bookings', [])) {
        if (b.day === day && ['confirmed', 'seated'].includes(b.status)) out[b.time] = (out[b.time] ?? 0) + 1;
      }
      return out;
    },
    async createBooking({ name, phone, day, time, party, area, note }) {
      const s = settings();
      check(s.booking_open, 'الحجز متوقف مؤقتًا');
      name = clean(name, 40); phone = normPhone(phone); party = Math.floor(party);
      check(name.length >= 2, MSG.name);
      check(isPhone(phone), MSG.phone);
      check(/^\d{4}-\d{2}-\d{2}$/.test(day) && day >= today() && day <= addDays(today(), CONFIG.booking.daysAhead), 'اختر يوم الحجز');
      check(bookingSlots().includes(time), 'اختر وقت الحجز');
      check(day > today() || time > nowHM(), 'هذا الوقت فات، اختر وقت لاحق');
      check(party >= 1 && party <= CONFIG.booking.maxParty, 'عدد الأشخاص غير صحيح');
      check(['indoor', 'outdoor', 'any'].includes(area), 'اختر الجلسة');
      const bs = read('bookings', []);
      const active = bs.filter((b) => b.day === day && b.time === time && ['confirmed', 'seated'].includes(b.status));
      check(!active.some((b) => b.phone === phone), 'عندك حجز بنفس الموعد');
      check(active.length < s.slot_capacity, 'هذا الموعد اكتمل، جرّب وقت ثاني');
      const c = counters(); c.booking += 1; write('counters', c);
      const b = { id: uid(), code: 'B-' + c.booking, name, phone, day, time, party, area, note: clean(note, 200),
        status: 'confirmed', created_at: iso() };
      write('bookings', [...bs, b]);
      touch(phone, name);
      return { id: b.id, code: b.code };
    },
    async getBooking(id) { return read('bookings', []).find((b) => b.id === id) ?? null; },
    async listBookings({ from, to } = {}) {
      return read('bookings', []).filter((b) => (!from || b.day >= from) && (!to || b.day <= to))
        .sort((a, b) => (a.day + a.time).localeCompare(b.day + b.time));
    },
    async setBookingStatus(id, status) {
      check(['confirmed', 'seated', 'cancelled', 'no_show'].includes(status), 'حالة غير معروفة');
      const bs = read('bookings', []);
      const b = bs.find((x) => x.id === id);
      if (!b) return;
      const was = b.status;
      b.status = status;
      write('bookings', bs);
      if (status === 'seated' && was !== 'seated') visit(b.phone);
    },

    async queueStatus() {
      const s = settings();
      const waiting = expire().filter((t) => t.day === today() && t.status === 'waiting').length;
      return { open: s.queue_open, waiting, est_minutes: waiting * s.minutes_per_party };
    },
    async joinQueue({ name, phone, party }) {
      const s = settings();
      check(s.queue_open, 'قائمة الانتظار مقفلة حاليًا');
      name = clean(name, 40); phone = normPhone(phone); party = Math.floor(party);
      check(name.length >= 2, MSG.name);
      check(isPhone(phone), MSG.phone);
      check(party >= 1 && party <= 20, 'عدد الأشخاص غير صحيح');
      const q = expire();
      const d = today();
      const mine = q.find((t) => t.day === d && t.phone === phone && ['waiting', 'called'].includes(t.status));
      if (mine) return { id: mine.id, code: mine.code, existing: true };
      const n = Math.max(0, ...q.filter((t) => t.day === d).map((t) => t.number)) + 1;
      const t = { id: uid(), day: d, number: n, code: `${CONFIG.ticketPrefix}-${String(n).padStart(2, '0')}`,
        name, phone, party, status: 'waiting', created_at: iso(), called_at: null, closed_at: null };
      write('queue', [...q, t]);
      touch(phone, name);
      return { id: t.id, code: t.code };
    },
    async getTicket(id) {
      const s = settings();
      const q = expire();
      const t = q.find((x) => x.id === id);
      if (!t) return null;
      const ahead = t.status === 'waiting'
        ? q.filter((x) => x.day === t.day && x.status === 'waiting' && x.number < t.number).length : 0;
      return { ...t, ahead, grace_minutes: s.grace_minutes, minutes_per_party: s.minutes_per_party, server_now: iso() };
    },
    async findTicket(phone) {
      phone = normPhone(phone);
      check(isPhone(phone), MSG.phone);
      const mine = expire().filter((t) => t.day === today() && t.phone === phone)
        .sort((a, b) => (['waiting', 'called'].includes(b.status) - ['waiting', 'called'].includes(a.status)) || b.number - a.number);
      return mine[0]?.id ?? null;
    },
    async cancelTicket(id) {
      const q = read('queue', []);
      const t = q.find((x) => x.id === id);
      if (t && ['waiting', 'called'].includes(t.status)) { t.status = 'cancelled'; t.closed_at = iso(); write('queue', q); }
    },
    async listQueue({ day } = {}) { return expire().filter((t) => t.day === (day || today())).sort((a, b) => a.number - b.number); },
    async setTicketStatus(id, status) {
      check(['waiting', 'called', 'seated', 'cancelled', 'expired'].includes(status), 'حالة غير معروفة');
      const q = read('queue', []);
      const t = q.find((x) => x.id === id);
      if (!t) return;
      const was = t.status;
      t.status = status;
      if (status === 'called') { t.called_at = iso(); t.closed_at = null; }
      if (status === 'waiting') { t.called_at = null; t.closed_at = null; }
      if (['seated', 'cancelled', 'expired'].includes(status)) t.closed_at = iso();
      write('queue', q);
      if (status === 'seated' && was !== 'seated') visit(t.phone);
    },

    async getLoyalty(phone) {
      phone = normPhone(phone);
      check(isPhone(phone), MSG.phone);
      const c = read('customers', {})[phone];
      return c ? { name: c.name.split(' ')[0], stamps: c.stamps, rewards: c.rewards, goal: CONFIG.loyaltyGoal } : null;
    },
    async addStamp(phone, n = 1) {
      phone = normPhone(phone);
      check(isPhone(phone), MSG.phone);
      stamp(phone, n);
    },
    async redeemReward(phone) {
      phone = normPhone(phone);
      const cs = read('customers', {});
      check(cs[phone]?.rewards > 0, 'ما عنده مكافآت متاحة');
      cs[phone].rewards -= 1;
      write('customers', cs);
    },
    async listCustomers() { return Object.values(read('customers', {})).sort((a, b) => b.last_seen.localeCompare(a.last_seen)); },

    async listReviews() {
      return read('reviews', []).filter((r) => r.visible).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 50);
    },
    async addReview({ name, rating, comment }) {
      name = clean(name, 40); rating = Math.floor(rating); comment = clean(comment, 400);
      check(name.length >= 2, MSG.name);
      check(rating >= 1 && rating <= 5, 'اختر التقييم بالنجوم');
      write('reviews', [...read('reviews', []), { id: uid(), name, rating, comment, visible: true, created_at: iso() }]);
    },
    async listAllReviews() { return [...read('reviews', [])].sort((a, b) => b.created_at.localeCompare(a.created_at)); },
    async setReviewVisible(id, visible) {
      const rs = read('reviews', []);
      const r = rs.find((x) => x.id === id);
      if (r) { r.visible = visible; write('reviews', rs); }
    },
    async deleteReview(id) { write('reviews', read('reviews', []).filter((r) => r.id !== id)); },

    async signIn(_user, pin) {
      const role = pin === CONFIG.demoPins.admin ? 'admin' : pin === CONFIG.demoPins.staff ? 'staff' : null;
      check(role, 'الرمز غير صحيح');
      try { sessionStorage.setItem(sessKey, role); } catch { mem.__role = role; }
      return { role };
    },
    async session() {
      let role = mem.__role ?? null;
      try { role = sessionStorage.getItem(sessKey) ?? role; } catch { /* لا شيء */ }
      return role ? { role } : null;
    },
    async signOut() { try { sessionStorage.removeItem(sessKey); } catch { /* لا شيء */ } delete mem.__role; },

    async seedDemo() { seed({ read, write, touch, stamp }); },
    async resetAll() {
      for (const t of ['settings', 'menu', 'orders', 'bookings', 'queue', 'customers', 'reviews', 'counters']) {
        delete mem[t];
        try { localStorage.removeItem(K + t); } catch { /* لا شيء */ }
        emit(t);
      }
    },
  };
}

// بيانات تجريبية للعرض فقط (زر في لوحة الإدارة)
function seed({ read, write }) {
  const names = ['عبدالله', 'سارة', 'فهد', 'نورة', 'خالد', 'ريم', 'محمد', 'لمى', 'تركي', 'هيا', 'ناصر', 'جود', 'سلطان', 'دانة', 'عبدالرحمن', 'شهد'];
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const phone = () => '05' + String(Math.floor(10000000 + Math.random() * 89999999));
  const people = names.map((n) => ({ name: n, phone: phone() }));
  const menu = read('menu', () => CONFIG.menu.map((m, i) => ({ ...m, available: true, sort: i })));
  const d = today();
  const now = Date.now();
  const start = Date.parse(`${d}T07:00:00${CONFIG.utcOffset}`);
  const span = Math.max(now - start, 3 * 3600e3);
  const c = read('counters', { order: 1000, booking: 100 });
  const orders = read('orders', []);
  for (let i = 0; i < 46; i++) {
    const p = pick(people);
    const at = Math.min(now - 60e3, start + Math.pow(Math.random(), 0.7) * span);
    const lines = Array.from({ length: 1 + Math.floor(Math.random() * 3) }, () => {
      const m = pick(menu);
      return { id: m.id, name: m.name, price: m.price, qty: 1 + (Math.random() < 0.2 ? 1 : 0) };
    });
    const age = now - at;
    const status = age > 40 * 60e3 ? (Math.random() < 0.05 ? 'cancelled' : 'done') : age > 15 * 60e3 ? 'ready' : age > 6 * 60e3 ? 'preparing' : 'new';
    c.order += 1;
    orders.push({ id: uid(), code: '#' + c.order, name: p.name, phone: p.phone, items: lines,
      total: round2(lines.reduce((s, l) => s + l.price * l.qty, 0)), pickup: 'asap', note: '',
      status, created_at: iso(at), updated_at: iso(at) });
  }
  write('orders', orders);
  const q = read('queue', []);
  let n = Math.max(0, ...q.filter((t) => t.day === d).map((t) => t.number));
  const plan = ['seated', 'seated', 'seated', 'expired', 'seated', 'called', 'waiting', 'waiting', 'waiting'];
  plan.forEach((status, i) => {
    const p = people[i];
    n += 1;
    const at = now - (plan.length - i) * 7 * 60e3;
    q.push({ id: uid(), day: d, number: n, code: `${CONFIG.ticketPrefix}-${String(n).padStart(2, '0')}`,
      name: p.name, phone: p.phone, party: 2 + (i % 4), status, created_at: iso(at),
      called_at: status === 'waiting' ? null : status === 'called' ? iso(now - 60e3) : iso(at + 12 * 60e3),
      closed_at: ['seated', 'expired'].includes(status) ? iso(at + 14 * 60e3) : null });
  });
  write('queue', q);
  const bs = read('bookings', []);
  const slots = bookingSlots();
  [[0, 5], [0, 7], [0, 9], [1, 4], [1, 8], [2, 6]].forEach(([dd, si], i) => {
    const p = people[10 + (i % 6)];
    c.booking += 1;
    bs.push({ id: uid(), code: 'B-' + c.booking, name: p.name, phone: p.phone, day: addDays(d, dd),
      time: slots[si] ?? slots[0], party: 2 + (i % 5), area: ['indoor', 'outdoor', 'any'][i % 3], note: '',
      status: 'confirmed', created_at: iso(now - i * 3600e3) });
  });
  write('bookings', bs);
  write('counters', c);
  const cs = read('customers', {});
  people.forEach((p, i) => {
    cs[p.phone] = { phone: p.phone, name: p.name, stamps: i % 8, rewards: i % 5 === 0 ? 1 : 0, visits: 1 + (i % 6),
      first_seen: iso(i < 5 ? now - 2 * 3600e3 : now - (i + 3) * 86400e3), last_seen: iso(now - i * 600e3) };
  });
  write('customers', cs);
}

// ─────────────────────────── Supabase ───────────────────────────
const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('تعذر تحميل مكتبة Supabase'));
    document.head.append(s);
  });
}

async function supabaseStore() {
  await loadScript(SUPABASE_JS);
  const sb = window.supabase.createClient(CONFIG.supabase.url, CONFIG.supabase.anonKey);
  const friendly = (e) => (/fetch|network/i.test(e.message) ? 'تعذر الاتصال، تأكد من الإنترنت وحاول مرة ثانية' : e.message);
  const ok = ({ data, error }) => { if (error) throw new Error(friendly(error)); return data; };
  const rpc = async (fn, args) => ok(await sb.rpc(fn, args));
  const num = (o) => o && ({ ...o, total: +o.total, price: o.price != null ? +o.price : undefined });

  return {
    mode: 'supabase',
    onChange(cb) {
      const ch = sb.channel('cafe-live');
      for (const table of ['orders', 'queue', 'bookings']) {
        ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => cb(table));
      }
      ch.subscribe();
      return () => sb.removeChannel(ch);
    },

    async getSettings() { return { ...CONFIG.defaults, ...(ok(await sb.from('settings').select('*').eq('id', 1).maybeSingle()) ?? {}) }; },
    async saveSettings(patch) { ok(await sb.from('settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', 1)); },

    async getMenu() { return ok(await sb.from('menu_items').select('*').order('sort')).map((m) => ({ ...m, price: +m.price })); },
    async saveMenuItem(item) { ok(await sb.from('menu_items').upsert(item)); },
    async deleteMenuItem(id) { ok(await sb.from('menu_items').delete().eq('id', id)); },

    placeOrder: (o) => rpc('place_order', { p_name: o.name, p_phone: normPhone(o.phone), p_items: o.items, p_pickup: o.pickup || 'asap', p_note: o.note ?? '' }),
    getOrder: async (id) => num(await rpc('get_order', { p_id: id })),
    async listOrders({ from, to } = {}) {
      let q = sb.from('orders').select('*').order('created_at', { ascending: false }).limit(3000);
      if (from) q = q.gte('created_at', from);
      if (to) q = q.lt('created_at', to);
      return ok(await q).map(num);
    },
    async setOrderStatus(id, status) { ok(await sb.from('orders').update({ status }).eq('id', id)); },

    slotAvailability: async (day) => (await rpc('slot_availability', { p_day: day })) ?? {},
    createBooking: (b) => rpc('create_booking', { p_name: b.name, p_phone: normPhone(b.phone), p_day: b.day, p_time: b.time, p_party: b.party, p_area: b.area, p_note: b.note ?? '' }),
    getBooking: (id) => rpc('get_booking', { p_id: id }),
    async listBookings({ from, to } = {}) {
      let q = sb.from('bookings').select('*').order('day').order('time').limit(3000);
      if (from) q = q.gte('day', from);
      if (to) q = q.lte('day', to);
      return ok(await q);
    },
    async setBookingStatus(id, status) { ok(await sb.from('bookings').update({ status }).eq('id', id)); },

    queueStatus: () => rpc('queue_status'),
    joinQueue: (t) => rpc('join_queue', { p_name: t.name, p_phone: normPhone(t.phone), p_party: t.party }),
    getTicket: (id) => rpc('get_ticket', { p_id: id }),
    findTicket: (phone) => rpc('find_ticket', { p_phone: normPhone(phone) }),
    cancelTicket: (id) => rpc('cancel_ticket', { p_id: id }),
    async listQueue({ day } = {}) {
      await sb.rpc('expire_called');
      return ok(await sb.from('queue').select('*').eq('day', day || today()).order('number'));
    },
    async setTicketStatus(id, status) { ok(await sb.from('queue').update({ status }).eq('id', id)); },

    getLoyalty: (phone) => rpc('get_loyalty', { p_phone: normPhone(phone) }),
    addStamp: (phone, n = 1) => rpc('add_stamps', { p_phone: normPhone(phone), p_n: n }),
    redeemReward: (phone) => rpc('redeem_reward', { p_phone: normPhone(phone) }),
    async listCustomers() { return ok(await sb.from('customers').select('*').order('last_seen', { ascending: false }).limit(5000)); },

    async listReviews() {
      return ok(await sb.from('reviews').select('id,name,rating,comment,created_at').eq('visible', true)
        .order('created_at', { ascending: false }).limit(50));
    },
    async addReview({ name, rating, comment }) {
      name = clean(name, 40); comment = clean(comment, 400);
      check(name.length >= 2, MSG.name);
      check(rating >= 1 && rating <= 5, 'اختر التقييم بالنجوم');
      ok(await sb.from('reviews').insert({ name, rating, comment }));
    },
    async listAllReviews() { return ok(await sb.from('reviews').select('*').order('created_at', { ascending: false }).limit(500)); },
    async setReviewVisible(id, visible) { ok(await sb.from('reviews').update({ visible }).eq('id', id)); },
    async deleteReview(id) { ok(await sb.from('reviews').delete().eq('id', id)); },

    async signIn(email, password) {
      const data = ok(await sb.auth.signInWithPassword({ email: String(email).trim(), password }));
      const role = data.user?.app_metadata?.role;
      if (!['staff', 'admin'].includes(role)) {
        await sb.auth.signOut();
        throw new Error('هذا الحساب ما له صلاحية دخول اللوحة');
      }
      return { role };
    },
    async session() {
      const { data } = await sb.auth.getSession();
      const role = data.session?.user?.app_metadata?.role;
      return ['staff', 'admin'].includes(role) ? { role, email: data.session.user.email } : null;
    },
    async signOut() { await sb.auth.signOut(); },
  };
}

const useSupabase = Boolean(CONFIG.supabase.url && CONFIG.supabase.anonKey);
export const storeReady = useSupabase ? supabaseStore() : Promise.resolve(localStore());
