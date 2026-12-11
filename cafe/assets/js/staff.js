import { CONFIG } from './config.js';
import { storeReady, today, addDays, dayStart, normPhone, isPhone } from './store.js';
import { $, $$, esc, num, money, ago, mmss, people, hm12, dayName, telLink, waLink, toast, applyBrand, beep, unlockAudio } from './ui.js';
import { gate } from './auth.js';

applyBrand();
const store = await storeReady;
await gate(store, 'staff');
addEventListener('pointerdown', unlockAudio, { once: true });

const st = { tab: 'queue', qFilter: 'active', bDay: 'today', queue: [], orders: [], bookings: [], settings: {}, seen: null };
const AREA = { indoor: 'داخلية', outdoor: 'خارجية', any: 'أي مكان' };
const QS = { waiting: ['في الانتظار', ''], called: ['تم النداء', 'ok'], seated: ['حضر', 'ok'], cancelled: ['ملغي', 'bad'], expired: ['انتهت المهلة', 'bad'] };
const BS = { confirmed: ['مؤكد', ''], seated: ['حضر', 'ok'], cancelled: ['ملغي', 'bad'], no_show: ['لم يحضر', 'bad'] };

async function load() {
  try {
    const d = today();
    const [queue, orders, bookings, settings] = await Promise.all([
      store.listQueue({ day: d }),
      store.listOrders({ from: dayStart(d) }),
      store.listBookings({ from: d, to: addDays(d, CONFIG.booking.daysAhead) }),
      store.getSettings(),
    ]);
    Object.assign(st, { queue, orders, bookings, settings });
    alertNew();
    if (st.tab === 'points') kpis(); else render();
  } catch (err) {
    console.error(err);
    toast(err.message, 'bad');
  }
}

// تنبيه بصوت عند وصول عميل جديد للانتظار أو طلب جديد
function alertNew() {
  const ids = new Set([...st.queue.filter((t) => t.status === 'waiting').map((t) => t.id), ...st.orders.filter((o) => o.status === 'new').map((o) => o.id)]);
  if (st.seen) {
    const fresh = [...ids].filter((i) => !st.seen.has(i));
    const nq = st.queue.filter((t) => fresh.includes(t.id));
    const no = st.orders.filter((o) => fresh.includes(o.id));
    if (nq.length || no.length) {
      beep(2);
      if (nq.length) toast(`عميل جديد في الانتظار: ${nq.map((t) => t.code).join('، ')}`);
      if (no.length) toast(`طلب جديد: ${no.map((o) => o.code).join('، ')}`);
    }
  }
  st.seen = new Set([...(st.seen ?? []), ...ids]);
}

function kpis() {
  const d = today();
  const k = [
    ['بالانتظار', st.queue.filter((t) => t.status === 'waiting').length, 'hot'],
    ['تم نداؤهم', st.queue.filter((t) => t.status === 'called').length],
    ['طلبات جديدة', st.orders.filter((o) => o.status === 'new').length],
    ['قيد التحضير', st.orders.filter((o) => o.status === 'preparing').length],
    ['حجوزات اليوم', st.bookings.filter((b) => b.day === d && b.status === 'confirmed').length],
  ];
  $('#kpis').innerHTML = k.map(([l, v, c]) => `<div class="kpi ${c ?? ''}"><span>${l}</span><b>${num(v)}</b></div>`).join('');
  $$('#tabs .chip').forEach((c) => c.setAttribute('aria-pressed', c.dataset.tab === st.tab));
}

const contact = (p, text) => `<a class="btn sm ghost" href="${telLink(p)}">اتصال</a><a class="btn sm ghost" href="${waLink(p, text)}" target="_blank" rel="noopener">واتساب</a>`;

