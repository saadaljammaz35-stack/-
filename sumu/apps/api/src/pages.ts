import type { Hono } from 'hono';
import { HEADERS } from './static.ts';

/**
 * صفحات تطلبها المتاجر وتنفتح بدون تطبيق: الخصوصية والشروط والدعم وحذف الحساب.
 * النص يصف اللي يصير فعلاً في الكود. أي تغيير في وش نحفظ لازم ينعكس هنا.
 */

interface Page {
  readonly path: string;
  readonly title: string;
  readonly body: (support: string) => string;
}

const UPDATED = '25 ديسمبر 2026';
const list = (...items: readonly string[]) =>
  `<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>`;

const PAGES: readonly Page[] = [
  {
    path: '/privacy',
    title: 'سياسة الخصوصية',
    body: (support) => `
<p>سُمُوّ لعبة محاكاة اقتصادية. كل الأموال والبنوك والوثائق داخلها افتراضية. هذي الصفحة توضح وش نحفظ عنك وليه، وكيف تمسحه.</p>
<h2>وش نحفظ</h2>
${list(
  '<b>حسابك:</b> اسم الدخول، وكلمة المرور ورمز الاستعادة بصيغة مشفّرة ما نقدر نقراها.',
  '<b>شخصيتك:</b> الاسم المستعار والصورة الرمزية والمدينة اللي تختارها داخل اللعبة.',
  '<b>أجهزتك:</b> اسم الجهاز ونوع نظامه ووقت آخر دخول، عشان تشوف أجهزتك وتخرّج أي واحد منها.',
  '<b>لعبك:</b> عملياتك ومشاركاتك وشركاتك وبقية نشاطك داخل اللعبة.',
  '<b>اللي تكتبه:</b> رسائلك ومنشوراتك وملاحظاتك، والصور اللي تختارها أنت. نشيل من الصور بيانات الموقع والجهاز قبل حفظها.',
)}
<h2>وش ما نحفظ</h2>
${list(
  'ما نطلب اسمك الحقيقي ولا رقم جوالك ولا هويتك ولا بطاقتك البنكية.',
  'ما نحفظ عنوان شبكتك في السجل. نستعمله لحظة الطلب بس لمنع محاولات الدخول المتكررة.',
  'ما نستعمل موقعك ولا جهات اتصالك ولا الميكروفون، وما فيه إعلانات ولا أدوات تتبع.',
)}
<h2>مين يشوفه</h2>
<p>بقية اللاعبين يشوفون اسمك المستعار ورقم لاعبك وصورتك ومدينتك، واللي تنشره أنت. تقدر تخفي نفسك من البحث من الإعدادات. رصيدك وعملياتك لك. فريق الإشراف يقدر يراجع الحسابات والمحتوى المبلّغ عنه لحماية اللاعبين، وكل اطلاع إداري حساس ينسجل. وما نبيع بياناتك لأحد.</p>
<h2>كم تبقى</h2>
<p>تبقى مدام حسابك مفتوح. إذا حذفته نمسح اسم الدخول وكلمة المرور ورمز الاستعادة والاسم المستعار والأجهزة والتنبيهات والملاحظات على طول. القيود المالية داخل اللعبة تبقى باسم «لاعب سابق» عشان ما تختل حسابات الطرف الثاني، وما تدل عليك. النسخ الاحتياطية تنمسح مع دورتها.</p>
<h2>حذف الحساب</h2>
<p>من التطبيق: الإعدادات، ثم «حذف الحساب». أو من <a href="/delete-account">صفحة حذف الحساب</a> بدون تطبيق.</p>
<h2>الأطفال</h2>
<p>اللعبة مو موجهة للأطفال تحت 13 سنة. إذا عرفنا إن حساباً لطفل تحت هالعمر حذفناه.</p>
<h2>تواصل</h2>
<p>${support}</p>`,
  },
  {
    path: '/terms',
    title: 'شروط الاستخدام',
    body: (support) => `
<h2>لعبة وليست خدمة مالية</h2>
<p>الأموال والأسهم والعقارات والبنوك والجوائز كلها افتراضية. ما لها قيمة حقيقية، وما تنباع بمال حقيقي، وما تنسحب. ما فيه شي داخل اللعبة يعتبر نصيحة استثمارية، والجهات اللي فيها خيالية.</p>
<h2>حسابك</h2>
${list(
  'حساب واحد لك، وأنت مسؤول عن كلمة المرور ورمز الاستعادة. إذا ضاعوا كلهم ما نقدر نرجع الحساب.',
  'ممنوع بيع الحسابات أو الأرصدة برا اللعبة.',
  'ممنوع استعمال برامج تلعب بدالك أو استغلال خطأ في اللعبة.',
)}
<h2>احترام اللاعبين</h2>
${list(
  'ممنوع السب والتهديد والتحرش والمحتوى المخالف وانتحال شخصية أحد.',
  'لا تنشر معلومات خاصة عنك أو عن غيرك.',
  'تقدر تحظر أي لاعب وتبلّغ عنه من داخل التطبيق، والبلاغات يراجعها فريق الإشراف.',
)}
<h2>المخالفات</h2>
<p>المخالفة ممكن توقف حسابك مؤقتاً أو نهائياً، ويوصلك السبب.</p>
<h2>التعديل على اللعبة</h2>
<p>نعدل الأسعار والقواعد والفعاليات عشان يبقى الاقتصاد متوازن. إذا صار خطأ منا أثر على رصيدك نصححه بقيد ظاهر في كشفك.</p>
<h2>العضوية والمشتريات</h2>
<p>أي شراء حقيقي، إذا انفتح، يصير عن طريق متجر جهازك وبسعره الظاهر قبل الدفع، ويتجدد ويتلغى من إعدادات المتجر، والاسترجاع حسب سياسته.</p>
<h2>تواصل</h2>
<p>${support}</p>`,
  },
  {
    path: '/support',
    title: 'الدعم',
    body: (support) => `
<p>${support}</p>
<h2>أسئلة تتكرر</h2>
<h3>نسيت كلمة المرور</h3>
<p>من شاشة الدخول اختر «نسيت كلمة المرور» واكتب رمز الاستعادة اللي طلع لك وقت التسجيل.</p>
<h3>حوالة ما وصلت أو انقطع النت وأنا أحوّل</h3>
<p>افتح سجل التحويلات. إذا العملية تمت بتلقى إيصالها ومرجعها، وإذا ما تمت فلوسك ما طلعت من حسابك.</p>
<h3>فيه لاعب يضايقني</h3>
<p>من صفحته اضغط «حظر»، وتقدر تبلّغ عنه من «المحاكم والبلاغات».</p>
<h3>أبي أحذف حسابي</h3>
<p><a href="/delete-account">من هنا</a>، أو من الإعدادات داخل التطبيق.</p>`,
  },
  {
    path: '/delete-account',
    title: 'حذف حساب سُمُوّ',
    body: (support) => `
<p>الحذف نهائي وفوري. نمسح اسم الدخول وكلمة المرور ورمز الاستعادة والاسم المستعار والأجهزة والتنبيهات والملاحظات. ممتلكاتك داخل اللعبة ترجع للسوق وعقودك تنتهي.</p>
<p>القيود المالية داخل اللعبة تبقى باسم «لاعب سابق» بدون أي شي يدل عليك.</p>
<form id="delete">
  <label for="username">اسم الدخول</label>
  <input id="username" name="username" dir="ltr" autocomplete="username" autocapitalize="none" spellcheck="false" required>
  <label for="password">كلمة المرور</label>
  <input id="password" name="password" type="password" dir="ltr" autocomplete="current-password" required>
  <label class="check"><input id="sure" name="sure" type="checkbox" required> فاهم إن الحذف ما يرجع</label>
  <button type="submit">احذف حسابي</button>
  <p id="result" role="status"></p>
</form>
<noscript><p>الصفحة تحتاج JavaScript. تقدر تحذف من الإعدادات داخل التطبيق أو تتواصل معنا.</p></noscript>
<p>${support}</p>
<script src="/pages/delete-account.js" defer></script>`,
  },
];

