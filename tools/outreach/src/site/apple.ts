import type { Brief } from './brief.ts';
import {
  cityFrom,
  COPY,
  ICON,
  mix,
  monogram,
  palette,
  SERVICE_ICONS,
  shortHours,
  SOCIAL_LABEL,
  type Palette,
} from './template.ts';
import { escapeHtml as e, safeHref, telHref, truncate } from '../util.ts';

/**
 * The Apple-style redesign: system type (SF Pro / SF Arabic on Apple devices,
 * Inter / IBM Plex Sans Arabic elsewhere), large centred headlines, generous
 * white space, a translucent navigation bar, a bento grid of services, a dark
 * statement section, a swipeable gallery and iOS-style grouped lists.
 *
 * Motion follows Apple's rules: buttons answer on press, sections settle in
 * with a critically damped curve (no overshoot), nothing in the first screen
 * waits on an animation, and reduced-motion / reduced-transparency are honoured.
 */
export function renderApple(b: Brief): string {
  const t = COPY[b.lang];
  const x = EXTRA[b.lang];
  const rtl = b.dir === 'rtl';
  const city = cityFrom(b.address);
  const c = palette(b.brand);
  const heroImg = b.images[0];
  const bentoImg = b.images[1];
  const gallery = b.images.slice(bentoImg ? 2 : 1, 10);
  const tagline = b.tagline && b.tagline !== b.name ? b.tagline : undefined;
  const lead = b.description ?? t.defaultLead;
  const aboutText = b.about ?? t.aboutFallback(b.name, city);
  const phone = b.phone ? telHref(b.phone) : undefined;
  const directions = safeHref(b.mapsUrl);
  const whatsapp = safeHref(b.whatsapp);
  const email = b.email ? `mailto:${b.email}` : undefined;
  const mapQuery = encodeURIComponent([b.name, b.address].filter(Boolean).join(' '));
  const eyebrow = [b.category, city].filter(Boolean).join(' · ');
  const chevron = rtl ? '‹' : '›';
  const mark = monogram(b.name);

  const primary = phone
    ? `<a class="btn" href="${e(phone)}">${t.call}</a>`
    : email
      ? `<a class="btn" href="${e(email)}">${t.email}</a>`
      : '';
  const secondary = whatsapp
    ? `<a class="more" href="${e(whatsapp)}" target="_blank" rel="noopener">${x.messageUs} ${chevron}</a>`
    : directions
      ? `<a class="more" href="${e(directions)}" target="_blank" rel="noopener">${t.directions} ${chevron}</a>`
      : '';

  const brandMark = b.logo
    ? `<img class="logo" src="${e(b.logo)}" alt="" />`
    : `<span class="mono" aria-hidden="true">${mark}</span>`;

  const sections: string[] = [];

  sections.push(`
<section class="hero">
  <div class="wrap narrow">
    ${eyebrow ? `<p class="eyebrow">${e(eyebrow)}</p>` : ''}
    <h1>${e(b.name)}</h1>
    ${tagline ? `<p class="subhead">${e(tagline)}</p>` : ''}
    <p class="lead">${e(truncate(lead, 220))}</p>
    <div class="actions">${primary}${secondary}</div>
    ${
      b.rating
        ? `<p class="rating"><span aria-hidden="true">★</span> <strong>${b.rating.toFixed(1)}</strong>${b.reviewCount ? ` · ${e(t.basedOn(b.reviewCount))}` : ''}</p>`
        : ''
    }
  </div>
  <div class="wrap">
    <figure class="hero-media">
      ${
        heroImg
          ? `<img src="${e(heroImg.src)}" alt="${e(heroImg.alt)}" fetchpriority="high" />`
          : `<div class="art" aria-hidden="true"><span class="mono xl">${mark}</span></div>`
      }
      ${
        b.hours.length
          ? `<figcaption class="glass">${ICON.clock}<span><small>${t.hoursToday}</small><strong data-today>${e(shortHours(b.hours[0] ?? ''))}</strong></span></figcaption>`
          : ''
      }
    </figure>
  </div>
</section>`);

  const tiles = b.services.map(
    (s, i) =>
      `<article class="tile${i < 2 ? ' wide' : ''} reveal"><span class="tile-icon">${SERVICE_ICONS[i % SERVICE_ICONS.length]}</span><h3>${e(truncate(s, 60))}</h3></article>`,
  );
  if (bentoImg) {
    tiles.splice(
      Math.min(2, tiles.length),
      0,
      `<figure class="tile photo reveal"><img src="${e(bentoImg.src)}" alt="${e(bentoImg.alt)}" loading="lazy" /></figure>`,
    );
  }
  sections.push(`
<section id="services" class="section">
  <div class="wrap">
    <h2 class="title reveal">${x.servicesTitle}</h2>
    <div class="bento">
      ${tiles.join('\n      ')}
    </div>
  </div>
</section>`);

  sections.push(`
<section id="about" class="section dark">
  <div class="wrap narrow">
    <p class="kicker reveal">${t.aboutKicker}</p>
    <h2 class="title reveal">${e(t.aboutTitle(b.name))}</h2>
    <p class="statement reveal">${e(truncate(aboutText, 520))}</p>
    <ul class="ticks reveal">
      ${t.ticks.map((tick) => `<li>${ICON.check}<span>${tick}</span></li>`).join('')}
    </ul>
  </div>
</section>`);

  if (gallery.length >= 2) {
    sections.push(`
<section id="gallery" class="section">
  <div class="wrap">
    <h2 class="title reveal">${x.galleryTitle}</h2>
  </div>
  <div class="rail" tabindex="0" aria-label="${e(x.galleryTitle)}">
    ${gallery.map((img) => `<img src="${e(img.src)}" alt="${e(img.alt)}" loading="lazy" />`).join('\n    ')}
  </div>
  <div class="wrap rail-nav">
    <button type="button" data-rail="-1" aria-label="${x.previous}">${rtl ? '›' : '‹'}</button>
    <button type="button" data-rail="1" aria-label="${x.next}">${rtl ? '‹' : '›'}</button>
  </div>
</section>`);
  }

  if (b.reviews.length) {
    sections.push(`
<section id="reviews" class="section gray">
  <div class="wrap">
    <h2 class="title reveal">${t.reviewsTitle}</h2>
    <div class="reviews">
      ${b.reviews
        .slice(0, 3)
        .map(
          (r) => `<figure class="review reveal">
        <div class="stars" aria-label="${r.rating}/5">${'★'.repeat(Math.round(r.rating))}</div>
        <blockquote>${e(truncate(r.text, 320))}</blockquote>
        <figcaption>${e(r.author)} · ${t.googleReview}</figcaption>
      </figure>`,
        )
        .join('\n      ')}
    </div>
  </div>
</section>`);
  }

  if (b.hours.length || b.address || phone) {
    const rows: string[] = [];
    if (b.address)
      rows.push(
        `<li class="row">${ICON.pin}<span class="grow">${e(b.address)}</span></li>`,
      );
    for (const h of b.hours) {
      const i = h.indexOf(':');
      const day = i > 0 && i < 20 ? h.slice(0, i) : h;
      const time = i > 0 && i < 20 ? h.slice(i + 1).trim() : '';
      rows.push(
        `<li class="row hours"><span class="grow">${e(day)}</span><span class="value">${e(time)}</span></li>`,
      );
    }
    if (phone)
      rows.push(
        `<li><a class="row link" href="${e(phone)}">${ICON.phone}<span class="grow">${t.call}</span><span class="value" dir="ltr">${e(b.phone ?? '')}</span><span class="chev">${chevron}</span></a></li>`,
      );
    if (directions)
      rows.push(
        `<li><a class="row link" href="${e(directions)}" target="_blank" rel="noopener">${ICON.pin}<span class="grow">${t.directions}</span><span class="chev">${chevron}</span></a></li>`,
      );
    sections.push(`
<section id="visit" class="section gray">
  <div class="wrap">
    <h2 class="title reveal">${t.visitTitle}</h2>
    <div class="visit${b.address ? '' : ' solo'}">
      <ul class="group reveal">${rows.join('')}</ul>
      ${
        b.address
          ? `<iframe class="map reveal" title="${e(t.mapTitle)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://www.google.com/maps?q=${mapQuery}&amp;output=embed"></iframe>`
          : ''
      }
    </div>
  </div>
</section>`);
  }

  sections.push(`
<section id="contact" class="section cta">
  <div class="wrap narrow">
    <h2 class="title reveal">${x.ctaTitle}</h2>
    <p class="lead reveal">${t.contactText}</p>
    <div class="actions reveal">${primary}${secondary}${email && phone ? `<a class="more" href="${e(email)}">${t.email} ${chevron}</a>` : ''}</div>
  </div>
</section>`);

  const socials = Object.entries(b.socials)
    .map(([net, url]) =>
      safeHref(url)
        ? `<a href="${e(url)}" target="_blank" rel="noopener">${e(SOCIAL_LABEL[net] ?? net)}</a>`
        : '',
    )
    .filter(Boolean)
    .join('<span aria-hidden="true">|</span>');

  const navLinks = [
    ['services', t.navServices],
    ['about', t.navAbout],
    ...(b.reviews.length ? [['reviews', t.navReviews]] : []),
    ...(b.hours.length || b.address || phone ? [['visit', t.navVisit]] : []),
  ]
    .map(([id, label]) => `<a href="#${id}">${label}</a>`)
    .join('');

  return `<!DOCTYPE html>
<html lang="${b.lang}" dir="${b.dir}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>${e(b.name)}${b.category ? ` — ${e(b.category)}` : ''}</title>
<meta name="description" content="${e(truncate(lead, 155))}" />
<meta name="theme-color" content="#ffffff" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&amp;family=Inter:wght@400;500;600;700&amp;display=swap" rel="stylesheet" />
<style>${css(c, b.dir)}</style>
</head>
<body>
<header class="nav-bar">
  <div class="wrap nav">
    <a class="brand" href="#top">${brandMark}<span>${e(b.name)}</span></a>
    <nav class="links" id="menu">${navLinks}</nav>
    ${phone ? `<a class="btn sm nav-cta" href="${e(phone)}">${t.call}</a>` : ''}
    <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="menu" aria-label="${t.menu}"><span></span><span></span></button>
  </div>
</header>
<main id="top">
${sections.join('\n')}
</main>
<footer class="footer">
  <div class="wrap">
    <div class="foot-top"><span class="brand">${brandMark}<span>${e(b.name)}</span></span>${socials ? `<nav class="social">${socials}</nav>` : ''}</div>
    <p>© <span data-year></span> ${e(b.name)}. ${t.rights}</p>
  </div>
</footer>
${
  phone || whatsapp
    ? `<div class="dock">${phone ? `<a class="dock-main" href="${e(phone)}">${ICON.phone}${t.call}</a>` : ''}${whatsapp ? `<a href="${e(whatsapp)}" target="_blank" rel="noopener">${ICON.chat}${t.whatsapp}</a>` : ''}</div>`
    : ''
}
<script>
(function () {
  var doc = document.documentElement;
  var bar = document.querySelector('.nav-bar');
  var btn = document.querySelector('.menu-toggle');
  var menu = document.getElementById('menu');
  function setMenu(open) {
    menu.classList.toggle('open', open);
    doc.classList.toggle('menu-open', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  if (btn && menu) {
    btn.addEventListener('click', function () { setMenu(!menu.classList.contains('open')); });
    menu.querySelectorAll('a').forEach(function (a) { a.addEventListener('click', function () { setMenu(false); }); });
  }
  function onScroll() { bar.classList.toggle('scrolled', window.scrollY > 8); }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Sections below the first screen settle in as they arrive. Anything already
  // on screen is never hidden, so the page is complete the moment it loads.
  var still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!still && 'IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.remove('pending'); io.unobserve(en.target); }
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('.reveal').forEach(function (el) {
      if (el.getBoundingClientRect().top > window.innerHeight) { el.classList.add('pending'); io.observe(el); }
    });
  }

  var rail = document.querySelector('.rail');
  document.querySelectorAll('[data-rail]').forEach(function (b) {
    b.addEventListener('click', function () {
      var step = rail.clientWidth * 0.8 * Number(b.getAttribute('data-rail'));
      rail.scrollBy({ left: ${rtl ? '-step' : 'step'}, behavior: still ? 'auto' : 'smooth' });
    });
  });

  var y = document.querySelector('[data-year]');
  if (y) y.textContent = new Date().getFullYear();
  var today = new Date().toLocaleDateString('${b.lang === 'ar' ? 'ar' : 'en'}', { weekday: 'long' });
  document.querySelectorAll('.row.hours').forEach(function (li) {
    if (li.textContent.trim().indexOf(today) === 0) {
      li.classList.add('today');
      var slot = document.querySelector('[data-today]');
      var v = li.querySelector('.value');
      if (slot && v) slot.textContent = v.textContent;
    }
  });
})();
</script>
</body>
</html>
`;
}

