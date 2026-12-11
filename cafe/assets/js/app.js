import { CONFIG } from './config.js';
import { storeReady, today, addDays, nowHM, bookingSlots, normPhone, isPhone } from './store.js';
import { $, $$, esc, num, money, people, hm12, dayName, weekday, dayMonth, toast, applyBrand, openState, busy } from './ui.js';
import { storefront, itemArt } from './art.js';

const mem = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(`cafe:${CONFIG.storageKey}:${k}`)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`cafe:${CONFIG.storageKey}:${k}`, JSON.stringify(v)); } catch { /* لا شيء */ } },
};
const me = mem.get('me', { name: '', phone: '' });
const remember = (name, phone) => { me.name = name; me.phone = phone; mem.set('me', me); };

let store, settings, menu = [], cat = 'all';
let cart = mem.get('cart', {});

// ── ثابت ──
applyBrand();
$('#heroArt').innerHTML = storefront();
$('#callBtn').href = `tel:${CONFIG.phone}`;
$('#waBtn').href = `https://wa.me/${CONFIG.whatsapp}`;
$('#goalText').textContent = num(CONFIG.loyaltyGoal);

function renderOpen() {
  const s = openState();
  $('#openDot').classList.toggle('off', !s.open);
  $('#openText').textContent = s.open ? `مفتوح الآن حتى ${hm12(s.closes)}` : `مغلق الآن${s.opens ? `، نفتح ${hm12(s.opens)}` : ''}`;
  const wd = new Date(new Date().toLocaleString('en-US', { timeZone: CONFIG.timezone })).getDay();
  const h = CONFIG.hours.find((x) => x.day === wd);
  $('#factHours').textContent = h ? `${hm12(h.open)} – ${hm12(h.close)}` : 'مغلق';
  const days = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  $('#hoursTable').innerHTML = [6, 0, 1, 2, 3, 4, 5].map((d) => {
    const x = CONFIG.hours.find((y) => y.day === d);
    return `<tr class="${d === wd ? 'today' : ''}"><td>${days[d]}</td><td>${x ? `${hm12(x.open)} – ${hm12(x.close)}` : 'مغلق'}</td></tr>`;
  }).join('');
}
renderOpen();
setInterval(renderOpen, 60000);

// ── المنيو والسلة ──
const inCart = () => Object.entries(cart).filter(([id, q]) => q > 0 && menu.some((m) => m.id === id && m.available !== false));
const saveCart = () => { mem.set('cart', cart); renderCartCount(); };
function renderCartCount() {
  const n = inCart().reduce((s, [, q]) => s + q, 0);
  $('#cartCount').textContent = num(n);
}

function stepperHTML(id, q) {
  return `<div class="stepper" data-id="${esc(id)}"><button type="button" data-d="-1" aria-label="إنقاص">−</button><output>${num(q)}</output><button type="button" data-d="1" aria-label="زيادة">+</button></div>`;
}

function renderCats() {
  const tabs = [['all', 'الكل'], ['featured', 'المميز'], ...CONFIG.categories.map((c) => [c.id, c.name])];
  $('#cats').innerHTML = tabs.map(([id, name]) =>
    `<button type="button" class="chip" role="tab" data-cat="${id}" aria-pressed="${cat === id}" aria-selected="${cat === id}">${esc(name)}</button>`).join('');
}

function renderMenu() {
  const list = menu.filter((m) => cat === 'all' || (cat === 'featured' ? m.featured : m.category === cat));
  $('#items').innerHTML = list.length ? list.map((m) => {
    const q = cart[m.id] || 0;
    const off = m.available === false;
    return `<article class="item${off ? ' off' : ''}">
      <div class="art">${m.featured ? '<span class="badge">مميز</span>' : ''}${itemArt(m)}</div>
      <div><h3>${esc(m.name)}</h3><p>${esc(m.description)}</p></div>
      <div class="buy"><span class="price">${money(m.price)}</span>
        ${off ? '<span class="badge bad">نفد</span>' : q ? stepperHTML(m.id, q) : `<button type="button" class="btn sm primary" data-add="${esc(m.id)}">أضف</button>`}
      </div></article>`;
  }).join('') : '<p class="empty">ما فيه أصناف في هذا القسم حاليًا</p>';
}