function viewQueue() {
  const s = st.settings;
  const active = st.queue.filter((t) => ['waiting', 'called'].includes(t.status));
  const closed = st.queue.filter((t) => !['waiting', 'called'].includes(t.status)).reverse();
  const list = st.qFilter === 'active' ? active : closed;
  return `<div class="toolbar">
      <div class="chips">
        <button type="button" class="chip" data-qf="active" aria-pressed="${st.qFilter === 'active'}">النشطة (${num(active.length)})</button>
        <button type="button" class="chip" data-qf="closed" aria-pressed="${st.qFilter === 'closed'}">المنتهية (${num(closed.length)})</button>
      </div>
      <label class="switch" style="border:0;padding:0">استقبال أرقام جديدة<input type="checkbox" id="qOpen" ${s.queue_open ? 'checked' : ''}></label>
    </div>
    <div class="tk-list">${list.length ? list.map((t) => {
      const [label, cls] = QS[t.status];
      const msg = `هلا ${t.name}، دورك ${t.code} في ${CONFIG.name} جاهز! تفضل خلال ${s.grace_minutes} دقائق.`;
      let acts = '';
      if (t.status === 'waiting') acts = `<button class="btn sm clay" data-act="q:called" data-id="${t.id}">نداء العميل</button><button class="btn sm ghost" data-act="q:cancelled" data-id="${t.id}" data-confirm>إلغاء</button>`;
      else if (t.status === 'called') acts = `<button class="btn sm primary" data-act="q:seated" data-id="${t.id}">حضر</button><button class="btn sm ghost" data-act="q:called" data-id="${t.id}">إعادة النداء</button><button class="btn sm ghost" data-act="q:cancelled" data-id="${t.id}" data-confirm>إلغاء</button>`;
      else if (['expired', 'cancelled'].includes(t.status)) acts = `<button class="btn sm ghost" data-act="q:waiting" data-id="${t.id}">إرجاع للانتظار</button>`;
      return `<article class="qi ${t.status === 'called' ? 'called' : ''} ${['waiting', 'called'].includes(t.status) ? '' : 'closed'}">
        <div class="c">${esc(t.code)}</div>
        <div><div class="name">${esc(t.name)}</div>
          <div class="meta"><span>${people(t.party)}</span><span class="badge ${cls}">${label}</span><span>${ago(t.created_at)}</span>
          ${t.status === 'called' ? `<span class="badge warn">باقي <span data-left="${Date.parse(t.called_at) + s.grace_minutes * 60000}" dir="ltr"></span></span>` : ''}
          <span dir="ltr">${esc(t.phone)}</span></div></div>
        <div class="acts">${acts}${['waiting', 'called'].includes(t.status) ? contact(t.phone, msg) : ''}</div>
      </article>`;
    }).join('') : `<div class="empty">${st.qFilter === 'active' ? 'ما فيه أحد بالانتظار الحين' : 'ما فيه أرقام منتهية اليوم'}</div>`}</div>`;
}

function viewOrders() {
  const cols = [['new', 'جديد', 'ابدأ التحضير', 'preparing'], ['preparing', 'قيد التحضير', 'جاهز', 'ready'], ['ready', 'جاهز للاستلام', 'تم التسليم', 'done']];
  const doneToday = st.orders.filter((o) => o.status === 'done');
  return `<div class="cols">${cols.map(([s, title, next, to]) => {
    const list = st.orders.filter((o) => o.status === s).sort((a, b) => a.created_at.localeCompare(b.created_at));
    return `<div class="col"><h3><span>${title}</span><span class="badge">${num(list.length)}</span></h3>
      ${list.length ? list.map((o) => `<article class="oc">
        <header><b>${esc(o.code)}</b><small>${ago(o.created_at)}</small></header>
        <div><b>${esc(o.name)}</b> · <span dir="ltr">${esc(o.phone)}</span></div>
        <ul>${o.items.map((l) => `<li>${num(l.qty)} × ${esc(l.name)}</li>`).join('')}</ul>
        ${o.note ? `<div class="badge warn" style="white-space:normal">${esc(o.note)}</div>` : ''}
        <small>الاستلام: ${o.pickup === 'asap' ? 'بأسرع وقت' : hm12(o.pickup)} · ${money(o.total)}</small>
        <div class="acts"><button class="btn sm ${s === 'ready' ? 'dark' : 'primary'}" data-act="o:${to}" data-id="${o.id}">${next}</button>
          ${s === 'ready' ? `<a class="btn sm ghost" href="${waLink(o.phone, `طلبك ${o.code} من ${CONFIG.name} جاهز للاستلام`)}" target="_blank" rel="noopener">واتساب</a>` : ''}
          <button class="btn sm ghost" data-act="o:cancelled" data-id="${o.id}" data-confirm>إلغاء</button></div>
      </article>`).join('') : '<p class="muted" style="margin:6px">لا يوجد</p>'}</div>`;
  }).join('')}</div>
  <p class="muted" style="margin-top:16px">تم تسليم ${num(doneToday.length)} طلب اليوم بقيمة ${money(doneToday.reduce((s, o) => s + o.total, 0))}</p>`;
}