const EXTRA: Record<
  'ar' | 'en',
  {
    messageUs: string;
    servicesTitle: string;
    galleryTitle: string;
    ctaTitle: string;
    previous: string;
    next: string;
  }
> = {
  en: {
    messageUs: 'Message us on WhatsApp',
    servicesTitle: 'Everything we offer.',
    galleryTitle: 'Take a closer look.',
    ctaTitle: 'Your visit starts here.',
    previous: 'Previous',
    next: 'Next',
  },
  ar: {
    messageUs: 'راسلنا على واتساب',
    servicesTitle: 'كل ما نقدّمه.',
    galleryTitle: 'نظرة أقرب.',
    ctaTitle: 'زيارتك تبدأ من هنا.',
    previous: 'السابق',
    next: 'التالي',
  },
};

function css(c: Palette, dir: 'rtl' | 'ltr'): string {
  const rtl = dir === 'rtl';
  // SF Pro / SF Arabic on Apple devices through the system stack; Inter and
  // IBM Plex Sans Arabic carry the same proportions everywhere else.
  const font = rtl
    ? `-apple-system, BlinkMacSystemFont, 'SF Arabic', 'IBM Plex Sans Arabic', 'Noto Sans Arabic', Tahoma, sans-serif`
    : `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', 'Helvetica Neue', Arial, sans-serif`;
  // Arabic letters join, so negative tracking would break them; Latin display
  // text tightens as it grows.
  const track = (latin: string) => (rtl ? '0' : latin);
  const lh = (latin: number, arabic: number) => (rtl ? arabic : latin);
  const onDark = mix(c.brand, '#ffffff', 0.45);
  const ease = 'cubic-bezier(.22,1,.36,1)';
  return `
:root{--brand:${c.brand};--brand-press:${c.brandDark};--on-dark:${onDark};--text:#1d1d1f;--muted:#6e6e73;--gray:#f5f5f7;--line:rgba(0,0,0,.08);--glass:rgba(255,255,255,.72)}
*{box-sizing:border-box}html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
body{margin:0;font-family:${font};color:var(--text);background:#fff;font-size:17px;line-height:${lh(1.47, 1.7)};letter-spacing:${track('-.01em')};-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
img{max-width:100%;display:block}a{color:inherit;text-decoration:none}
.wrap{width:min(1080px,100% - 44px);margin-inline:auto}
.narrow{max-width:820px;text-align:center}
h1,h2,h3{margin:0;font-weight:700}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.45em;min-height:44px;padding:0 22px;border-radius:980px;background:var(--brand);color:#fff;font-size:17px;font-weight:500;transition:background .2s ease,transform .1s ease-out;white-space:nowrap}
.btn:hover{background:var(--brand-press)}
.btn:active{transform:scale(.97)}
.btn.sm{min-height:30px;padding:0 14px;font-size:13px}
.more{color:var(--brand);font-size:17px;font-weight:500;white-space:nowrap}
.more:hover{text-decoration:underline}
.actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:14px 28px;margin-top:28px}
.nav-bar{position:sticky;top:0;z-index:40;background:var(--glass);backdrop-filter:saturate(180%) blur(20px);-webkit-backdrop-filter:saturate(180%) blur(20px);transition:box-shadow .3s ease}
.nav-bar.scrolled{box-shadow:0 1px 0 var(--line)}
.nav{display:flex;align-items:center;gap:28px;height:52px}
.brand{display:flex;align-items:center;gap:10px;font-size:15px;font-weight:600;min-width:0}
.brand>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.logo{height:30px;width:auto;max-width:120px;object-fit:contain}
.mono{display:grid;place-items:center;width:30px;height:30px;border-radius:9px;background:var(--brand);color:#fff;font-size:12px;font-weight:700;flex:none}
.mono svg{width:58%;height:58%}
.links{display:flex;gap:26px;margin-inline-start:auto}
.links a{font-size:13px;color:rgba(0,0,0,.8);transition:color .2s ease}
.links a:hover{color:var(--brand)}
.menu-toggle{display:none;position:relative;width:44px;height:44px;margin-inline-end:-10px;border:0;background:none;cursor:pointer}
.menu-toggle span{position:absolute;inset-inline-start:13px;width:18px;height:1.5px;border-radius:1px;background:var(--text);transition:transform .35s ${ease},top .35s ${ease}}
.menu-toggle span:first-child{top:18px}.menu-toggle span:last-child{top:25px}
.menu-open .menu-toggle span:first-child{top:21.5px;transform:rotate(45deg)}
.menu-open .menu-toggle span:last-child{top:21.5px;transform:rotate(-45deg)}
.hero{padding:72px 0 0;overflow:hidden}
.eyebrow{margin:0 0 10px;color:var(--brand);font-size:clamp(17px,2vw,21px);font-weight:600}
.hero h1{font-size:clamp(44px,8vw,80px);line-height:${lh(1.05, 1.25)};letter-spacing:${track('-.025em')};font-weight:700}
.subhead{margin:14px auto 0;max-width:30em;font-size:clamp(22px,3vw,30px);line-height:${lh(1.2, 1.5)};letter-spacing:${track('-.01em')};font-weight:600}
.lead{margin:18px auto 0;max-width:36em;color:var(--muted);font-size:clamp(17px,1.7vw,21px);line-height:${lh(1.45, 1.75)}}
.rating{margin:22px 0 0;color:var(--muted);font-size:14px}
.rating span{color:#ff9f0a}.rating strong{color:var(--text)}
.hero-media{position:relative;margin:56px auto 0;max-width:1080px}
.hero-media>img,.art{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:32px;background:var(--gray)}
.art{display:grid;place-items:center;background:radial-gradient(circle at 30% 20%,rgba(255,255,255,.35),transparent 50%),linear-gradient(135deg,var(--brand),var(--brand-press))}
.mono.xl{width:120px;height:120px;border-radius:32px;background:#fff;color:var(--brand);font-size:42px}
.glass{position:absolute;inset-inline-start:20px;bottom:20px;display:flex;align-items:center;gap:12px;padding:12px 18px;border-radius:18px;background:rgba(255,255,255,.72);backdrop-filter:saturate(180%) blur(20px);-webkit-backdrop-filter:saturate(180%) blur(20px);box-shadow:0 8px 30px rgba(0,0,0,.12)}
.glass svg{width:24px;height:24px;color:var(--brand);flex:none}
.glass small{display:block;color:var(--muted);font-size:12px;font-weight:500}
.glass strong{font-size:15px;font-weight:600}
.section{padding:120px 0}
.section.gray{background:var(--gray)}
.title{font-size:clamp(34px,5.4vw,56px);line-height:${lh(1.08, 1.3)};letter-spacing:${track('-.02em')};margin-bottom:48px}
.kicker{margin:0 0 12px;color:var(--brand);font-size:clamp(17px,2vw,21px);font-weight:600}
.bento{display:grid;grid-template-columns:repeat(6,1fr);grid-auto-flow:dense;gap:16px}
.tile{grid-column:span 2;display:flex;flex-direction:column;justify-content:space-between;gap:40px;min-height:220px;margin:0;padding:32px;border-radius:28px;background:var(--gray);transition:transform .45s ${ease}}
.tile.wide{grid-column:span 3}
.tile:hover{transform:scale(1.015)}
.tile-icon{display:grid;place-items:center;width:44px;height:44px;border-radius:12px;background:#fff;color:var(--brand)}
.tile-icon svg{width:24px;height:24px}
.tile h3{font-size:clamp(22px,2.4vw,28px);line-height:${lh(1.15, 1.4)};letter-spacing:${track('-.015em')};font-weight:600}
.tile.photo{grid-column:span 2;grid-row:span 2;padding:0;overflow:hidden}
.tile.photo img{width:100%;height:100%;object-fit:cover}
.dark{background:#000;color:#f5f5f7}
.dark .kicker{color:var(--on-dark)}
.dark .title{color:#f5f5f7;margin-bottom:24px}
.statement{margin:0 auto;max-width:34em;color:#a1a1a6;font-size:clamp(19px,2.2vw,24px);line-height:${lh(1.45, 1.75)};font-weight:500}
.ticks{display:flex;flex-wrap:wrap;justify-content:center;gap:14px 34px;margin:44px 0 0;padding:0;list-style:none}
.ticks li{display:flex;align-items:center;gap:10px;color:#f5f5f7;font-size:17px;font-weight:500}
.ticks svg{width:22px;height:22px;color:var(--on-dark);flex:none}
.rail{display:flex;gap:20px;overflow-x:auto;scroll-snap-type:x mandatory;scroll-padding-inline:max(22px,calc((100% - 1080px)/2));padding-inline:max(22px,calc((100% - 1080px)/2));scrollbar-width:none;overscroll-behavior-x:contain}
.rail::-webkit-scrollbar{display:none}
.rail img{flex:none;width:min(78vw,560px);aspect-ratio:4/3;object-fit:cover;border-radius:28px;scroll-snap-align:start;background:var(--gray)}
.rail-nav{display:flex;justify-content:flex-end;gap:14px;margin-top:22px}
.rail-nav button{width:44px;height:44px;border:0;border-radius:50%;background:#e8e8ed;color:var(--text);font-size:22px;line-height:1;cursor:pointer;transition:background .2s ease,transform .1s ease-out}
.rail-nav button:hover{background:#dcdce1}.rail-nav button:active{transform:scale(.94)}
.reviews{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px}
.review{margin:0;padding:32px;border-radius:28px;background:#fff;display:flex;flex-direction:column;gap:16px}
.review .stars{color:#ff9f0a;letter-spacing:2px}
.review blockquote{margin:0;font-size:19px;line-height:${lh(1.45, 1.7)};font-weight:500}
.review figcaption{margin-top:auto;color:var(--muted);font-size:14px}
.visit{display:grid;grid-template-columns:1fr 1fr;gap:20px;align-items:stretch}
.visit.solo{grid-template-columns:minmax(0,640px)}
.group{margin:0;padding:0;list-style:none;border-radius:18px;background:#fff;overflow:hidden;align-self:start}
.group>li+li{border-top:.5px solid rgba(60,60,67,.18)}
.row{display:flex;align-items:center;gap:14px;min-height:52px;padding:12px 20px;font-size:17px}
.row svg{width:22px;height:22px;color:var(--brand);flex:none}
.row .grow{flex:1;min-width:0}
.row .value{color:var(--muted);text-align:end}
.row.today{font-weight:600}.row.today .value{color:var(--brand)}
.row.link{transition:background .15s ease}.row.link:active{background:#e8e8ed}
.chev{color:#c7c7cc;font-size:22px;line-height:1}
.map{width:100%;min-height:420px;height:100%;border:0;border-radius:28px;background:#e8e8ed}
.cta .actions{margin-top:32px}
.footer{background:var(--gray);color:var(--muted);font-size:12px;padding:28px 0 120px}
.foot-top{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:16px;padding-bottom:16px;border-bottom:.5px solid #d2d2d7}
.footer .brand{color:var(--text);font-size:14px}
.footer .logo{height:24px}.footer .mono{width:24px;height:24px;border-radius:7px}
.social{display:flex;flex-wrap:wrap;gap:10px;color:#d2d2d7}.social a{color:var(--muted)}.social a:hover{color:var(--text)}
.footer p{margin:16px 0 0}
.dock{display:none}
.reveal{transition:opacity .9s ${ease},transform .9s ${ease}}
.reveal.pending{opacity:0;transform:translateY(28px)}
@media (max-width:860px){
  .section{padding:80px 0}
  .hero{padding-top:48px}
  .hero-media{margin-top:40px}
  .hero-media>img,.art{aspect-ratio:4/3;border-radius:28px}
  .title{margin-bottom:32px}
  .bento{grid-template-columns:1fr 1fr;gap:10px}
  .tile,.tile.wide{grid-column:span 1;min-height:150px;padding:20px;gap:22px;border-radius:22px}
  .tile h3{font-size:18px}
  .tile-icon{width:38px;height:38px;border-radius:10px}
  .tile.photo{grid-column:span 2;grid-row:auto;aspect-ratio:4/3}
  .visit{grid-template-columns:1fr}
  .map{min-height:300px}
  .links{position:fixed;top:52px;bottom:0;inset-inline:0;flex-direction:column;gap:0;margin:0;padding:12px 32px;background:rgba(255,255,255,.96);backdrop-filter:saturate(180%) blur(20px);-webkit-backdrop-filter:saturate(180%) blur(20px);opacity:0;visibility:hidden;transform:translateY(-8px);transition:opacity .3s ease,transform .45s ${ease},visibility 0s linear .3s}
  .links.open{opacity:1;visibility:visible;transform:none;transition:opacity .3s ease,transform .45s ${ease}}
  .links a{padding:14px 0;font-size:28px;font-weight:600;color:var(--text);letter-spacing:${track('-.01em')}}
  .menu-toggle{display:block;margin-inline-start:auto}
  .nav-cta{display:none}
  .glass{inset-inline-start:14px;bottom:14px}
  .dock{display:flex;gap:8px;position:fixed;inset-inline:12px;bottom:max(12px,env(safe-area-inset-bottom));z-index:30;padding:6px;border-radius:999px;background:var(--glass);backdrop-filter:saturate(180%) blur(20px);-webkit-backdrop-filter:saturate(180%) blur(20px);box-shadow:0 8px 30px rgba(0,0,0,.14),inset 0 0 0 .5px rgba(255,255,255,.6)}
  .dock a{flex:1;display:flex;align-items:center;justify-content:center;gap:8px;min-height:46px;border-radius:999px;background:rgba(120,120,128,.14);color:var(--text);font-size:16px;font-weight:600;transition:transform .1s ease-out}
  .dock a.dock-main{background:var(--brand);color:#fff}
  .dock a:active{transform:scale(.97)}
  .dock svg{width:18px;height:18px}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}.reveal.pending{opacity:1;transform:none}}
@media (prefers-reduced-transparency:reduce){.nav-bar,.glass,.dock,.links{background:#fff;backdrop-filter:none;-webkit-backdrop-filter:none}}
`;
}
