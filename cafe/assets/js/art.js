// رسومات SVG مرسومة يدويًا: واجهة الكوفي وصور الأصناف
import { CONFIG } from './config.js';
import { esc } from './ui.js';

const mix = (hex, to, t) => {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const a = p(hex), b = p(to);
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
};

export function storefront() {
  const n = esc(CONFIG.name);
  const slats = (x0) => Array.from({ length: 7 }, (_, i) => `<rect x="${x0 + 3 + i * 7}" y="112" width="4" height="326" rx="1" fill="#9a6643"/>`).join('');
  const scallops = Array.from({ length: 16 }, (_, i) => `<path d="M${72 + i * 16} 236a8 8 0 0 0 16 0z" fill="${i % 2 ? '#efe6d3' : '#5f7b62'}"/>`).join('');
  const lamp = (x) => `<line x1="${x}" y1="250" x2="${x}" y2="272" stroke="#6b4430" stroke-width="1.5"/><path d="M${x - 7} 278a7 7 0 0 1 14 0z" fill="#3a261b"/><circle cx="${x}" cy="279" r="2.6" fill="#fff4d8"/>`;
  const cups = (x, y) => Array.from({ length: 4 }, (_, i) => `<rect x="${x + i * 13}" y="${y - 9}" width="8" height="9" rx="2" fill="#f7ead6" opacity=".85"/>`).join('');
  return `<svg viewBox="0 0 400 520" role="img" aria-label="رسم لواجهة ${n} وقت المغرب" preserveAspectRatio="xMidYMid slice">
<defs>
<linearGradient id="sf-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eaa77c"/><stop offset="1" stop-color="#f6dcbf"/></linearGradient>
<linearGradient id="sf-glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe2a8"/><stop offset="1" stop-color="#e99a55"/></linearGradient>
<linearGradient id="sf-wall" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ecd7b8"/><stop offset="1" stop-color="#dcc09b"/></linearGradient>
<radialGradient id="sf-halo"><stop offset="0" stop-color="#ffd99c" stop-opacity=".75"/><stop offset="1" stop-color="#ffd99c" stop-opacity="0"/></radialGradient>
<pattern id="sf-stripe" width="32" height="10" patternUnits="userSpaceOnUse"><rect width="16" height="10" fill="#5f7b62"/><rect x="16" width="16" height="10" fill="#efe6d3"/></pattern>
<clipPath id="sf-potL"><path d="M28 404h52l-6 48H34z"/></clipPath>
<clipPath id="sf-potR"><path d="M320 404h52l-6 48h-40z"/></clipPath>
</defs>
<rect width="400" height="520" fill="url(#sf-sky)"/>
<circle cx="86" cy="64" r="70" fill="#ffe7c2" opacity=".55"/>
<g fill="#d99a73" opacity=".7">
<path d="M352 70c2-22 4-40 10-58l4 1c-5 18-7 36-8 57z"/>
<path d="M362 14c-14-6-30-2-38 8 12-4 24-4 36 0-10 2-20 8-26 16 12-8 22-12 30-12-4 6-6 14-6 20 6-8 10-14 14-18 2 8 8 14 14 16-2-8-6-14-10-18 10 0 18 4 24 10-4-10-14-16-26-16 8-6 18-8 28-6-12-6-26-4-36 2z"/>
<path d="M26 70c1-16 3-30 8-44l3 1c-4 14-6 27-7 43z"/>
<path d="M34 28c-10-5-22-2-28 5 9-3 18-3 26 0-8 2-14 6-18 12 9-6 16-8 22-8-2 5-3 10-3 15 4-6 7-10 10-13 2 6 6 10 10 12-1-6-4-10-7-13 7 0 13 3 17 7-3-7-10-11-19-11 6-4 13-6 20-4-8-5-19-3-26 2z"/>
</g>
<rect y="70" width="400" height="380" fill="url(#sf-wall)"/>
<g stroke="#d3b58e" stroke-width="1" opacity=".55"><path d="M0 120h20M380 160h20M0 200h20M380 300h20M0 360h20"/></g>
<rect y="56" width="400" height="22" fill="#d2b38b"/>
<rect y="56" width="400" height="3" fill="#f3e3c9"/>
<rect y="78" width="400" height="8" fill="#000" opacity=".07"/>
<rect x="18" y="108" width="54" height="334" rx="3" fill="#7f5236"/>${slats(18)}
<rect x="328" y="108" width="54" height="334" rx="3" fill="#7f5236"/>${slats(328)}
<rect x="104" y="100" width="200" height="76" rx="4" fill="#000" opacity=".12"/>
<rect x="100" y="94" width="200" height="76" rx="4" fill="#6f4429"/>
<rect x="107" y="101" width="186" height="62" rx="2" fill="none" stroke="#a8774f" stroke-width="1.5"/>
<text x="200" y="138" text-anchor="middle" font-family="'Reem Kufi','Readex Pro',sans-serif" font-size="34" font-weight="700" fill="#f6e7cf">${n}</text>
<text x="200" y="156" text-anchor="middle" font-family="'Readex Pro',sans-serif" font-size="11" fill="#e2c9a6">${esc(CONFIG.kind)}</text>
<path d="M72 236h256l-6 18H78z" fill="#000" opacity=".14"/>
<rect x="86" y="236" width="228" height="208" fill="#4a2e20"/>
<rect x="96" y="250" width="62" height="150" fill="url(#sf-glass)"/>
<rect x="242" y="250" width="62" height="150" fill="url(#sf-glass)"/>
<rect x="166" y="248" width="33" height="186" fill="url(#sf-glass)"/>
<rect x="201" y="248" width="33" height="186" fill="url(#sf-glass)"/>
<g opacity=".55" fill="#9c5a2c"><rect x="96" y="318" width="62" height="3"/><rect x="96" y="352" width="62" height="3"/><rect x="242" y="362" width="62" height="38"/></g>
${cups(101, 318)}${cups(101, 352)}
<rect x="250" y="350" width="10" height="12" rx="2" fill="#f7ead6" opacity=".8"/><rect x="284" y="346" width="12" height="16" rx="3" fill="#3a261b" opacity=".55"/>
${lamp(112)}${lamp(142)}${lamp(258)}${lamp(288)}${lamp(183)}${lamp(217)}
<g fill="#fff" opacity=".2"><path d="M96 300l40-50h14l-54 66z"/><path d="M242 300l40-50h14l-54 66z"/><path d="M166 330l33-50v20l-33 48z"/></g>
<rect x="96" y="330" width="62" height="4" fill="#4a2e20"/><rect x="242" y="330" width="62" height="4" fill="#4a2e20"/>
<rect x="96" y="400" width="62" height="34" fill="#6b4430"/><rect x="242" y="400" width="62" height="34" fill="#6b4430"/>
<rect x="190" y="320" width="3" height="40" rx="1.5" fill="#2c1b12"/><rect x="207" y="320" width="3" height="40" rx="1.5" fill="#2c1b12"/>
<path d="M88 196h224l16 40H72z" fill="url(#sf-stripe)"/>
<path d="M88 196h224l2 5H86z" fill="#fff" opacity=".25"/>
${scallops}
<circle cx="78" cy="268" r="44" fill="url(#sf-halo)"/><circle cx="322" cy="268" r="44" fill="url(#sf-halo)"/>
<g fill="#2f2019"><rect x="74" y="246" width="2" height="12"/><rect x="69" y="256" width="16" height="4" rx="1"/><rect x="71" y="260" width="12" height="18" rx="2"/><rect x="324" y="246" width="2" height="12"/><rect x="315" y="256" width="16" height="4" rx="1"/><rect x="317" y="260" width="12" height="18" rx="2"/></g>
<rect x="73.5" y="263" width="7" height="12" fill="#ffd48a"/><rect x="319.5" y="263" width="7" height="12" fill="#ffd48a"/>
<rect y="442" width="400" height="78" fill="#cfae86"/>
<rect y="442" width="400" height="4" fill="#b8956b"/>
<g stroke="#bb9a72" stroke-width="1"><path d="M0 480h400M60 446v74M140 446v74M260 446v74M340 446v74"/></g>
<rect x="150" y="442" width="100" height="12" fill="#a98660"/>
<rect x="150" y="442" width="100" height="3" fill="#e6cda9"/>
<ellipse cx="74" cy="458" rx="40" ry="7" fill="#5a2f14" opacity=".2"/>
<ellipse cx="366" cy="458" rx="40" ry="7" fill="#5a2f14" opacity=".2"/>
<path d="M54 404c-1-14 1-26 4-36" stroke="#6b4a30" stroke-width="3" fill="none"/>
<g><ellipse cx="44" cy="356" rx="26" ry="20" fill="#56714f"/><ellipse cx="66" cy="344" rx="24" ry="22" fill="#5f7d57"/><ellipse cx="52" cy="330" rx="20" ry="16" fill="#6f8c66"/><ellipse cx="46" cy="340" rx="12" ry="9" fill="#98b088"/><ellipse cx="62" cy="328" rx="9" ry="6" fill="#a9bf96"/></g>
<g clip-path="url(#sf-potL)"><rect x="28" y="404" width="52" height="48" fill="#a9583a"/><rect x="28" y="404" width="24" height="48" fill="#c26e4a"/></g>
<rect x="25" y="400" width="58" height="8" rx="2" fill="#b9643f"/><rect x="25" y="400" width="58" height="2" fill="#dc8f69"/>
<g><ellipse cx="346" cy="352" rx="18" ry="52" fill="#4f6a4a"/><ellipse cx="340" cy="346" rx="10" ry="40" fill="#66845e"/><ellipse cx="336" cy="334" rx="4" ry="22" fill="#8fab80"/></g>
<g clip-path="url(#sf-potR)"><rect x="320" y="404" width="52" height="48" fill="#a9583a"/><rect x="320" y="404" width="24" height="48" fill="#c26e4a"/></g>
<rect x="317" y="400" width="58" height="8" rx="2" fill="#b9643f"/><rect x="317" y="400" width="58" height="2" fill="#dc8f69"/>
</svg>`;
}