function viewBookings() {
  const d = today();
  const range = { today: [d, d], tomorrow: [addDays(d, 1), addDays(d, 1)], week: [d, addDays(d, CONFIG.booking.daysAhead)] }[st.bDay];
  const list = st.bookings.filter((b) => b.day >= range[0] && b.day <= range[1]);
  return `<div class="toolbar"><div class="chips">
      ${[['today', 'اليوم'], ['tomorrow', 'بكرة'], ['week', 'الأسبوع']].map(([k, l]) => `<button type="button" class="chip" data-bd="${k}" aria-pressed="${st.bDay === k}">${l}</button>`).join('')}
    </div></div>
    <div class="tk-list">${list.length ? list.map((b) => {
      const [label, cls] = BS[b.status];
      return `<article class="qi ${b.status === 'confirmed' ? '' : 'closed'}">
        <div class="c" style="font-size:22px">${hm12(b.time)}</div>
        <div><div class="name">${esc(b.name)} <small dir="ltr">${esc(b.code)}</small></div>
          <div class="meta">${st.bDay === 'week' ? `<span>${esc(dayName(b.day))}</span>` : ''}<span>${people(b.party)}</span><span>${AREA[b.area]}</span><span class="badge ${cls}">${label}</span>
          ${b.note ? `<span class="badge warn">${esc(b.note)}</span>` : ''}<span dir="ltr">${esc(b.phone)}</span></div></div>
        <div class="acts">${b.status === 'confirmed' ? `<button class="btn sm primary" data-act="b:seated" data-id="${b.id}">حضر</button><button class="btn sm ghost" data-act="b:no_show" data-id="${b.id}" data-confirm>لم يحضر</button><button class="btn sm ghost" data-act="b:cancelled" data-id="${b.id}" data-confirm>إلغاء</button>${contact(b.phone, `هلا ${b.name}، نذكرك بحجزك في ${CONFIG.name} الساعة ${hm12(b.time)}`)}` : `<button class="btn sm ghost" data-act="b:confirmed" data-id="${b.id}">إرجاع</button>`}</div>
      </article>`;
    }).join('') : '<div class="empty">ما فيه حجوزات</div>'}</div>`;
}

function viewPoints() {
  return `<div class="card" style="max-width:520px">
    <form class="form" id="ptForm" novalidate>
      <label>رقم جوال العميل<input id="ptPhone" type="tel" inputmode="tel" placeholder="05XXXXXXXX" value="${esc(st.ptPhone ?? '')}"></label>
      <p class="err" id="ptErr" role="alert"></p>
      <button class="btn primary">بحث</button>
    </form>
    <div id="ptOut"></div></div>`;
}