const CSS = `
:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:#FCFBF9;color:#24403A;font:17px/1.8 system-ui,'Segoe UI',Tahoma,sans-serif}
main{max-width:680px;margin:0 auto;padding:32px 20px 64px}
header{border-bottom:1px solid #E7E1D6;padding-bottom:16px;margin-bottom:24px}
.name{color:#075247;font-weight:700;font-size:22px}
h1{font-size:28px;line-height:1.4;margin:8px 0 0;color:#0D2F29}
h2{font-size:20px;margin:28px 0 6px;color:#0D2F29}
h3{font-size:17px;margin:18px 0 2px;color:#0D2F29}
ul{padding-inline-start:22px;margin:6px 0}
a{color:#0B6B53}
nav{margin-top:40px;border-top:1px solid #E7E1D6;padding-top:16px;display:flex;flex-wrap:wrap;gap:8px 20px}
form{background:#fff;border:1px solid #E7E1D6;border-radius:16px;padding:20px;margin:20px 0;display:grid;gap:8px}
input:not([type=checkbox]){font:inherit;padding:10px 12px;border:1px solid #8A9995;border-radius:10px;width:100%}
.check{display:flex;gap:10px;align-items:center;margin:8px 0}
.check input{width:22px;height:22px}
button{font:inherit;font-weight:700;color:#fff;background:#A32D3C;border:0;border-radius:12px;padding:12px;cursor:pointer}
button:disabled{opacity:.6}
:focus-visible{outline:3px solid #C08327;outline-offset:2px}
#result:empty{display:none}
`;