const shadow = '<ellipse cx="60" cy="108" rx="38" ry="6" fill="#3a2412" opacity=".14"/>';

const ART = {
  hot: (c) => `${shadow}
<ellipse cx="58" cy="100" rx="40" ry="8" fill="#efe6d8"/><ellipse cx="58" cy="98" rx="40" ry="7" fill="#fbf7f0"/>
<path d="M86 58c14-2 18 18 2 22" fill="none" stroke="#e6dccd" stroke-width="7" stroke-linecap="round"/>
<path d="M28 52h60c0 24-6 44-30 44S28 76 28 52z" fill="#fbf7f0"/>
<path d="M58 52h30c0 24-6 44-30 44z" fill="#e9dfd0"/>
<ellipse cx="58" cy="52" rx="30" ry="7" fill="#efe6d8"/>
<ellipse cx="58" cy="52.5" rx="26" ry="5.2" fill="${c}"/>
<path d="M53 50.5c2-2 5-1 5 1 0-2 3-3 5-1 1.5 2-3 4.5-5 5.5-2-1-6.5-3.5-5-5.5z" fill="${mix(c, '#ffffff', 0.75)}"/>
<path d="M48 40c-4-6 4-8 0-14M60 38c-4-6 4-8 0-14M72 40c-4-6 4-8 0-14" fill="none" stroke="#a58c74" stroke-width="2" stroke-linecap="round" opacity=".35"/>`,
  iced: (c) => `${shadow}
<path d="M36 24h48l-6 82H42z" fill="#ffffff" opacity=".35"/>
<path d="M39.5 54h41l-3.4 50H42.9z" fill="${c}"/>
<path d="M38 36h44l-1.4 22H39.4z" fill="${mix(c, '#fff8ee', 0.7)}"/>
<path d="M39.4 56c8 3 16-2 21 1s14 2 20-1v4H39.4z" fill="${mix(c, '#fff8ee', 0.4)}"/>
<g fill="#fff" opacity=".6"><rect x="44" y="38" width="14" height="13" rx="3" transform="rotate(-12 51 44)"/><rect x="60" y="42" width="13" height="12" rx="3" transform="rotate(10 66 48)"/><rect x="50" y="64" width="12" height="11" rx="3" transform="rotate(18 56 70)" opacity=".5"/></g>
<rect x="64" y="8" width="5" height="62" rx="2.5" fill="#6d8a6f" transform="rotate(12 66 40)"/>
<path d="M36 24h48l-6 82H42z" fill="none" stroke="#fff" stroke-width="2" opacity=".85"/>
<path d="M42 28l4 74" stroke="#fff" stroke-width="3" opacity=".5" stroke-linecap="round"/>`,
  cake: (c) => `${shadow}
<ellipse cx="60" cy="98" rx="46" ry="10" fill="#efe6d8"/><ellipse cx="60" cy="96" rx="46" ry="9" fill="#fbf7f0"/>
<path d="M22 66l66-14 12 8-66 16z" fill="${mix(c, '#3a1d0c', 0.35)}"/>
<path d="M22 66l12 10v20l-12-8z" fill="${mix(c, '#3a1d0c', 0.2)}"/>
<path d="M34 76l66-16v22l-66 14z" fill="${c}"/>
<path d="M34 86l66-14" stroke="${mix(c, '#ffffff', 0.45)}" stroke-width="3"/>
<path d="M40 74c4 6 8 6 10 0 3 8 7 8 9-2 3 6 7 6 9-2" fill="none" stroke="${mix(c, '#3a1d0c', 0.55)}" stroke-width="3" stroke-linecap="round"/>`,
  croissant: (c) => `${shadow}
<path d="M18 80c4-26 26-44 42-44s38 18 42 44c-8 4-14 0-18-6-6 8-14 10-24 10s-18-2-24-10c-4 6-10 10-18 6z" fill="${c}"/>
<path d="M60 36c-10 0-18 10-18 24 0 10 6 20 18 24 12-4 18-14 18-24 0-14-8-24-18-24z" fill="${mix(c, '#fff4dc', 0.25)}"/>
<path d="M42 58c-6-10-12-12-18-6M78 58c6-10 12-12 18-6M60 40v40M50 44c-2 10-2 22 2 34M70 44c2 10 2 22-2 34" fill="none" stroke="${mix(c, '#5a2c0c', 0.45)}" stroke-width="2" stroke-linecap="round" opacity=".6"/>
<path d="M54 42c-4 4-6 10-6 16" stroke="#fff" stroke-width="3" opacity=".35" fill="none" stroke-linecap="round"/>`,
  cookie: (c) => `${shadow}
<circle cx="60" cy="62" r="38" fill="${mix(c, '#5a2c0c', 0.15)}"/>
<circle cx="58" cy="60" r="36" fill="${c}"/>
<g fill="#3b2214"><ellipse cx="44" cy="48" rx="5" ry="4"/><ellipse cx="66" cy="44" rx="4" ry="3"/><ellipse cx="72" cy="66" rx="5" ry="4"/><ellipse cx="50" cy="72" rx="4" ry="3.5"/><ellipse cx="60" cy="58" rx="3" ry="2.5"/><ellipse cx="38" cy="62" rx="3" ry="2.5"/><ellipse cx="62" cy="82" rx="3.5" ry="3"/></g>
<path d="M30 52c4-12 14-20 26-22" stroke="#fff" stroke-width="3" opacity=".3" fill="none" stroke-linecap="round"/>`,
  dallah: (c) => `${shadow}
<path d="M40 102h36l-4-8H44z" fill="${mix(c, '#5a3a0c', 0.3)}"/>
<path d="M44 94c-8-10-8-28 2-38h24c10 10 10 28 2 38z" fill="${c}"/>
<path d="M58 56h12c10 10 10 28 2 38H58z" fill="${mix(c, '#5a3a0c', 0.22)}"/>
<path d="M46 56l4-12h16l4 12z" fill="${mix(c, '#5a3a0c', 0.12)}"/>
<path d="M50 44c0-10 16-10 16 0z" fill="${c}"/><circle cx="58" cy="32" r="3" fill="${c}"/>
<path d="M46 62c-8-2-14-10-18-22l-4 2c4 14 10 24 22 26z" fill="${mix(c, '#5a3a0c', 0.1)}"/>
<path d="M72 60c10 0 12 20 2 26" fill="none" stroke="${mix(c, '#5a3a0c', 0.3)}" stroke-width="4" stroke-linecap="round"/>
<path d="M50 64c-2 8-2 16 2 24" stroke="#fff" stroke-width="3" opacity=".35" fill="none" stroke-linecap="round"/>
<path d="M84 92h16l-2 10H86z" fill="#fbf7f0"/><ellipse cx="92" cy="92" rx="8" ry="2" fill="#a0763b"/>`,
};

export function itemArt(item) {
  const f = ART[item.art] ?? ART.hot;
  return `<svg viewBox="0 0 120 120" aria-hidden="true">${f(/^#[0-9a-f]{6}$/i.test(item.color) ? item.color : '#c9a27e')}</svg>`;
}
export const ART_KINDS = [
  ['hot', 'كوب حار'], ['iced', 'كوب بارد'], ['cake', 'كيك'], ['croissant', 'كرواسون'], ['cookie', 'كوكيز'], ['dallah', 'دلّة'],
];