async function showPoints() {
  const out = $('#ptOut');
  if (!out || !st.ptPhone) return;
  const l = await store.getLoyalty(st.ptPhone);
  const goal = l?.goal ?? CONFIG.loyaltyGoal;
  out.innerHTML = `<hr style="border:0;border-top:1px solid var(--line);margin:18px 0">
    <p><b>${esc(l?.name || 'عميل جديد')}</b> — ${num(l?.stamps ?? 0)} من ${num(goal)} أختام · مكافآت متاحة: <b>${num(l?.rewards ?? 0)}</b></p>
    <div class="meter" style="margin-bottom:14px"><i style="width:${((l?.stamps ?? 0) / goal) * 100}%"></i></div>
    <div class="chips"><button class="btn primary sm" data-act="p:stamp">+ ختم</button>
    <button class="btn clay sm" data-act="p:redeem" ${l?.rewards ? '' : 'disabled'}>استبدال مشروب مجاني</button></div>`;
}

function render() {
  kpis();
  const v = $('#view');
  const focus = document.activeElement?.id;
  v.innerHTML = { queue: viewQueue, orders: viewOrders, bookings: viewBookings, points: viewPoints }[st.tab]();
  if (st.tab === 'points') showPoints();
  if (focus && $('#' + focus)) $('#' + focus).focus();
  tick();
}

function tick() {
  for (const el of $$('[data-left]')) el.textContent = mmss(+el.dataset.left - Date.now());
}

$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) { st.tab = b.dataset.tab; render(); }
});

$('#view').addEventListener('click', async (e) => {
  const qf = e.target.closest('[data-qf]');
  if (qf) { st.qFilter = qf.dataset.qf; render(); return; }
  const bd = e.target.closest('[data-bd]');
  if (bd) { st.bDay = bd.dataset.bd; render(); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  if (b.hasAttribute('data-confirm') && !b.dataset.armed) {
    b.dataset.armed = '1';
    const t = b.textContent;
    b.textContent = 'متأكد؟';
    b.classList.add('clay');
    setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = t; b.classList.remove('clay'); } }, 3000);
    return;
  }
  const [kind, val] = b.dataset.act.split(':');
  b.disabled = true;
  try {
    if (kind === 'q') await store.setTicketStatus(b.dataset.id, val);
    if (kind === 'o') await store.setOrderStatus(b.dataset.id, val);
    if (kind === 'b') await store.setBookingStatus(b.dataset.id, val);
    if (kind === 'p') {
      if (val === 'stamp') { await store.addStamp(st.ptPhone, 1); toast('تمت إضافة ختم'); }
      if (val === 'redeem') { await store.redeemReward(st.ptPhone); toast('تم استبدال المكافأة'); }
      await showPoints();
      return;
    }
    if (kind === 'q' && val === 'called') toast('تم نداء العميل، تنبيه وصل على جواله');
    await load();
  } catch (err) {
    toast(err.message, 'bad');
    b.disabled = false;
  }
});

$('#view').addEventListener('change', async (e) => {
  if (e.target.id === 'qOpen') {
    try { await store.saveSettings({ queue_open: e.target.checked }); toast(e.target.checked ? 'فتحنا قائمة الانتظار' : 'قفلنا قائمة الانتظار'); }
    catch (err) { toast(err.message, 'bad'); e.target.checked = !e.target.checked; }
  }
});

$('#view').addEventListener('submit', async (e) => {
  if (e.target.id !== 'ptForm') return;
  e.preventDefault();
  const p = normPhone($('#ptPhone').value);
  $('#ptErr').textContent = '';
  if (!isPhone(p)) { $('#ptErr').textContent = 'رقم الجوال غير صحيح'; return; }
  st.ptPhone = p;
  try { await showPoints(); } catch (err) { $('#ptErr').textContent = err.message; }
});

await load();
setInterval(tick, 1000);
setInterval(load, store.mode === 'local' ? 6000 : 10000);
let pending;
store.onChange?.(() => { clearTimeout(pending); pending = setTimeout(load, 300); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