function changeQty(id, d) {
  cart[id] = Math.max(0, Math.min(20, (cart[id] || 0) + d));
  if (!cart[id]) delete cart[id];
  saveCart();
  renderMenu();
  if ($('#cart').classList.contains('open')) renderCart();
}

$('#cats').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cat]');
  if (!b) return;
  cat = b.dataset.cat;
  renderCats();
  renderMenu();
});
document.addEventListener('click', (e) => {
  const add = e.target.closest('[data-add]');
  if (add) { changeQty(add.dataset.add, 1); toast('تمت الإضافة للسلة'); return; }
  const st = e.target.closest('.stepper[data-id] button');
  if (st) changeQty(st.parentElement.dataset.id, +st.dataset.d);
});

// درج السلة
const openCart = () => {
  renderCart();
  $('#cart').classList.add('open');
  $('#cart').setAttribute('aria-hidden', 'false');
  $('#scrim').hidden = false;
  $('#cartClose').focus();
};
const closeCart = () => {
  $('#cart').classList.remove('open');
  $('#cart').setAttribute('aria-hidden', 'true');
  $('#scrim').hidden = true;
};
$('#cartBtn').addEventListener('click', openCart);
$('#cartClose').addEventListener('click', closeCart);
$('#scrim').addEventListener('click', closeCart);
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCart(); });

function pickupOptions() {
  const [h, m] = nowHM().split(':').map(Number);
  let t = h * 60 + m + settings.prep_minutes + 10;
  t = Math.ceil(t / 15) * 15;
  const out = [];
  for (let i = 0; i < 8; i++) {
    const v = (t + i * 15) % 1440;
    out.push(`${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`);
  }
  return out;
}

function renderCart() {
  const lines = inCart();
  const body = $('#cartBody'), foot = $('#cartFoot');
  if (!lines.length) {
    body.innerHTML = '<div class="empty">سلتك فاضية. اختر من المنيو وارجع هنا.</div>';
    foot.innerHTML = '<a class="btn primary block" href="#menu" id="toMenu">تصفح المنيو</a>';
    $('#toMenu').addEventListener('click', closeCart);
    return;
  }
  const total = lines.reduce((s, [id, q]) => s + menu.find((m) => m.id === id).price * q, 0);
  body.innerHTML = lines.map(([id, q]) => {
    const m = menu.find((x) => x.id === id);
    return `<div class="line"><div class="art">${itemArt(m)}</div><div><b>${esc(m.name)}</b><br><small>${money(m.price * q)}</small></div>${stepperHTML(id, q)}</div>`;
  }).join('') + `
    <form class="form" id="checkout" novalidate>
      <div class="row">
        <label>الاسم<input id="coName" autocomplete="name" maxlength="40" value="${esc(me.name)}"></label>
        <label>رقم الجوال<input id="coPhone" type="tel" inputmode="tel" placeholder="05XXXXXXXX" value="${esc(me.phone)}"></label>
      </div>
      <label>وقت الاستلام<select id="coPickup">
        <option value="asap">بأسرع وقت (حوالي ${num(settings.prep_minutes)} دقائق)</option>
        ${pickupOptions().map((t) => `<option value="${t}">${hm12(t)}</option>`).join('')}
      </select></label>
      <label>ملاحظة (اختياري)<input id="coNote" maxlength="200" placeholder="مثال: حليب شوفان، بدون سكر"></label>
      <p class="err" id="coErr" role="alert"></p>
    </form>`;
  foot.innerHTML = `<div class="total"><span>الإجمالي</span><span>${money(total)}</span></div>
    <small>الدفع عند الاستلام من الكاشير</small>
    <button class="btn primary block" id="coBtn" form="checkout">إرسال الطلب</button>`;
  $('#checkout').addEventListener('submit', submitOrder);
}

