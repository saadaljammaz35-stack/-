import { CONFIG } from './config.js';
import { storeReady, normPhone } from './store.js';
import { $, esc, num, clock, mmss, maskPhone, people, toast, applyBrand, beep, unlockAudio } from './ui.js';
import { storefront } from './art.js';

applyBrand();
$('#bg').innerHTML = storefront();

const key = `cafe:${CONFIG.storageKey}:ticket`;
let id = new URLSearchParams(location.search).get('id');
try { id = id || JSON.parse(localStorage.getItem(key)); } catch { /* لا شيء */ }

const store = await storeReady;
let t = null, skew = 0, lastStatus = null, timer = null;
const baseTitle = document.title;

function notify() {
  beep(4);
  try { navigator.vibrate?.([300, 150, 300, 150, 300]); } catch { /* لا شيء */ }
  try {
    if (window.Notification?.permission === 'granted') new Notification(`حان دورك ${t.code}`, { body: `تفضل للكاشير خلال ${t.grace_minutes} دقائق` });
  } catch { /* لا شيء */ }
  let on = false;
  clearInterval(notify.flash);
  notify.flash = setInterval(() => { document.title = (on = !on) ? `حان دورك! ${t.code}` : baseTitle; }, 1000);
}

function render() {
  const card = $('#card');
  if (!t) {
    card.innerHTML = `<div class="tk done"><p class="say">ما لقينا رقم الانتظار</p><small>يمكن انتهى اليوم أو الرابط غير صحيح.</small>
      <a class="btn" style="background:#fff;color:var(--coffee);border-color:#fff" href="index.html#queue">خذ رقم جديد</a></div>`;
    $('#actions').hidden = true;
    return;
  }
  const head = `<span class="logo">${esc(CONFIG.name)}</span><small>رقمك في اللاين</small><div class="code">${esc(t.code)}</div>`;
  const who = `<div class="who"><b>${esc(t.name)}</b><br><span dir="ltr">${esc(maskPhone(t.phone))}</span> · ${people(t.party)}</div>`;
  const active = ['waiting', 'called'].includes(t.status);
  $('#actions').hidden = !active;
  clearInterval(timer);
  if (t.status !== 'called') { clearInterval(notify.flash); document.title = baseTitle; }

  if (t.status === 'waiting') {
    const est = t.ahead * t.minutes_per_party;
    card.innerHTML = `<div class="tk">${head}<span class="badge">في الانتظار</span>${who}
      ${t.ahead ? `<div><small>أمامك</small><div class="count">${num(t.ahead)}</div><small>الانتظار المتوقع ~${num(est)} دقيقة</small></div>`
        : '<p class="say">لا يوجد أحد أمامك</p><small>جهّز نفسك، بنناديك بأي لحظة</small>'}
      <small>أخذت الرقم الساعة ${clock(t.created_at)}</small></div>`;
  } else if (t.status === 'called') {
    const end = Date.parse(t.called_at) + t.grace_minutes * 60000;
    card.innerHTML = `<div class="tk called">${head}<span class="badge">حان دورك</span>
      <p class="say">تفضل للكاشير الحين</p>${who}
      <div><small>باقي على انتهاء المهلة</small><div class="count" id="left" dir="ltr"></div></div>
      <small>إذا ما حضرت خلال المهلة يلغى الدور تلقائيًا</small></div>`;
    const tick = () => {
      const left = end - (Date.now() + skew);
      const el = $('#left');
      if (el) el.textContent = mmss(left);
      if (left <= 0) { clearInterval(timer); load(); }
    };
    tick();
    timer = setInterval(tick, 1000);
  } else if (t.status === 'expired') {
    card.innerHTML = `<div class="tk bad"><span class="logo">${esc(CONFIG.name)}</span>
      <p class="say">انتهت مهلة الانتظار لتأخرك عن الحضور</p>
      <small>تم إلغاء دورك <span dir="ltr">${esc(t.code)}</span> تلقائيًا. يمكنك إعادة الحجز من جديد.</small>
      <a class="btn" style="background:#fff;color:#b0412a;border-color:#fff" href="index.html#queue">إعادة الحجز</a></div>`;
  } else if (t.status === 'cancelled') {
    card.innerHTML = `<div class="tk bad"><span class="logo">${esc(CONFIG.name)}</span>
      <p class="say">تم إلغاء دورك <span dir="ltr">${esc(t.code)}</span></p>
      <a class="btn" style="background:#fff;color:#b0412a;border-color:#fff" href="index.html#queue">خذ رقم جديد</a></div>`;
  } else {
    card.innerHTML = `<div class="tk done">${head}<span class="badge">حيّاك الله</span>
      <p class="say">استمتع بوقتك عندنا</p><small>لا تنسى تقيّم تجربتك</small>
      <a class="btn" style="background:#fff;color:var(--coffee);border-color:#fff" href="index.html#reviews">قيّم تجربتك</a></div>`;
  }
  if (lastStatus && lastStatus !== 'called' && t.status === 'called') notify();
  lastStatus = t.status;
}

async function load() {
  if (!id) { t = null; render(); return; }
  try {
    t = await store.getTicket(id);
    if (t?.server_now) skew = Date.parse(t.server_now) - Date.now();
    if (t && lastStatus === null && t.status === 'called') lastStatus = 'waiting';
    render();
  } catch (err) {
    console.error(err);
  }
}

await load();
setInterval(load, store.mode === 'local' ? 5000 : 4000);
store.onChange?.((tbl) => { if (tbl === 'queue' || tbl === 'settings') load(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });

$('#alertBtn').addEventListener('click', async () => {
  unlockAudio();
  beep(1);
  try { if (window.Notification && Notification.permission === 'default') await Notification.requestPermission(); } catch { /* لا شيء */ }
  $('#alertBtn').textContent = 'التنبيه مفعّل';
  $('#alertBtn').disabled = true;
});
$('#cancelBtn').addEventListener('click', () => { $('#cancelConfirm').hidden = false; $('#cancelYes').focus(); });
$('#cancelNo').addEventListener('click', () => { $('#cancelConfirm').hidden = true; });
$('#cancelYes').addEventListener('click', async () => {
  try { await store.cancelTicket(id); $('#cancelConfirm').hidden = true; toast('تم إلغاء دورك'); load(); }
  catch (err) { toast(err.message, 'bad'); }
});

$('#findForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#findErr').textContent = '';
  try {
    const found = await store.findTicket(normPhone($('#findPhone').value));
    if (!found) { $('#findErr').textContent = 'ما لقينا رقم انتظار اليوم بهذا الجوال'; return; }
    id = found;
    try { localStorage.setItem(key, JSON.stringify(id)); } catch { /* لا شيء */ }
    history.replaceState(null, '', `?id=${encodeURIComponent(id)}`);
    lastStatus = null;
    load();
  } catch (err) { $('#findErr').textContent = err.message; }
});
