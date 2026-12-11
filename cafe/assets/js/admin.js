import { CONFIG } from './config.js';
import { storeReady, today, addDays, dayStart } from './store.js';
import { $, $$, esc, num, money, moneyHTML, clock, toast, applyBrand } from './ui.js';
import { itemArt, ART_KINDS } from './art.js';
import { gate } from './auth.js';

applyBrand();
const store = await storeReady;
await gate(store, 'admin');

const st = { tab: 'overview', day: today(), q: '' };
const OS = { new: ['جديد', 'warn'], preparing: ['جاري التحضير', 'warn'], ready: ['جاهز', 'ok'], done: ['تم', ''], cancelled: ['ملغي', 'bad'] };
const hourOf = (isoStr) => +new Intl.DateTimeFormat('en-GB', { timeZone: CONFIG.timezone, hour: '2-digit', hourCycle: 'h23' }).format(new Date(isoStr));
const HOURS = [...Array.from({ length: 18 }, (_, i) => i + 6), 0, 1, 2];
const catName = (id) => CONFIG.categories.find((c) => c.id === id)?.name ?? id;
$('#day').value = st.day;
$('#day').max = today();

async function overview() {
  const d = st.day, from = dayStart(d), to = dayStart(addDays(d, 1));
  const [orders, queue, bookings, customers] = await Promise.all([
    store.listOrders({ from, to }), store.listQueue({ day: d }), store.listBookings({ from: d, to: d }), store.listCustomers(),
  ]);
  const valid = orders.filter((o) => o.status !== 'cancelled');
  const revenue = valid.reduce((s, o) => s + o.total, 0);
  const phones = new Set([...valid.map((o) => o.phone), ...queue.map((t) => t.phone), ...bookings.filter((b) => b.status !== 'cancelled').map((b) => b.phone)]);
  const fresh = customers.filter((c) => c.first_seen >= from && c.first_seen < to).length;
  const waits = queue.filter((t) => t.called_at).map((t) => (Date.parse(t.called_at) - Date.parse(t.created_at)) / 60000);
  const avgWait = waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : 0;
  const noShow = queue.filter((t) => t.status === 'expired').length + bookings.filter((b) => b.status === 'no_show').length;

  const perHour = Object.fromEntries(HOURS.map((h) => [h, 0]));
  for (const o of valid) perHour[hourOf(o.created_at)] = (perHour[hourOf(o.created_at)] ?? 0) + 1;
  const maxH = Math.max(1, ...Object.values(perHour));
  const nowH = d === today() ? hourOf(new Date().toISOString()) : -1;

  const items = {};
  for (const o of valid) for (const l of o.items) items[l.name] = (items[l.name] ?? 0) + l.qty;
  const top = Object.entries(items).sort((a, b) => b[1] - a[1]).slice(0, 7);
  const maxI = Math.max(1, ...top.map(([, n]) => n));
  const live = orders.filter((o) => ['new', 'preparing', 'ready'].includes(o.status));

  const k = [
    ['طلب', valid.length], ['المبيعات', moneyHTML(revenue)], ['متوسط الفاتورة', moneyHTML(valid.length ? Math.round(revenue / valid.length) : 0)],
    ['عميل', phones.size], ['عميل جديد', fresh], ['خدمناهم من الانتظار', queue.filter((t) => t.status === 'seated').length],
    ['متوسط الانتظار', `${num(avgWait)} د`], ['لم يحضروا', noShow],
  ];
  return `<div class="kpis">${k.map(([l, v], i) => `<div class="kpi ${i === 1 ? 'hot' : ''}"><span>${l}</span><b>${typeof v === 'number' ? num(v) : v}</b></div>`).join('')}</div>
  ${orders.length || queue.length ? '' : '<p class="empty" style="margin-bottom:16px">ما فيه بيانات لهذا اليوم بعد.' + (store.mode === 'local' ? ' جرّب «تعبئة بيانات تجريبية» من الإعدادات.' : '') + '</p>'}
  <div class="grid2">
    <div class="card"><h3>الطلبات حسب الساعة</h3>
      <div class="hourly">${HOURS.map((h, i) => `<div class="${h === nowH ? 'now' : ''}" title="${num(perHour[h])} طلب"><i style="height:${(perHour[h] / maxH) * 100}%"></i><span>${i % 2 ? '' : num(h % 12 || 12)}</span></div>`).join('')}</div>
      <small>من ٦ الصبح إلى ٢ الليل</small></div>
    <div class="card"><h3>الأكثر طلبًا</h3>
      ${top.length ? `<div class="bars">${top.map(([n, c], i) => `<div class="bar ${i === 0 ? 'now' : ''}"><span>${esc(n)}</span><i style="width:${(c / maxI) * 100}%"></i><em>${num(c)}</em></div>`).join('')}</div>` : '<p class="muted">لا يوجد</p>'}</div>
  </div>
  <div class="card" style="margin-top:16px"><h3>الطلبات الحالية</h3>
    ${live.length ? `<div class="tbl-wrap" style="border:0"><table class="tbl"><thead><tr><th>الطلب</th><th>العميل</th><th>الوقت</th><th>المبلغ</th><th>الحالة</th></tr></thead><tbody>
    ${live.map((o) => `<tr><td dir="ltr" style="text-align:end">${esc(o.code)}</td><td>${esc(o.name)}</td><td>${clock(o.created_at)}</td><td>${money(o.total)}</td><td><span class="badge ${OS[o.status][1]}">${OS[o.status][0]}</span></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">ما فيه طلبات قيد التنفيذ</p>'}</div>`;
}

async function menuView() {
  const menu = await store.getMenu();
  const cats = (v) => CONFIG.categories.map((c) => `<option value="${c.id}" ${c.id === v ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const arts = (v) => ART_KINDS.map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('');
  return `<div class="card" style="margin-bottom:16px"><h3>صنف جديد</h3>
    <form class="row" id="addItem" novalidate style="align-items:end">
      <label>الاسم<input id="niName" maxlength="60"></label>
      <label>الوصف<input id="niDesc" maxlength="200"></label>
      <label>القسم<select id="niCat">${cats('hot')}</select></label>
      <label>السعر<input id="niPrice" type="number" min="0" step="0.5" inputmode="decimal"></label>
      <label>الرسمة<select id="niArt">${arts('hot')}</select></label>
      <button class="btn primary">إضافة</button>
    </form></div>
  <div class="tbl-wrap"><table class="tbl"><thead><tr><th></th><th>الاسم والوصف</th><th>القسم</th><th>السعر</th><th>الرسمة واللون</th><th>متوفر</th><th>مميز</th><th></th></tr></thead><tbody>
  ${menu.map((m) => `<tr data-item="${esc(m.id)}">
    <td style="width:56px"><div style="width:48px;height:48px;border-radius:12px;background:var(--sunk);display:grid;place-items:center">${itemArt(m)}</div></td>
    <td style="min-width:220px"><input data-f="name" value="${esc(m.name)}" maxlength="60"><input data-f="description" value="${esc(m.description)}" maxlength="200" style="margin-top:6px;font-size:14px"></td>
    <td><select data-f="category">${cats(m.category)}</select></td>
    <td style="width:110px"><input data-f="price" type="number" min="0" step="0.5" value="${m.price}"></td>
    <td><select data-f="art">${arts(m.art)}</select><input data-f="color" type="color" value="${esc(m.color)}" style="margin-top:6px;height:36px;padding:2px"></td>
    <td><label class="switch" style="border:0;padding:0"><input data-f="available" type="checkbox" ${m.available !== false ? 'checked' : ''} aria-label="متوفر"></label></td>
    <td><label class="switch" style="border:0;padding:0"><input data-f="featured" type="checkbox" ${m.featured ? 'checked' : ''} aria-label="مميز"></label></td>
    <td><button class="btn sm ghost" data-del="${esc(m.id)}" data-confirm>حذف</button></td></tr>`).join('')}
  </tbody></table></div><p class="muted" style="margin-top:10px">أي تعديل يتحفظ تلقائيًا ويظهر للعملاء مباشرة.</p>`;
}

async function reviewsView() {
  const list = await store.listAllReviews();
  return list.length ? `<div class="tk-list">${list.map((r) => `<article class="qi ${r.visible ? '' : 'closed'}">
      <div class="c" style="font-size:20px;color:var(--gold)">${'★'.repeat(r.rating)}</div>
      <div><div class="name">${esc(r.name)} <small>${clock(r.created_at)} · ${esc(r.created_at.slice(0, 10))}</small></div><div>${esc(r.comment)}</div></div>
      <div class="acts"><button class="btn sm ghost" data-rv="${r.id}" data-vis="${r.visible ? '0' : '1'}">${r.visible ? 'إخفاء' : 'إظهار'}</button>
      <button class="btn sm ghost" data-rvdel="${r.id}" data-confirm>حذف</button></div></article>`).join('')}</div>`
    : '<div class="empty">ما فيه تقييمات للحين</div>';
}

let customers = [];
async function customersView() {
  customers = await store.listCustomers();
  const q = st.q.trim();
  const list = q ? customers.filter((c) => c.name.includes(q) || c.phone.includes(q)) : customers;
  return `<div class="toolbar"><input id="cq" placeholder="ابحث بالاسم أو الجوال" value="${esc(st.q)}" style="max-width:320px">
    <button class="btn sm ghost" id="csv">تصدير Excel (CSV)</button></div>
    <p class="muted">${num(customers.length)} عميل</p>
    <div class="tbl-wrap"><table class="tbl stack"><thead><tr><th>الاسم</th><th>الجوال</th><th>الزيارات</th><th>الأختام</th><th>المكافآت</th><th>أول زيارة</th><th>آخر زيارة</th></tr></thead><tbody>
    ${list.slice(0, 500).map((c) => `<tr><td>${esc(c.name)}</td><td dir="ltr" style="text-align:end">${esc(c.phone)}</td><td>${num(c.visits)}</td><td>${num(c.stamps)}</td><td>${num(c.rewards)}</td><td>${esc(c.first_seen.slice(0, 10))}</td><td>${esc(c.last_seen.slice(0, 10))}</td></tr>`).join('')}
    </tbody></table></div>`;
}

async function settingsView() {
  const s = await store.getSettings();
  const sw = (k, l) => `<label class="switch">${l}<input type="checkbox" data-s="${k}" ${s[k] ? 'checked' : ''}></label>`;
  const nb = (k, l, min, max) => `<label>${l}<input type="number" data-s="${k}" min="${min}" max="${max}" value="${s[k]}"></label>`;
  return `<div class="grid2">
    <div class="card"><h3>الاستقبال</h3>
      ${sw('ordering_open', 'الطلب المسبق من الموقع')}${sw('booking_open', 'حجز الطاولات')}${sw('queue_open', 'قائمة الانتظار')}
      <div class="row" style="margin-top:14px">
        ${nb('grace_minutes', 'مهلة الحضور بعد النداء (دقائق)', 1, 60)}
        ${nb('minutes_per_party', 'دقائق متوقعة لكل مجموعة', 1, 60)}
        ${nb('prep_minutes', 'وقت تحضير الطلب (دقائق)', 1, 120)}
        ${nb('slot_capacity', 'طاولات متاحة لكل موعد حجز', 1, 100)}
      </div>
      <label style="margin-top:14px">شريط إعلان أعلى الموقع (اتركه فارغ لإخفائه)<input data-s="notice" maxlength="200" value="${esc(s.notice)}" placeholder="مثال: عرض الافتتاح — الكوب الثاني بنصف السعر"></label>
      <button class="btn primary" id="saveSettings" style="margin-top:16px">حفظ الإعدادات</button>
    </div>
    <div class="card"><h3>قاعدة البيانات</h3>
      ${store.mode === 'local'
        ? `<p><span class="badge warn">وضع تجريبي</span></p><p>البيانات الحين محفوظة في هذا المتصفح فقط، يعني طلبات العملاء من جوالاتهم ما توصل هنا. اربط Supabase من ملف <code>config.js</code> قبل التشغيل الفعلي (الخطوات في README).</p>
           <div class="chips"><button class="btn sm primary" id="seed">تعبئة بيانات تجريبية</button><button class="btn sm ghost" id="wipe" data-confirm>مسح كل البيانات</button></div>`
        : '<p><span class="badge ok dot">متصل بـ Supabase</span></p><p>كل الطلبات والحجوزات وأرقام الانتظار محفوظة في قاعدة البيانات وتوصل للموظفين مباشرة.</p>'}
    </div></div>`;
}

async function render() {
  $$('#tabs .chip').forEach((c) => c.setAttribute('aria-pressed', c.dataset.tab === st.tab));
  $('#dayWrap').hidden = st.tab !== 'overview';
  try {
    $('#view').innerHTML = await { overview, menu: menuView, reviews: reviewsView, customers: customersView, settings: settingsView }[st.tab]();
  } catch (err) {
    console.error(err);
    $('#view').innerHTML = `<p class="empty">${esc(err.message)}</p>`;
  }
}

$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) { st.tab = b.dataset.tab; render(); }
});
$('#day').addEventListener('change', (e) => { st.day = e.target.value || today(); render(); });

const armed = (b) => {
  if (!b.hasAttribute('data-confirm') || b.dataset.armed) return true;
  b.dataset.armed = '1';
  const t = b.textContent;
  b.textContent = 'متأكد؟';
  b.classList.add('clay');
  setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = t; b.classList.remove('clay'); } }, 3000);
  return false;
};

$('#view').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || b.form) return;
  try {
    if (b.dataset.del && armed(b)) { await store.deleteMenuItem(b.dataset.del); toast('تم حذف الصنف'); render(); }
    if (b.dataset.rv) { await store.setReviewVisible(b.dataset.rv, b.dataset.vis === '1'); render(); }
    if (b.dataset.rvdel && armed(b)) { await store.deleteReview(b.dataset.rvdel); toast('تم حذف التقييم'); render(); }
    if (b.id === 'seed') { await store.seedDemo(); toast('أضفنا بيانات تجريبية'); st.tab = 'overview'; render(); }
    if (b.id === 'wipe' && armed(b)) { await store.resetAll(); toast('تم مسح البيانات'); render(); }
    if (b.id === 'csv') exportCsv();
    if (b.id === 'saveSettings') {
      const patch = {};
      for (const el of $$('[data-s]')) patch[el.dataset.s] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Math.max(+el.min, Math.min(+el.max, Math.round(+el.value))) : el.value.trim();
      await store.saveSettings(patch);
      toast('تم حفظ الإعدادات');
    }
  } catch (err) { toast(err.message, 'bad'); }
});

$('#view').addEventListener('change', async (e) => {
  const row = e.target.closest('[data-item]');
  if (!row) return;
  const item = { id: row.dataset.item };
  for (const el of $$('[data-f]', row)) item[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.dataset.f === 'price' ? Math.max(0, +el.value || 0) : el.value.trim();
  try {
    const menu = await store.getMenu();
    await store.saveMenuItem({ ...menu.find((m) => m.id === item.id), ...item });
    row.querySelector('td').innerHTML = `<div style="width:48px;height:48px;border-radius:12px;background:var(--sunk);display:grid;place-items:center">${itemArt(item)}</div>`;
    toast('تم الحفظ');
  } catch (err) { toast(err.message, 'bad'); }
});

$('#view').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.target.id !== 'addItem') return;
  const name = $('#niName').value.trim(), price = +$('#niPrice').value;
  if (!name || !(price >= 0) || $('#niPrice').value === '') { toast('اكتب اسم الصنف وسعره', 'bad'); return; }
  const menu = await store.getMenu();
  try {
    await store.saveMenuItem({ id: `item-${Date.now().toString(36)}`, name, description: $('#niDesc').value.trim(), category: $('#niCat').value,
      price, art: $('#niArt').value, color: '#c9a27e', available: true, featured: false, sort: menu.length });
    toast('أضفنا الصنف للمنيو');
    render();
  } catch (err) { toast(err.message, 'bad'); }
});

let qTimer;
$('#view').addEventListener('input', (e) => {
  if (e.target.id !== 'cq') return;
  st.q = e.target.value;
  clearTimeout(qTimer);
  qTimer = setTimeout(async () => { await render(); const i = $('#cq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250);
});

function exportCsv() {
  const head = ['الاسم', 'الجوال', 'الزيارات', 'الأختام', 'المكافآت', 'أول زيارة', 'آخر زيارة'];
  const rows = customers.map((c) => [c.name, c.phone, c.visits, c.stamps, c.rewards, c.first_seen, c.last_seen]);
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '﻿' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `customers-${today()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

render();
setInterval(() => { if (st.tab === 'overview' && !document.hidden) render(); }, 30000);
