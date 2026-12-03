import type { Brief } from './brief.ts';
import { escapeHtml as e, safeHref, telHref, truncate } from '../util.ts';

/**
 * The no-API-key redesign: a modern, mobile-first one-pager rendered from the
 * brief. Arabic briefs render right-to-left with an Arabic type stack. Every
 * string is escaped; every link passes `safeHref`.
 */
export function renderTemplate(b: Brief): string {
  const t = COPY[b.lang];
  const city = cityFrom(b.address);
  const c = palette(b.brand);
  const heroImg = b.images[0];
  const aboutImg = b.images[1] ?? b.images[0];
  const gallery = b.images.slice(2, 8);
  const headline = b.tagline ?? b.name;
  const lead = b.description ?? t.defaultLead;
  const aboutText = b.about ?? t.aboutFallback(b.name, city);
  const phone = b.phone ? telHref(b.phone) : undefined;
  const directions = safeHref(b.mapsUrl);
  const whatsapp = safeHref(b.whatsapp);
  const email = b.email ? `mailto:${b.email}` : undefined;
  const mapQuery = encodeURIComponent([b.name, b.address].filter(Boolean).join(' '));
  const eyebrow = [b.category, city].filter(Boolean).join(' · ');
  const stars = (n: number) => '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n));

  const primary = phone
    ? `<a class="btn btn-primary" href="${e(phone)}">${ICON.phone}${t.call}</a>`
    : email
      ? `<a class="btn btn-primary" href="${e(email)}">${ICON.mail}${t.email}</a>`
      : '';
  const secondary = whatsapp
    ? `<a class="btn btn-ghost" href="${e(whatsapp)}" target="_blank" rel="noopener">${ICON.chat}${t.whatsapp}</a>`
    : directions
      ? `<a class="btn btn-ghost" href="${e(directions)}" target="_blank" rel="noopener">${ICON.pin}${t.directions}</a>`
      : '';

  const mark = monogram(b.name);
  const brandMark = b.logo
    ? `<img class="logo" src="${e(b.logo)}" alt="${e(b.name)}" />`
    : `<span class="monogram" aria-hidden="true">${mark}</span>`;

  const sections: string[] = [];

  sections.push(`
<section class="hero">
  <div class="wrap hero-grid">
    <div class="hero-copy">
      ${eyebrow ? `<p class="eyebrow">${e(eyebrow)}</p>` : ''}
      <h1>${e(headline)}</h1>
      <p class="lead">${e(lead)}</p>
      <div class="actions">${primary}${secondary}</div>
      ${
        b.rating
          ? `<p class="rating"><span class="stars" aria-hidden="true">${stars(b.rating)}</span><strong>${b.rating.toFixed(1)}</strong>${b.reviewCount ? `<span>${e(t.basedOn(b.reviewCount))}</span>` : ''}</p>`
          : ''
      }
    </div>
    <div class="hero-media">
      ${
        heroImg
          ? `<img src="${e(heroImg.src)}" alt="${e(heroImg.alt)}" fetchpriority="high" />`
          : `<div class="art" aria-hidden="true"><div class="art-card"><span class="monogram lg">${mark}</span><strong>${e(b.name)}</strong>${eyebrow ? `<small>${e(eyebrow)}</small>` : ''}</div></div>`
      }
      ${
        b.hours.length
          ? `<div class="float-card">${ICON.clock}<div><small>${t.hoursToday}</small><strong data-today>${e(shortHours(b.hours[0] ?? ''))}</strong></div></div>`
          : ''
      }
    </div>
  </div>
</section>`);

  sections.push(`
<section id="services" class="section">
  <div class="wrap">
    <div class="section-head"><p class="kicker">${t.servicesKicker}</p><h2>${t.servicesTitle}</h2></div>
    <div class="cards">
      ${b.services
        .map(
          (s, i) =>
            `<article class="card"><span class="icon">${SERVICE_ICONS[i % SERVICE_ICONS.length]}</span><h3>${e(truncate(s, 60))}</h3></article>`,
        )
        .join('\n      ')}
    </div>
  </div>
</section>`);

  sections.push(`
<section id="about" class="section alt">
  <div class="wrap split${aboutImg ? '' : ' solo'}">
    ${aboutImg ? `<figure class="about-media"><img src="${e(aboutImg.src)}" alt="${e(aboutImg.alt)}" loading="lazy" /></figure>` : ''}
    <div>
      <p class="kicker">${t.aboutKicker}</p>
      <h2>${e(t.aboutTitle(b.name))}</h2>
      <p class="body">${e(truncate(aboutText, 700))}</p>
      <ul class="ticks">
        ${t.ticks.map((x) => `<li>${ICON.check}${x}</li>`).join('')}
      </ul>
    </div>
  </div>
</section>`);

  if (gallery.length >= 3) {
    sections.push(`
<section id="gallery" class="section">
  <div class="wrap">
    <div class="section-head"><p class="kicker">${t.galleryKicker}</p><h2>${t.galleryTitle}</h2></div>
    <div class="gallery">
      ${gallery.map((img) => `<img src="${e(img.src)}" alt="${e(img.alt)}" loading="lazy" />`).join('\n      ')}
    </div>
  </div>
</section>`);
  }

  if (b.reviews.length) {
    sections.push(`
<section id="reviews" class="section alt">
  <div class="wrap">
    <div class="section-head"><p class="kicker">${t.reviewsKicker}</p><h2>${t.reviewsTitle}</h2></div>
    <div class="reviews">
      ${b.reviews
        .slice(0, 3)
        .map(
          (r) => `<figure class="review">
        <div class="stars" aria-label="${r.rating}/5">${stars(r.rating)}</div>
        <blockquote>${e(r.text)}</blockquote>
        <figcaption><strong>${e(r.author)}</strong><span>${t.googleReview}</span></figcaption>
      </figure>`,
        )
        .join('\n      ')}
    </div>
  </div>
</section>`);
  }

  if (b.hours.length || b.address) {
    sections.push(`
<section id="visit" class="section">
  <div class="wrap split visit">
    <div class="panel">
      <p class="kicker">${t.visitKicker}</p>
      <h2>${t.visitTitle}</h2>
      ${b.address ? `<p class="address">${ICON.pin}<span>${e(b.address)}</span></p>` : ''}
      ${
        b.hours.length
          ? `<ul class="hours">${b.hours.map((h) => `<li>${e(h)}</li>`).join('')}</ul>`
          : ''
      }
      ${directions ? `<a class="btn btn-primary" href="${e(directions)}" target="_blank" rel="noopener">${ICON.pin}${t.directions}</a>` : ''}
    </div>
    ${
      b.address
        ? `<iframe class="map" title="${e(t.mapTitle)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://www.google.com/maps?q=${mapQuery}&amp;output=embed"></iframe>`
        : ''
    }
  </div>
</section>`);
  }

  sections.push(`
<section id="contact" class="cta-band">
  <div class="wrap cta-inner">
    <div>
      <h2>${t.contactTitle}</h2>
      <p>${t.contactText}</p>
    </div>
    <div class="actions">${primary}${secondary.replace('btn-ghost', 'btn-light')}${email && phone ? `<a class="btn btn-light" href="${e(email)}">${ICON.mail}${t.email}</a>` : ''}</div>
  </div>
</section>`);

  const socials = Object.entries(b.socials)
    .map(([net, url]) =>
      safeHref(url)
        ? `<a href="${e(url)}" target="_blank" rel="noopener">${e(SOCIAL_LABEL[net] ?? net)}</a>`
        : '',
    )
    .join('');

  const navLinks = [
    ['services', t.navServices],
    ['about', t.navAbout],
    ...(b.reviews.length ? [['reviews', t.navReviews]] : []),
    ...(b.hours.length || b.address ? [['visit', t.navVisit]] : []),
  ]
    .map(([id, label]) => `<a href="#${id}">${label}</a>`)
    .join('');

  return `<!DOCTYPE html>
<html lang="${b.lang}" dir="${b.dir}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${e(b.name)}${b.category ? ` — ${e(b.category)}` : ''}</title>
<meta name="description" content="${e(truncate(lead, 155))}" />
<meta name="theme-color" content="${c.brand}" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&amp;family=Inter:wght@400;500;600;700;800&amp;display=swap" rel="stylesheet" />
<style>${css(c, b.dir)}</style>
</head>
<body>
<header class="site-header">
  <div class="wrap nav">
    <a class="brand" href="#top">${brandMark}<span>${e(b.name)}</span></a>
    <nav class="links" id="menu">${navLinks}</nav>
    ${phone ? `<a class="btn btn-primary btn-sm nav-cta" href="${e(phone)}">${ICON.phone}${t.call}</a>` : ''}
    <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="menu" aria-label="${t.menu}"><span></span><span></span></button>
  </div>
</header>
<main id="top">
${sections.join('\n')}
</main>
<footer class="site-footer">
  <div class="wrap foot">
    <div class="brand">${brandMark}<span>${e(b.name)}</span></div>
    ${socials ? `<nav class="social">${socials}</nav>` : ''}
    <p>© <span data-year></span> ${e(b.name)}. ${t.rights}</p>
  </div>
</footer>
${
  phone || whatsapp
    ? `<div class="mobile-bar">${phone ? `<a href="${e(phone)}">${ICON.phone}${t.call}</a>` : ''}${whatsapp ? `<a href="${e(whatsapp)}" target="_blank" rel="noopener">${ICON.chat}${t.whatsapp}</a>` : ''}</div>`
    : ''
}
<script>
(function () {
  var btn = document.querySelector('.menu-toggle');
  var menu = document.getElementById('menu');
  if (btn && menu) btn.addEventListener('click', function () {
    var open = menu.classList.toggle('open');
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  document.querySelectorAll('#menu a').forEach(function (a) {
    a.addEventListener('click', function () { menu.classList.remove('open'); });
  });
  var y = document.querySelector('[data-year]');
  if (y) y.textContent = new Date().getFullYear();
  var today = new Date().toLocaleDateString('${b.lang === 'ar' ? 'ar' : 'en'}', { weekday: 'long' });
  var rows = document.querySelectorAll('.hours li');
  rows.forEach(function (li) {
    if (li.textContent.indexOf(today) === 0) {
      li.classList.add('today');
      var slot = document.querySelector('[data-today]');
      if (slot) slot.textContent = li.textContent.slice(li.textContent.indexOf(':') + 1).trim();
    }
  });
})();
</script>
</body>
</html>
`;
}