async function submitOrder(e) {
  e.preventDefault();
  const btn = $('#coBtn');
  const name = $('#coName').value, phone = normPhone($('#coPhone').value);
  busy(btn, true);
  $('#coErr').textContent = '';
  try {
    const items = inCart().map(([id, qty]) => ({ id, qty }));
    const r = await store.placeOrder({ name, phone, items, pickup: $('#coPickup').value, note: $('#coNote').value });
    remember(name.trim(), phone);
    cart = {};
    saveCart();
    renderMenu();
    mem.set('lastOrder', r.id);
    $('#cartBody').innerHTML = `<div class="done-card card">
      <span class="badge ok dot">وصلنا طلبك</span>
      <span class="code">${esc(r.code)}</span>
      <p>نبدأ تحضيره الآن. تابع حالته من صفحة الطلب، واستلمه من الكاشير برقم الطلب.</p>
      <a class="btn primary" href="order.html?id=${encodeURIComponent(r.id)}">تابع طلبك</a></div>`;
    $('#cartFoot').innerHTML = '';
  } catch (err) {
    $('#coErr').textContent = err.message;
    busy(btn, false);
  }
}

// ── الحجز ──
const book = { day: today(), time: null, party: 2, area: 'indoor' };
async function renderBooking() {
  const days = Array.from({ length: CONFIG.booking.daysAhead + 1 }, (_, i) => addDays(today(), i));
  $('#bookDays').innerHTML = days.map((d, i) => {
    const label = i === 0 ? 'اليوم' : i === 1 ? 'بكرة' : weekday(d);
    return `<button type="button" class="chip" data-day="${d}" aria-pressed="${book.day === d}">${label}<small>${dayMonth(d)}</small></button>`;
  }).join('');
  let taken = {};
  try { taken = await store.slotAvailability(book.day); } catch { /* نعرض كل المواعيد */ }
  const now = nowHM();
  const slots = bookingSlots().filter((t) => book.day > today() || t > now);
  if (book.time && !slots.includes(book.time)) book.time = null;
  $('#bookTimes').innerHTML = slots.length ? slots.map((t) => {
    const full = (taken[t] ?? 0) >= settings.slot_capacity;
    return `<button type="button" class="chip" data-time="${t}" aria-pressed="${book.time === t}" ${full ? 'disabled title="مكتمل"' : ''}>${hm12(t)}</button>`;
  }).join('') : '<p class="muted">انتهت مواعيد اليوم، اختر يوم ثاني.</p>';
}
$('#bookDays').addEventListener('click', (e) => {
  const b = e.target.closest('[data-day]');
  if (b) { book.day = b.dataset.day; renderBooking(); }
});
$('#bookTimes').addEventListener('click', (e) => {
  const b = e.target.closest('[data-time]');
  if (!b) return;
  book.time = b.dataset.time;
  $$('#bookTimes .chip').forEach((c) => c.setAttribute('aria-pressed', c === b));
});
$('#bookArea').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]');
  if (!b) return;
  book.area = b.dataset.v;
  $$('#bookArea .chip').forEach((c) => c.setAttribute('aria-pressed', c === b));
});
function wireStepper(out, key, obj, max) {
  out.parentElement.addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]');
    if (!b) return;
    obj[key] = Math.max(1, Math.min(max, obj[key] + +b.dataset.step));
    out.textContent = num(obj[key]);
  });
}
wireStepper($('#bookParty'), 'party', book, CONFIG.booking.maxParty);

