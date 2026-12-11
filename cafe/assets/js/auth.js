// بوابة الدخول المشتركة بين لوحة الموظف ولوحة الإدارة
import { CONFIG } from './config.js';
import { $, busy, modeBadge } from './ui.js';

export async function gate(store, need) {
  $('#mode').innerHTML = modeBadge(store);
  const allowed = (s) => s && (need === 'staff' ? ['staff', 'admin'].includes(s.role) : s.role === 'admin');
  let s = await store.session();
  if (!allowed(s)) {
    const local = store.mode === 'local';
    $('#login').hidden = false;
    $('#emailWrap').hidden = local;
    $('#demoHint').hidden = !local;
    $('#pwLabel').textContent = local ? 'رمز الدخول' : 'كلمة المرور';
    if (local) { $('#password').setAttribute('inputmode', 'numeric'); $('#password').autocomplete = 'off'; }
    if (s && !allowed(s)) $('#loginErr').textContent = 'حسابك صلاحيته موظف فقط، ادخل بحساب الإدارة';
    (local ? $('#password') : $('#email')).focus();
    s = await new Promise((resolve) => {
      $('#loginForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('#loginBtn');
        busy(btn, true);
        $('#loginErr').textContent = '';
        try {
          const r = await store.signIn($('#email').value, $('#password').value);
          if (!allowed(r)) { await store.signOut(); throw new Error('هذه اللوحة للإدارة فقط'); }
          resolve(r);
        } catch (err) {
          $('#loginErr').textContent = err.message;
          busy(btn, false);
        }
      });
    });
    $('#login').hidden = true;
  }
  $('#app').hidden = false;
  $('#logout').hidden = false;
  $('#logout').addEventListener('click', async () => { await store.signOut(); location.reload(); });
  if ($('#toAdmin')) $('#toAdmin').hidden = s.role !== 'admin';
  document.title = `${document.title} — ${CONFIG.name}`;
  return s;
}