export interface Palette {
  brand: string;
  brandDark: string;
  ink: string;
  tint: string;
  onBrand: string;
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) =>
        Math.round(Math.max(0, Math.min(255, v)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

export function mix(hex: string, other: string, amount: number): string {
  const a = rgb(hex);
  const b = rgb(other);
  return toHex(
    a[0] + (b[0] - a[0]) * amount,
    a[1] + (b[1] - a[1]) * amount,
    a[2] + (b[2] - a[2]) * amount,
  );
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function palette(brand: string): Palette {
  let base = /^#[0-9a-f]{6}$/i.test(brand) ? brand.toLowerCase() : '#2563eb';
  // Keep white text on the brand colour readable (WCAG AA for large text and buttons).
  while (luminance(base) > 0.28) base = mix(base, '#000000', 0.12);
  return {
    brand: base,
    brandDark: mix(base, '#000000', 0.25),
    ink: mix(base, '#0b1220', 0.88),
    tint: mix(base, '#ffffff', 0.93),
    onBrand: '#ffffff',
  };
}

function css(c: Palette, dir: 'rtl' | 'ltr'): string {
  const font =
    dir === 'rtl'
      ? `'IBM Plex Sans Arabic', 'Inter', system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif`
      : `'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
  return `
:root{--brand:${c.brand};--brand-dark:${c.brandDark};--ink:${c.ink};--muted:#5b6474;--tint:${c.tint};--line:#e7e9ee;--bg:#fff;--radius:18px;--shadow:0 1px 2px rgba(16,24,40,.06),0 12px 32px -12px rgba(16,24,40,.18)}
*{box-sizing:border-box}html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
body{margin:0;font-family:${font};color:var(--ink);background:var(--bg);line-height:1.65;font-size:17px;-webkit-font-smoothing:antialiased}
img{max-width:100%;display:block}a{color:inherit}
.wrap{width:min(1160px,100% - 40px);margin-inline:auto}
h1,h2,h3{line-height:1.15;margin:0;letter-spacing:${dir === 'rtl' ? '0' : '-.02em'}}
h1{font-size:clamp(2.2rem,5vw,3.8rem);font-weight:800}
h2{font-size:clamp(1.7rem,3.4vw,2.5rem);font-weight:700}
h3{font-size:1.08rem;font-weight:600}
.btn{display:inline-flex;align-items:center;gap:.55em;padding:.85em 1.4em;border-radius:999px;font-weight:600;text-decoration:none;border:1.5px solid transparent;transition:transform .15s ease,background .15s ease,box-shadow .15s ease;white-space:nowrap}
.btn svg{width:1.1em;height:1.1em;flex:none}
.btn:hover{transform:translateY(-1px)}
.btn-primary{background:var(--brand);color:#fff;box-shadow:0 8px 20px -8px var(--brand)}
.btn-primary:hover{background:var(--brand-dark)}
.btn-ghost{border-color:var(--line);background:#fff}
.btn-ghost:hover{border-color:var(--brand);color:var(--brand)}
.btn-light{background:rgba(255,255,255,.14);color:#fff;border-color:rgba(255,255,255,.35)}
.btn-sm{padding:.6em 1.1em;font-size:.92rem}
.site-header{position:sticky;top:0;z-index:20;background:rgba(255,255,255,.86);backdrop-filter:saturate(1.6) blur(14px);-webkit-backdrop-filter:saturate(1.6) blur(14px);border-bottom:1px solid var(--line)}
.nav{display:flex;align-items:center;gap:24px;height:72px}
.brand{display:flex;align-items:center;gap:.65em;font-weight:700;text-decoration:none;font-size:1.05rem;min-width:0}
.brand span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.logo{height:40px;width:auto;max-width:140px;object-fit:contain}
.monogram{display:grid;place-items:center;width:40px;height:40px;border-radius:12px;background:var(--brand);color:#fff;font-weight:700;font-size:.95rem;flex:none}
.links{display:flex;gap:26px;margin-inline-start:auto}
.links a{text-decoration:none;color:var(--muted);font-weight:500;font-size:.96rem}
.links a:hover{color:var(--brand)}
.menu-toggle{display:none;background:none;border:0;width:44px;height:44px;padding:10px;cursor:pointer}
.menu-toggle span{display:block;height:2px;background:var(--ink);margin:6px 0;border-radius:2px}
.hero{background:radial-gradient(1200px 500px at ${dir === 'rtl' ? '20%' : '80%'} -10%,var(--tint),transparent 70%);padding:72px 0 88px}
.hero-grid{display:grid;grid-template-columns:1.05fr .95fr;gap:56px;align-items:center}
.eyebrow{display:inline-block;margin:0 0 18px;padding:.35em .9em;border-radius:999px;background:var(--tint);color:var(--brand-dark);font-weight:600;font-size:.88rem}
.lead{font-size:1.18rem;color:var(--muted);margin:20px 0 30px;max-width:36em}
.actions{display:flex;flex-wrap:wrap;gap:12px}
.rating{display:flex;align-items:center;gap:.6em;margin:26px 0 0;color:var(--muted);font-size:.95rem}
.rating strong{color:var(--ink)}
.stars{color:#f5a524;letter-spacing:2px}
.hero-media{position:relative}
.hero-media>img,.art{width:100%;aspect-ratio:4/3.4;object-fit:cover;border-radius:28px;box-shadow:var(--shadow)}
.art{position:relative;overflow:hidden;display:grid;place-items:center;background:radial-gradient(circle at 25% 15%,rgba(255,255,255,.28),transparent 45%),linear-gradient(135deg,var(--brand),var(--brand-dark))}
.art::before,.art::after{content:"";position:absolute;border-radius:50%;border:1.5px solid rgba(255,255,255,.18)}
.art::before{width:70%;aspect-ratio:1;inset-inline-end:-18%;top:-22%}
.art::after{width:48%;aspect-ratio:1;inset-inline-start:-12%;bottom:-16%;background:rgba(255,255,255,.06)}
.art-card{position:relative;z-index:1;display:grid;justify-items:center;gap:8px;max-width:78%;padding:30px 34px;border-radius:24px;text-align:center;color:#fff;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.32);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:0 20px 40px -20px rgba(0,0,0,.35)}
.art-card strong{font-size:1.25rem;line-height:1.35}
.art-card small{opacity:.85}
.monogram.lg{width:64px;height:64px;border-radius:18px;background:#fff;color:var(--brand);font-size:1.4rem;margin-bottom:6px}
.monogram svg{width:58%;height:58%}
.float-card{position:absolute;inset-inline-start:-22px;bottom:28px;display:flex;align-items:center;gap:12px;background:#fff;border-radius:16px;padding:14px 18px;box-shadow:var(--shadow);max-width:80%}
.float-card svg{width:28px;height:28px;color:var(--brand);flex:none}
.float-card small{display:block;color:var(--muted);font-size:.8rem}
.float-card strong{font-size:.95rem}
.section{padding:96px 0}
.section.alt{background:#f7f8fa}
.section-head{max-width:640px;margin-bottom:44px}
.kicker{margin:0 0 10px;color:var(--brand);font-weight:700;font-size:.85rem;letter-spacing:${dir === 'rtl' ? '0' : '.08em'};text-transform:${dir === 'rtl' ? 'none' : 'uppercase'}}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:18px}
.card{background:#fff;border:1px solid var(--line);border-radius:var(--radius);padding:26px;transition:border-color .2s ease,box-shadow .2s ease,transform .2s ease}
.card:hover{border-color:transparent;box-shadow:var(--shadow);transform:translateY(-3px)}
.icon{display:grid;place-items:center;width:48px;height:48px;border-radius:14px;background:var(--tint);color:var(--brand);margin-bottom:18px}
.icon svg{width:24px;height:24px}
.split{display:grid;grid-template-columns:1fr 1fr;gap:64px;align-items:center}
.split.solo{grid-template-columns:1fr;max-width:780px}
.about-media{margin:0}.about-media img{border-radius:24px;aspect-ratio:5/4;object-fit:cover;width:100%;box-shadow:var(--shadow)}
.body{color:var(--muted);font-size:1.08rem;margin:18px 0 24px}
.ticks{list-style:none;padding:0;margin:0;display:grid;gap:12px}
.ticks li{display:flex;gap:.7em;align-items:center;font-weight:500}
.ticks svg{width:22px;height:22px;color:var(--brand);flex:none}
.gallery{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
.gallery img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:16px}
.reviews{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:18px}
.review{margin:0;background:#fff;border:1px solid var(--line);border-radius:var(--radius);padding:28px;display:flex;flex-direction:column;gap:14px}
.review blockquote{margin:0;font-size:1.02rem}
.review figcaption{display:flex;flex-direction:column;margin-top:auto}
.review figcaption span{color:var(--muted);font-size:.85rem}
.visit{align-items:stretch}
.panel h2{margin-bottom:22px}
.address{display:flex;gap:.6em;align-items:flex-start;color:var(--muted);margin:0 0 18px}
.address svg{width:22px;height:22px;color:var(--brand);flex:none;margin-top:3px}
.hours{list-style:none;padding:0;margin:0 0 26px;border:1px solid var(--line);border-radius:16px;overflow:hidden}
.hours li{padding:11px 18px;border-bottom:1px solid var(--line);font-size:.96rem}
.hours li:last-child{border-bottom:0}
.hours li.today{background:var(--tint);font-weight:600;color:var(--brand-dark)}
.map{width:100%;min-height:380px;height:100%;border:0;border-radius:24px;box-shadow:var(--shadow)}
.cta-band{background:linear-gradient(135deg,var(--brand),var(--brand-dark));color:#fff;padding:72px 0}
.cta-inner{display:flex;align-items:center;justify-content:space-between;gap:32px;flex-wrap:wrap}
.cta-band p{margin:10px 0 0;opacity:.88;max-width:34em}
.cta-band .btn-primary{background:#fff;color:var(--brand-dark);box-shadow:none}
.site-footer{padding:40px 0 110px;border-top:1px solid var(--line);color:var(--muted);font-size:.92rem}
.foot{display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap}
.foot .brand{color:var(--ink)}.foot p{margin:0}
.social{display:flex;gap:16px}.social a{text-decoration:none;color:var(--muted)}.social a:hover{color:var(--brand)}
.mobile-bar{display:none}
@media (max-width:900px){
  .hero{padding:40px 0 64px}
  .hero-grid,.split{grid-template-columns:1fr;gap:36px}
  .float-card{inset-inline-start:12px}
  .section{padding:72px 0}
  .gallery{grid-template-columns:repeat(2,1fr)}
  .links{display:none;position:absolute;top:72px;inset-inline:0;flex-direction:column;gap:0;background:#fff;border-bottom:1px solid var(--line);padding:8px 20px 16px}
  .links.open{display:flex}
  .links a{padding:12px 0;font-size:1.05rem}
  .menu-toggle{display:block;margin-inline-start:auto}
  .nav-cta{display:none}
  .map{min-height:300px}
  .mobile-bar{display:flex;position:fixed;inset-inline:12px;bottom:12px;z-index:30;gap:8px;padding:8px;border-radius:999px;background:rgba(255,255,255,.92);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);box-shadow:var(--shadow)}
  .mobile-bar a{flex:1;display:flex;align-items:center;justify-content:center;gap:.5em;padding:.8em;border-radius:999px;text-decoration:none;font-weight:600;background:var(--brand);color:#fff}
  .mobile-bar a+a{background:var(--tint);color:var(--brand-dark)}
  .mobile-bar svg{width:1.1em;height:1.1em}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}}
`;
}

/**
 * Latin names get initials ("Joe's Plumbing" → "JP"). Arabic letters join, so
 * initials read as accidental words ("مجمع عيادات" → "مع", "with"); Arabic
 * names get a neutral mark instead.
 */
export function monogram(name: string): string {
  if (/[\u0600-\u06FF]/.test(name)) {
    return svg(
      '<path d="M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7z" fill="currentColor"/>',
    );
  }
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .split(/\s+/)
    .filter(Boolean);
  const pick = words.filter((w) => !/^(the|and|of|co|llc|inc|ltd)$/i.test(w));
  return e(
    (pick.length ? pick : words)
      .slice(0, 2)
      .map((w) => [...w][0] ?? '')
      .join('')
      .toUpperCase(),
  );
}

export function cityFrom(address: string | undefined): string | undefined {
  if (!address) return undefined;
  const parts = address
    .split(/[,،]/)
    .map((p) => p.replace(/\d{4,}/g, '').trim())
    .filter(Boolean);
  if (parts.length < 2) return undefined;
  const city = parts[parts.length - 2];
  return city && city.length <= 40 ? city : undefined;
}

export function shortHours(line: string): string {
  const i = line.indexOf(':');
  return i > 0 && i < 20 ? line.slice(i + 1).trim() : line;
}

export const SOCIAL_LABEL: Record<string, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  x: 'X',
  tiktok: 'TikTok',
  snapchat: 'Snapchat',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
};

export const svg = (d: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export const ICON = {
  phone: svg(
    '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  ),
  chat: svg(
    '<path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.6A8.4 8.4 0 1 1 21 11.5z"/>',
  ),
  pin: svg(
    '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
  ),
  mail: svg('<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>'),
  clock: svg('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'),
  check: svg('<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/>'),
};

export const SERVICE_ICONS = [
  svg('<path d="M12 2 15 8.5l7 1-5 5 1.2 7L12 18l-6.2 3.5L7 14.5l-5-5 7-1z"/>'),
  svg('<path d="M20 6 9 17l-5-5"/>'),
  svg('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>'),
  svg('<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>'),
  svg(
    '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
  ),
  svg('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'),
  svg('<path d="M3 21h18M5 21V7l7-4 7 4v14M9 9h1M14 9h1M9 13h1M14 13h1M9 17h1M14 17h1"/>'),
  svg(
    '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/>',
  ),
];

export type Copy = {
  call: string;
  whatsapp: string;
  directions: string;
  email: string;
  menu: string;
  navServices: string;
  navAbout: string;
  navReviews: string;
  navVisit: string;
  defaultLead: string;
  basedOn: (n: number) => string;
  hoursToday: string;
  servicesKicker: string;
  servicesTitle: string;
  aboutKicker: string;
  aboutTitle: (name: string) => string;
  aboutFallback: (name: string, city?: string) => string;
  ticks: string[];
  galleryKicker: string;
  galleryTitle: string;
  reviewsKicker: string;
  reviewsTitle: string;
  googleReview: string;
  visitKicker: string;
  visitTitle: string;
  mapTitle: string;
  contactTitle: string;
  contactText: string;
  rights: string;
};

export const COPY: Record<'ar' | 'en', Copy> = {
  en: {
    call: 'Call now',
    whatsapp: 'WhatsApp',
    directions: 'Get directions',
    email: 'Email us',
    menu: 'Menu',
    navServices: 'Services',
    navAbout: 'About',
    navReviews: 'Reviews',
    navVisit: 'Visit',
    defaultLead:
      'Quality service, a friendly team and an easy way to reach us — get in touch today.',
    basedOn: (n) => `from ${n.toLocaleString('en')} Google reviews`,
    hoursToday: 'Opening hours',
    servicesKicker: 'What we do',
    servicesTitle: 'Services',
    aboutKicker: 'About us',
    aboutTitle: (name) => `Why choose ${name}`,
    aboutFallback: (name, city) =>
      `${name} serves customers${city ? ` in ${city}` : ''} with care and attention to detail. Get in touch to find out how we can help.`,
    ticks: ['Friendly, experienced team', 'Clear communication', 'Easy to reach and book'],
    galleryKicker: 'Gallery',
    galleryTitle: 'Take a look',
    reviewsKicker: 'Reviews',
    reviewsTitle: 'What customers say',
    googleReview: 'Google review',
    visitKicker: 'Visit us',
    visitTitle: 'Hours & location',
    mapTitle: 'Map',
    contactTitle: 'Ready when you are',
    contactText: 'Call, send a message or drop by — we would love to hear from you.',
    rights: 'All rights reserved.',
  },
  ar: {
    call: 'اتصل الآن',
    whatsapp: 'واتساب',
    directions: 'الاتجاهات',
    email: 'راسلنا',
    menu: 'القائمة',
    navServices: 'خدماتنا',
    navAbout: 'من نحن',
    navReviews: 'آراء العملاء',
    navVisit: 'موقعنا',
    defaultLead: 'خدمة بجودة عالية وفريق يهتم بتفاصيلك، وتواصل سهل وسريع — كلّمنا اليوم.',
    basedOn: (n) => `من ${n.toLocaleString('ar')} تقييم على Google`,
    hoursToday: 'أوقات العمل',
    servicesKicker: 'ماذا نقدّم',
    servicesTitle: 'خدماتنا',
    aboutKicker: 'من نحن',
    aboutTitle: (name) => `لماذا ${name}؟`,
    aboutFallback: (name, city) =>
      `${name} يخدم عملاءه${city ? ` في ${city}` : ''} باهتمام بالتفاصيل وحرص على رضاهم. تواصل معنا لنعرف كيف نقدر نخدمك.`,
    ticks: ['فريق خبير وودود', 'تواصل واضح وسريع', 'حجز وتواصل بسهولة'],
    galleryKicker: 'معرض الصور',
    galleryTitle: 'لمحة من عندنا',
    reviewsKicker: 'آراء العملاء',
    reviewsTitle: 'ماذا يقول عملاؤنا',
    googleReview: 'تقييم على Google',
    visitKicker: 'زورونا',
    visitTitle: 'أوقات العمل والموقع',
    mapTitle: 'الخريطة',
    contactTitle: 'جاهزين لخدمتك',
    contactText: 'اتصل بنا أو راسلنا على واتساب أو زورنا — يسعدنا تواصلك.',
    rights: 'جميع الحقوق محفوظة.',
  },
};