$('#bookForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#bookBtn');
  $('#bookErr').textContent = '';
  if (!book.time) { $('#bookErr').textContent = 'اختر وقت الحجز'; return; }
  busy(btn, true);
  try {
    const name = $('#bookName').value, phone = normPhone($('#bookPhone').value);
    const r = await store.createBooking({ ...book, name, phone, note: $('#bookNote').value });
    remember(name.trim(), phone);
    $('#bookForm').hidden = true;
    const area = { indoor: 'جلسة داخلية', outdoor: 'جلسة خارجية', any: 'أي جلسة' }[book.area];
    $('#bookDone').hidden = false;
    $('#bookDone').innerHTML = `<span class="badge ok dot">تم تأكيد حجزك</span>
      <span class="code">${esc(r.code)}</span>
      <p><b>${esc(dayName(book.day))}</b> الساعة <b>${hm12(book.time)}</b><br>${people(book.party)} · ${area}</p>
      <small>أظهر رقم الحجز للموظف عند وصولك. نمسك الطاولة ١٥ دقيقة.</small>
      <button class="btn ghost" type="button" id="bookAgain">حجز جديد</button>`;
    $('#bookAgain').addEventListener('click', () => {
      $('#bookDone').hidden = true; $('#bookForm').hidden = false; book.time = null; renderBooking();
    });
  } catch (err) {
    $('#bookErr').textContent = err.message;
  }
  busy(btn, false);
});

// ── الانتظار ──
const q = { party: 2 };
wireStepper($('#qParty'), 'party', q, 20);

async function renderQueue() {
  try {
    const s = await store.queueStatus();
    $('#qWaiting').textContent = num(s.waiting);
    $('#factWaiting').textContent = !s.open ? 'مقفل' : s.waiting ? `${num(s.waiting)} ${s.waiting === 1 ? 'مجموعة' : s.waiting <= 10 ? 'مجموعات' : 'مجموعة'}` : 'بدون انتظار';
    $('#qEst').textContent = s.waiting ? `~${num(s.est_minutes)} دقيقة` : 'بدون انتظار';
    $('#qClosed').hidden = s.open;
    $('#qBtn').disabled = !s.open;
  } catch { /* نحاول لاحقًا */ }
}

$('#queueForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#qBtn');
  $('#qErr').textContent = '';
  busy(btn, true);
  try {
    const name = $('#qName').value, phone = normPhone($('#qPhone').value);
    const r = await store.joinQueue({ name, phone, party: q.party });
    remember(name.trim(), phone);
    mem.set('ticket', r.id);
    location.href = `ticket.html?id=${encodeURIComponent(r.id)}`;
  } catch (err) {
    $('#qErr').textContent = err.message;
    busy(btn, false);
  }
});

$('#findForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#findErr').textContent = '';
  try {
    const id = await store.findTicket($('#findPhone').value);
    if (!id) { $('#findErr').textContent = 'ما لقينا رقم انتظار اليوم بهذا الجوال'; return; }
    mem.set('ticket', id);
    location.href = `ticket.html?id=${encodeURIComponent(id)}`;
  } catch (err) { $('#findErr').textContent = err.message; }
});

// ── النقاط ──
const cupSvg = '<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M8 14h22c0 10-3 18-11 18S8 24 8 14z" fill="currentColor"/><path d="M30 17c5 0 5 8 0 8" stroke="currentColor" stroke-width="3" fill="none"/></svg>';
$('#pointsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#pErr').textContent = '';
  const phone = normPhone($('#pPhone').value);
  if (!isPhone(phone)) { $('#pErr').textContent = 'اكتب رقم الجوال بهذا الشكل 05XXXXXXXX'; return; }
  try {
    const l = await store.getLoyalty(phone);
    if (!l) {
      $('#pOut').innerHTML = '<p class="empty" style="margin-top:16px">ما عندك أختام للحين. أول طلب مكتمل يفتح بطاقتك تلقائيًا.</p>';
      return;
    }
    const goal = l.goal || CONFIG.loyaltyGoal;
    $('#pOut').innerHTML = `<div style="margin-top:18px">
      <p style="margin:0"><b>هلا ${esc(l.name)}</b> — معك <b>${num(l.stamps)}</b> من ${num(goal)} أختام</p>
      <div class="cups">${Array.from({ length: goal }, (_, i) => `<span class="${i < l.stamps ? 'on' : ''}" style="color:var(--sage)">${cupSvg}</span>`).join('')}</div>
      <div class="meter"><i style="width:${(l.stamps / goal) * 100}%"></i></div>
      ${l.rewards ? `<p style="margin-top:14px"><span class="badge ok">عندك ${num(l.rewards)} مشروب مجاني، قوله للكاشير</span></p>` : `<p class="muted" style="margin-top:10px">باقي ${num(goal - l.stamps)} على مشروبك المجاني</p>`}
    </div>`;
  } catch (err) { $('#pErr').textContent = err.message; }
});

