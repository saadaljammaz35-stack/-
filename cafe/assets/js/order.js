import { CONFIG } from './config.js';
import { storeReady } from './store.js';
import { $, esc, num, money, clock, hm12, applyBrand, beep } from './ui.js';
import { storefront } from './art.js';

applyBrand();
$('#bg').innerHTML = storefront();

let id = new URLSearchParams(location.search).get('id');
try { id = id || JSON.parse(localStorage.getItem(`cafe:${CONFIG.storageKey}:lastOrder`)); } catch { /* لا شيء */ }

const store = await storeReady;
const steps = [['new', 'استلمنا طلبك'], ['preparing', 'جاري التحضير'], ['ready', 'جاهز للاستلام'], ['done', 'تم الاستلام']];
let last = null;

async function load() {
  let o = null;
  try { o = id ? await store.getOrder(id) : null; } catch (err) { console.error(err); return; }
  if (!o) { $('#out').innerHTML = '<p>ما لقينا الطلب. تأكد من الرابط.</p>'; return; }
  const idx = steps.findIndex(([s]) => s === o.status);
  const cancelled = o.status === 'cancelled';
  $('#out').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <div><small>رقم الطلب</small><div style="font:800 44px/1 var(--font)" dir="ltr">${esc(o.code)}</div></div>
      <span class="badge ${cancelled ? 'bad' : o.status === 'ready' ? 'ok' : ''} dot">${cancelled ? 'ملغي' : steps[idx][1]}</span>
    </div>
    ${cancelled ? '<p style="margin-top:14px">تم إلغاء الطلب. إذا عندك سؤال كلّمنا.</p>' : `<ol class="track">${steps.map(([, label], i) =>
      `<li class="${i <= idx ? 'on' : ''} ${i === idx ? 'now' : ''}">${label}</li>`).join('')}</ol>`}
    ${o.status === 'ready' ? '<p class="badge ok" style="margin:6px 0 12px;font-size:15px">طلبك جاهز! استلمه من الكاشير برقم الطلب</p>' : ''}
    <hr style="border:0;border-top:1px solid var(--line);margin:16px 0">
    <ul style="list-style:none;padding:0;margin:0;display:grid;gap:6px">${o.items.map((l) =>
      `<li style="display:flex;justify-content:space-between;gap:8px"><span>${esc(l.name)} × ${num(l.qty)}</span><span>${money(l.price * l.qty)}</span></li>`).join('')}</ul>
    <div class="total" style="margin-top:12px"><span>الإجمالي</span><span>${money(o.total)}</span></div>
    <p class="muted" style="margin:10px 0 0;font-size:14px">${esc(o.name)} · طلبت الساعة ${clock(o.created_at)} · الاستلام ${o.pickup === 'asap' ? 'بأسرع وقت' : hm12(o.pickup)}</p>`;
  if (last && last !== 'ready' && o.status === 'ready') { beep(3); try { navigator.vibrate?.([200, 100, 200]); } catch { /* لا شيء */ } }
  last = o.status;
}

await load();
setInterval(load, 5000);
store.onChange?.((t) => { if (t === 'orders') load(); });