/** يدخل بالحساب ثم يحذفه بنفس خدمات التطبيق، فتمشي عليه نفس حدود المحاولات. */
const SCRIPT = `
const form = document.getElementById('delete');
const result = document.getElementById('result');
const send = async (path, body, token) => {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message ?? 'ما ضبط الطلب. جرّب بعد شوي');
  return data;
};
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  const password = form.password.value;
  button.disabled = true;
  result.textContent = 'لحظة…';
  try {
    const { token } = await send('/v1/auth/login', {
      username: form.username.value.trim().toLowerCase(),
      password,
      device: { name: 'صفحة حذف الحساب', platform: 'web' },
    });
    await send('/v1/auth/delete-account', { password, confirm: 'احذف حسابي' }, token);
    form.reset();
    result.textContent = 'انحذف حسابك نهائياً.';
  } catch (error) {
    result.textContent = error.message;
    button.disabled = false;
  }
});
`;

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (char) => `&#${String(char.charCodeAt(0))};`);

export function servePages(app: Hono, supportEmail: string | undefined): void {
  const support =
    supportEmail === undefined
      ? 'تواصل معنا من صفحة اللعبة في المتجر.'
      : `راسلنا على <a dir="ltr" href="mailto:${escape(supportEmail)}">${escape(supportEmail)}</a>`;
  const send = (body: string, type: string) =>
    new Response(body, {
      headers: {
        ...HEADERS,
        'content-type': `${type}; charset=utf-8`,
        'cache-control': 'no-cache',
      },
    });
  for (const { path, title, body } of PAGES) {
    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | سُمُوّ</title>
<link rel="stylesheet" href="/pages/style.css">
</head>
<body><main>
<header><div class="name">سُمُوّ | SUMU</div><h1>${title}</h1></header>
${body(support)}
<nav aria-label="صفحات سُمُوّ">${PAGES.filter((other) => other.path !== path)
      .map((other) => `<a href="${other.path}">${other.title}</a>`)
      .join('')}</nav>
<p><small>آخر تحديث ${UPDATED}</small></p>
</main></body></html>`;
    app.get(path, () => send(html, 'text/html'));
  }
  app.get('/pages/style.css', () => send(CSS, 'text/css'));
  app.get('/pages/delete-account.js', () => send(SCRIPT, 'text/javascript'));
}