// ── الآراء ──
async function renderReviews() {
  let list = [];
  try { list = await store.listReviews(); } catch { /* لا شيء */ }
  const avg = list.length ? list.reduce((s, r) => s + r.rating, 0) / list.length : 0;
  $('#rvScore').innerHTML = list.length
    ? `<div class="score">${num(Math.round(avg * 10) / 10)}</div><div class="stars" aria-label="${avg.toFixed(1)} من ٥">${'★'.repeat(Math.round(avg))}${'☆'.repeat(5 - Math.round(avg))}</div><p class="muted">من ${num(list.length)} تقييم</p>`
    : '<p class="muted">ما فيه تقييمات للحين.</p>';
  $('#rvList').innerHTML = list.length ? list.slice(0, 12).map((r) => `<article class="rv">
      <header><b>${esc(r.name)}</b><span class="stars" aria-label="${r.rating} من ٥">${'★'.repeat(r.rating)}</span></header>
      ${r.comment ? `<p>${esc(r.comment)}</p>` : ''}</article>`).join('')
    : '<div class="empty">كن أول من يقيّم تجربته عندنا</div>';
}
$('#rvForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#rvErr').textContent = '';
  const rating = +($('input[name=rate]:checked')?.value ?? 0);
  try {
    await store.addReview({ name: $('#rvName').value, rating, comment: $('#rvText').value });
    e.target.reset();
    toast('شكرًا لك! وصلنا تقييمك');
    renderReviews();
  } catch (err) { $('#rvErr').textContent = err.message; }
});

// ── التشغيل ──
for (const id of ['bookName', 'qName', 'rvName']) $('#' + id).value = me.name;
for (const id of ['bookPhone', 'qPhone', 'findPhone', 'pPhone']) $('#' + id).value = me.phone;

try {
  store = await storeReady;
  settings = await store.getSettings();
  menu = (await store.getMenu());
  if (settings.notice) { $('#notice').textContent = settings.notice; $('#notice').hidden = false; }
  $('#factPrep').textContent = `~${num(settings.prep_minutes)} دقائق`;
  $('#graceText').textContent = `${num(settings.grace_minutes)} دقائق`;
  renderCats();
  renderMenu();
  renderCartCount();
  renderBooking();
  renderQueue();
  renderReviews();
  setInterval(renderQueue, 20000);
  store.onChange?.((t) => { if (t === 'queue' || t === 'settings') renderQueue(); if (t === 'menu') store.getMenu().then((m) => { menu = m; renderMenu(); }); });
  const t = mem.get('ticket', null);
  if (t) {
    const tk = await store.getTicket(t).catch(() => null);
    if (tk && ['waiting', 'called'].includes(tk.status)) {
      const n = $('#notice');
      n.hidden = false;
      n.innerHTML = `عندك رقم انتظار <b dir="ltr">${esc(tk.code)}</b> — <a href="ticket.html?id=${encodeURIComponent(t)}" style="color:#fff">افتح بطاقتك</a>`;
    }
  }
} catch (err) {
  console.error(err);
  toast('تعذر تحميل البيانات، حدّث الصفحة', 'bad');
}
