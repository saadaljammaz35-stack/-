/* SAHM — من نجد · cup viewer
   Geometry is built from the same millimetre spec as the dieline; the artwork is painted from the same flat-blank vectors
   that go into the print files, then mapped with uv = position on the flat blank. 1 scene unit = 100 mm. */
{
  const T = THREE,
    D = JSON.parse(document.getElementById('art').textContent),
    KEYS = Object.keys(D);
  const $ = (s) => document.querySelector(s),
    RAD = Math.PI / 180,
    U = 0.01,
    mod = (a, n) => ((a % n) + n) % n;
  const still = matchMedia('(prefers-reduced-motion:reduce)').matches,
    coarse = matchMedia('(pointer:coarse)').matches;
  const lerp = (a, b, t) => a + (b - a) * t,
    clamp = (v, a, b) => Math.min(b, Math.max(a, v)),
    line = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));

  /* ---------------------------------------------------------------- lighting presets */
  const LIGHTS = {
    najd: {
      name: 'شمس نجد',
      bg: ['#E3BE92', '#D3A97B', '#C9A47B'],
      glow: '#F6DDB4',
      top: [0.44, 0.45, 0.47],
      mid: [0.78, 0.72, 0.64],
      bot: [0.5, 0.42, 0.34],
      L: [
        [-0.62, 0.72, 0.5, 0.9],
        [0.9, 0.2, 0.1, 0.86],
      ],
      C: [
        [1.7, 1.55, 1.35],
        [0.2, 0.18, 0.16],
      ],
      dir: [-0.66, 0.8, 0.74],
      col: '#FFEEDA',
      pow: 2.3,
      soft: 5,
      sh: 0.3,
      fronds: true,
      exp: 1.0,
    },
    studio: {
      name: 'استوديو',
      bg: ['#FBF6EA', '#F2E8D4', '#E6D7BC'],
      glow: '#FFFDF6',
      top: [0.95, 0.94, 0.92],
      mid: [0.62, 0.61, 0.59],
      bot: [0.55, 0.51, 0.45],
      L: [
        [-1, 0.45, 0.45, 0.74],
        [1, 0.35, 0.15, 0.84],
      ],
      C: [
        [1.15, 1.13, 1.1],
        [0.8, 0.78, 0.76],
      ],
      dir: [-0.45, 1.2, 0.8],
      col: '#FFF8EE',
      pow: 1.15,
      soft: 7,
      sh: 0.22,
      fronds: false,
      exp: 0.98,
    },
    ghroob: {
      name: 'غروب',
      bg: ['#5A2321', '#A65D38', '#8E4B31'],
      glow: '#D98A52',
      top: [0.2, 0.12, 0.13],
      mid: [0.8, 0.5, 0.36],
      bot: [0.36, 0.24, 0.19],
      L: [
        [1, 0.22, 0.28, 0.88],
        [-1, 0.4, 0.5, 0.8],
      ],
      C: [
        [3.0, 2.0, 1.25],
        [0.5, 0.38, 0.33],
      ],
      dir: [1.0, 0.46, 0.72],
      col: '#FFD9B4',
      pow: 2.35,
      soft: 5,
      sh: 0.42,
      fronds: true,
      exp: 1.05,
    },
  };
  const LKEYS = Object.keys(LIGHTS);

  /* ---------------------------------------------------------------- state */
  const S = {
    size: '8oz',
    two: false,
    light: 'najd',
    lid: true,
    spin: false,
    close: false,
  };
  const cur = { A: still ? 0 : -70, P: 9, Z: 1, Y: 0, lid: 0 },
    tgt = { A: 0, P: 9, Z: 1, Y: 0, lid: 0 };
  let vel = 0,
    drag = null;

  /* ---------------------------------------------------------------- painting */
  function paint(k, two, px) {
    const s = D[k],
      pp = Math.min(
        px / s.PW,
        px / s.PH,
        Math.sqrt((coarse ? 15e6 : 26e6) / (s.PW * s.PH)),
      ),
      c = document.createElement('canvas');
    c.width = Math.round(s.PW * pp);
    c.height = Math.round(s.PH * pp);
    const g = c.getContext('2d');
    g.fillStyle = '#E5C49A';
    g.fillRect(0, 0, c.width, c.height);
    g.scale(c.width / s.PW / 100, c.height / s.PH / 100);
    for (const [a, b, d] of s.art) {
      g.fillStyle = two ? b : a;
      g.fill(new Path2D(d));
    }
    return c;
  }
  /* unroll the blank back into a straight 360° panorama for the strip (same vectors, inverse cone mapping) */
  function unroll(d, s) {
    const P = new Path2D();
    let x = 0,
      y = 0,
      sx = 0,
      sy = 0;
    const f = (u, v) => {
      const a = u / 100 - s.ox,
        b = s.oy - v / 100;
      return [
        Math.atan2(a, b) * s.rref + s.W / 2,
        s.rref * Math.log(Math.hypot(a, b) / s.rb),
      ];
    };
    for (const [, k, t] of d.matchAll(/([Mlcz])([^Mlcz]*)/g)) {
      if (k === 'z') {
        P.closePath();
        x = sx;
        y = sy;
        continue;
      }
      const n = (t.match(/-?\d+/g) || []).map(Number);
      if (k === 'M') {
        x = sx = n[0];
        y = sy = n[1];
        P.moveTo(...f(x, y));
      } else if (k === 'l')
        for (let i = 0; i < n.length; i += 2) {
          x += n[i];
          y += n[i + 1];
          P.lineTo(...f(x, y));
        }
      else
        for (let i = 0; i < n.length; i += 6) {
          const a = f(x + n[i], y + n[i + 1]),
            b = f(x + n[i + 2], y + n[i + 3]);
          x += n[i + 4];
          y += n[i + 5];
          P.bezierCurveTo(...a, ...b, ...f(x, y));
        }
    }
    return P;
  }
  const strip = $('#strip'),
    film = $('#strip i');
  let rev = 400,
    stripJob = 0;
  function paintStrip() {
    const s = D[S.size],
      h = strip.clientHeight,
      top = s.Hp * 0.77,
      scale = h / top;
    rev = s.W * scale;
    const q = Math.min(3, devicePixelRatio || 1),
      c = document.createElement('canvas');
    c.width = Math.round(rev * q);
    c.height = Math.round(h * q);
    const g = c.getContext('2d');
    g.setTransform(c.width / s.W, 0, 0, -c.height / top, 0, c.height);
    for (const [a, b, d, skip] of s.art)
      if (!skip) {
        g.fillStyle = S.two ? b : a;
        g.fill(unroll(d, s));
      }
    const job = ++stripJob;
    film.style.width = strip.clientWidth + 2 * rev + 'px';
    film.style.backgroundSize = rev + 'px 100%';
    c.toBlob((b) => {
      if (job !== stripJob) return;
      const old = film.dataset.u,
        u = URL.createObjectURL(b);
      film.style.backgroundImage = `url(${u})`;
      film.dataset.u = u;
      if (old) setTimeout(() => URL.revokeObjectURL(old), 800);
    });
    moveStrip();
  }
  function moveStrip() {
    const X = (mod(cur.A, 360) / 360 + 0.25) * rev;
    film.style.transform = `translate3d(${(mod(strip.clientWidth / 2 - X, rev) - rev).toFixed(2)}px,0,0)`;
    const a = Math.round(mod(cur.A, 360)) % 360;
    if (strip.getAttribute('aria-valuenow') !== '' + a) {
      strip.setAttribute('aria-valuenow', a);
      for (const b of document.querySelectorAll('#angles button'))
        b.setAttribute(
          'aria-pressed',
          Math.abs(mod(cur.A - b.dataset.a + 180, 360) - 180) < 12,
        );
    }
  }

  /* ---------------------------------------------------------------- three.js scene */
  const canvas = $('#gl');
  let R = null;
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    depth: true,
    stencil: false,
    antialias: true,
    premultipliedAlpha: true,
    powerPreference: 'high-performance',
  });
  try {
    if (!gl) throw 0;
    R = new T.WebGLRenderer({ canvas, context: gl, antialias: true });
  } catch (e) {
    document.documentElement.classList.add('nogl');
  }
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(24, 1, 0.1, 60),
    turn = new T.Group(),
    lidG = new T.Group(),
    fronds = new T.Group();
  let mats = null,
    sun = null,
    ground = null,
    contact = null,
    body = null,
    envs = {},
    grain = null,
    maxTex = 4096;

  function geo(pos, nor, uv, uv1, idx) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('normal', new T.BufferAttribute(new Float32Array(nor), 3));
    g.setAttribute('uv', new T.BufferAttribute(new Float32Array(uv), 2));
    if (uv1) g.setAttribute('uv1', new T.BufferAttribute(new Float32Array(uv1), 2));
    g.setIndex(idx);
    return g;
  }
  const GR = 24; // one paper-grain tile = 24 mm
  /* printed wall: one column per step along the blank, from the glued edge X = 0 to X = W; the overlap is one board thickness proud */
  function wallGeo(s, n = 288) {
    const zz = [0, 0.12, 0.4, ...line(1.2, s.zv, 22)],
      pos = [],
      nor = [],
      uv = [],
      u1 = [],
      idx = [],
      ca = s.cos,
      sa = s.tan * s.cos,
      c = n + 1;
    const edge = (x) => {
      const u = clamp((12 - x) / 5, 0, 1);
      return u * u * (3 - 2 * u) * s.t;
    };
    for (const z of zz)
      for (let j = 0; j <= n; j++) {
        const X = (s.W * j) / n,
          az = (X / s.W - 0.25) * 2 * Math.PI,
          r3 = s.Rb + z * s.tan,
          rr = r3 + edge(X) - Math.max(0, 0.4 - z) ** 2 * 1.6,
          r = s.rb + z / s.cos,
          p = (X - s.W / 2) / s.rref;
        const sl = (((edge(X + 0.2) - edge(X - 0.2)) / 0.4) * s.W) / (2 * Math.PI * r3),
          S1 = Math.sin(az),
          C1 = Math.cos(az);
        pos.push(rr * S1 * U, z * U, rr * C1 * U);
        nor.push(ca * S1 - sl * C1, -sa, ca * C1 + sl * S1);
        uv.push((r * Math.sin(p) + s.ox) / s.PW, 1 - (s.oy - r * Math.cos(p)) / s.PH);
        u1.push(X / GR, z / GR);
      }
    for (let i = 0; i < zz.length - 1; i++)
      for (let j = 0; j < n; j++) {
        const a = i * c + j;
        idx.push(a, a + 1, a + c + 1, a, a + c + 1, a + c);
      }
    return geo(pos, nor, uv, u1, idx);
  }
  /* raw board edge of the side seam (270°) */
  function seamGeo(s) {
    const az = -Math.PI / 2,
      f = (z) => s.Rb + z * s.tan,
      pos = [],
      S1 = Math.sin(az),
      C1 = Math.cos(az);
    for (const [z, d] of [
      [0, -0.02],
      [0, s.t],
      [s.zv, s.t],
      [s.zv, -0.02],
    ])
      pos.push((f(z) + d) * S1 * U, z * U, (f(z) + d) * C1 * U);
    const n = [-C1, 0, S1];
    return geo(
      pos,
      [...n, ...n, ...n, ...n],
      [0, 0, 1, 0, 1, 1, 0, 1],
      [0, 0, 0, 0, 0, 4, 0, 4],
      [0, 1, 2, 0, 2, 3, 2, 1, 0, 3, 2, 0],
    );
  }
  function lathe(p, seg = 160, flip = false, crease = 40) {
    const f = flip ? -1 : 1,
      N = [],
      rows = [];
    let v = 0;
    const lim = Math.cos(crease * RAD);
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i + 1][0] - p[i][0],
        b = p[i + 1][1] - p[i][1],
        l = Math.hypot(a, b) || 1;
      N.push([(f * b) / l, (-f * a) / l, l]);
    }
    p.forEach((q, i) => {
      if (i) v += N[i - 1][2];
      const a = N[i - 1] || N[0],
        b = N[i] || a;
      if (i && i < p.length - 1 && a[0] * b[0] + a[1] * b[1] < lim) {
        rows.push([q, a, v]);
        rows.push([q, b, v, 1]);
      } else {
        const x = a[0] + b[0],
          y = a[1] + b[1],
          l = Math.hypot(x, y) || 1;
        rows.push([q, [x / l, y / l], v]);
      }
    });
    const pos = [],
      nor = [],
      uv = [],
      idx = [],
      c = seg + 1;
    for (const [q, n, w] of rows)
      for (let j = 0; j <= seg; j++) {
        const a = (j / seg) * 2 * Math.PI,
          s = Math.sin(a),
          k = Math.cos(a);
        pos.push(q[0] * s * U, q[1] * U, q[0] * k * U);
        nor.push(n[0] * s, n[1], n[0] * k);
        uv.push((Math.max(1, Math.round((2 * Math.PI * q[0]) / GR)) * j) / seg, w / GR);
      }
    for (let i = 0; i < rows.length - 1; i++)
      if (!rows[i + 1][3])
        for (let j = 0; j < seg; j++) {
          const a = i * c + j;
          flip
            ? idx.push(a, a + c + 1, a + 1, a, a + c, a + c + 1)
            : idx.push(a, a + 1, a + c + 1, a, a + c + 1, a + c);
        }
    return geo(pos, nor, uv, uv, idx);
  }
  const arc = (cx, cz, r, a0, a1, n) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const a = (a0 + ((a1 - a0) * i) / n) * RAD;
      return [cx + r * Math.cos(a), cz + r * Math.sin(a)];
    });
  function lidProfile(s) {
    const r = s.rim / 2,
      H = s.H,
      g = clamp(r / 40, 0.8, 1),
      zs = H - s.roll - 7;
    const P = [
      [r + 1.3, zs + 0.1],
      [r + 1.95, zs],
      [r + 1.9, zs + 0.45],
      [r + 1.2, zs + 1.15],
      ...arc(r + 0.35, zs + 2.9, 1.25, -50, 62, 10),
      [r + 0.55, zs + 4.45],
      ...arc(r - 1.15, H - 1.35, 2.75, -48, 88, 16),
    ];
    const r1 = r - 3.6,
      h = 10.6 * g,
      r2 = r1 - 2.35 * g,
      zt = H + h,
      ra = 2.3,
      r3 = r2 - ra - 1;
    P.push([r1 + 1.1, H + 1.32], [r1 + 0.35, H + 1.55], [r1 - 0.05, H + 2.3]);
    for (const u of [0.25, 0.5, 0.75, 1])
      P.push([r1 + (r2 - r1) * u, H + 2.3 + (h - 4.4) * u]);
    P.push(
      ...arc(r2 - ra + 0.05, zt - ra, ra, 8, 100, 12),
      [r3 - 0.9, zt - 0.12],
      [r3 - 1.7, zt - 0.65],
      [r3 - 2.3, zt - 1.5],
      [r3 - 3.1, zt - 1.95],
      [r3 - 4.4, zt - 2.05],
    );
    return { P, rp: r3 - 4.4, zp: zt - 2.05, top: zt };
  }
  /* recessed lid panel with a real sip hole (over the phrase side) and a vent */
  function panelGeo(rp, zp) {
    const sh = new T.Shape();
    sh.absarc(0, 0, rp * U, 0, 2 * Math.PI, false);
    const sip = new T.Path(),
      e = 2 / 2.6;
    for (let i = 0; i <= 48; i++) {
      const w = (-2 * Math.PI * i) / 48,
        c = Math.cos(w),
        q = Math.sin(w),
        x = Math.sign(c) * Math.abs(c) ** e * 6.2,
        y = rp - 3.6 + Math.sign(q) * Math.abs(q) ** e * 2.3;
      i ? sip.lineTo(x * U, y * U) : sip.moveTo(x * U, y * U);
    }
    const vent = new T.Path();
    vent.absarc(0, -(rp - 4) * U, 0.9 * U, 0, 2 * Math.PI, true);
    sh.holes.push(sip, vent);
    const g = new T.ExtrudeGeometry(sh, {
      depth: 0.62 * U,
      bevelEnabled: false,
      curveSegments: 72,
    });
    g.rotateX(-Math.PI / 2);
    g.translate(0, (zp - 0.62) * U, 0);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, uv.getX(i) / U / GR, uv.getY(i) / U / GR);
    g.setAttribute('uv1', uv);
    return g;
  }
  /* tileable paper relief -> normal map */
  function grainMap(n = 512) {
    const H = new Float32Array(n * n);
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const [cells, amp] of [
      [24, 1],
      [52, 0.8],
      [110, 0.62],
      [200, 0.4],
    ]) {
      const L = Float32Array.from({ length: cells * cells }, rnd),
        sm = (t) => t * t * (3 - 2 * t);
      for (let y = 0; y < n; y++) {
        const fy = (y / n) * cells,
          y0 = fy | 0,
          ty = sm(fy - y0),
          a = y0 * cells,
          b = ((y0 + 1) % cells) * cells;
        for (let x = 0; x < n; x++) {
          const fx = (x / n) * cells,
            x0 = fx | 0,
            tx = sm(fx - x0),
            x1 = (x0 + 1) % cells;
          H[y * n + x] +=
            amp * lerp(lerp(L[a + x0], L[a + x1], tx), lerp(L[b + x0], L[b + x1], tx), ty);
        }
      }
    }
    const o = new Uint8Array(n * n * 4),
      at = (x, y) => H[mod(y, n) * n + mod(x, n)];
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const dx = at(x - 1, y) - at(x + 1, y),
          dy = at(x, y - 1) - at(x, y + 1),
          l = Math.hypot(dx, dy, 1),
          i = (y * n + x) * 4;
        o[i] = ((dx / l) * 0.5 + 0.5) * 255;
        o[i + 1] = ((dy / l) * 0.5 + 0.5) * 255;
        o[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
        o[i + 3] = 255;
      }
    const t = new T.DataTexture(o, n, n, T.RGBAFormat);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.magFilter = T.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.channel = 1;
    t.needsUpdate = true;
    return t;
  }
  /* drink surface */
  function coffeeTex(k) {
    const c = document.createElement('canvas'),
      n = (c.width = c.height = 768),
      g = c.getContext('2d'),
      m = n / 2;
    let seed = 5;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const base = {
        '4oz': ['#7A4522', '#4A2411'],
        '6oz': ['#B98351', '#8A5227'],
        '8oz': ['#EAD6B8', '#B98452'],
        '12oz': ['#BE8B59', '#8E562B'],
        '16oz': ['#2B130B', '#4A2412'],
      }[k],
      G = g.createRadialGradient(m, m, n * 0.1, m, m, m);
    G.addColorStop(0, base[0]);
    G.addColorStop(0.86, base[0]);
    G.addColorStop(1, base[1]);
    g.fillStyle = G;
    g.fillRect(0, 0, n, n);
    const milk = '#F3E6CF',
      heart = (y, w, h) => {
        g.beginPath();
        g.moveTo(m, y + h);
        g.bezierCurveTo(
          m - w * 1.35,
          y + h * 0.15,
          m - w * 0.75,
          y - h * 0.75,
          m,
          y - h * 0.18,
        );
        g.bezierCurveTo(m + w * 0.75, y - h * 0.75, m + w * 1.35, y + h * 0.15, m, y + h);
        g.fill();
      };
    if (k === '4oz')
      for (let i = 0; i < 900; i++) {
        g.fillStyle = `rgba(${(170 + rnd() * 50) | 0},${(105 + rnd() * 35) | 0},55,.10)`;
        const a = rnd() * 6.283,
          r = m * Math.sqrt(rnd());
        g.beginPath();
        g.ellipse(
          m + r * Math.cos(a),
          m + r * Math.sin(a),
          6 + rnd() * 34,
          3 + rnd() * 9,
          a + 1.57,
          0,
          6.283,
        );
        g.fill();
      }
    if (k === '6oz') {
      g.fillStyle = milk;
      heart(m - n * 0.03, n * 0.17, n * 0.2);
    }
    if (k === '12oz') {
      for (let i = 0; i < 4; i++) {
        const y = m + n * (0.17 - i * 0.125),
          w = n * (0.29 - i * 0.035);
        g.strokeStyle = milk;
        g.lineWidth = n * 0.042;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(m - w, y - n * 0.06);
        g.quadraticCurveTo(m - w * 0.4, y + n * 0.11, m, y + n * 0.115);
        g.quadraticCurveTo(m + w * 0.4, y + n * 0.11, m + w, y - n * 0.06);
        g.stroke();
      }
      g.fillStyle = milk;
      heart(m - n * 0.29, n * 0.075, n * 0.085);
    }
    if (k === '8oz')
      for (let i = 0; i < 2600; i++) {
        const a = rnd() * 6.283,
          r = m * 0.74 * Math.sqrt(rnd());
        g.fillStyle = `rgba(110,62,32,${0.12 + rnd() * 0.4})`;
        g.beginPath();
        g.arc(m + r * Math.cos(a), m + r * Math.sin(a), 0.8 + rnd() * 2.2, 0, 6.283);
        g.fill();
      }
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    return t;
  }
  /* date-palm fronds: never drawn, they only throw their shadow */
  function frondGeo(L, leaf, n, bend, droop, seed) {
    const pos = [],
      idx = [];
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5,
      P = (u) => [u * L, L * bend * (0.55 * u - u * u), 0];
    const band = (pts, side) => {
      const b = pos.length / 3;
      for (const [p, w] of pts)
        pos.push(
          p[0] - side[0] * w,
          p[1] - side[1] * w,
          p[2] - side[2] * w,
          p[0] + side[0] * w,
          p[1] + side[1] * w,
          p[2] + side[2] * w,
        );
      for (let i = 0; i < pts.length - 1; i++) {
        const a = b + 2 * i;
        idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
      }
    };
    band(
      line(0, 1, 20).map((u) => [P(u), lerp(0.016, 0.004, u)]),
      [0, 0, 1],
    );
    for (let i = 0; i < n; i++) {
      const u = 0.12 + (0.88 * i) / (n - 1),
        l =
          leaf *
          Math.sin(Math.PI * Math.min(1, u * 0.86 + 0.16)) ** 0.55 *
          (1 + rnd() * 0.16),
        w = 0.0095 * (1 + rnd() * 0.3),
        o = P(u);
      for (const sd of [-1, 1]) {
        const an = (38 + 16 * (1 - u) + rnd() * 9) * RAD,
          d = [Math.cos(an), 0.22 + rnd() * 0.16, sd * Math.sin(an)],
          sl = Math.hypot(d[0], d[2]),
          side = [-d[2] / sl, 0, d[0] / sl];
        band(
          [0, 0.3, 0.6, 0.85, 1].map((t, j) => [
            [
              o[0] + d[0] * l * t,
              o[1] + d[1] * l * t - droop * l * t * t * 0.6,
              o[2] + d[2] * l * t,
            ],
            w * [0.5, 1, 0.9, 0.55, 0.06][j],
          ]),
          side,
        );
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(pos), 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }
  function env(k) {
    if (envs[k]) return envs[k].texture;
    const L = LIGHTS[k],
      v = (a) => new T.Vector3(...a);
    const m = new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        t: { value: v(L.top) },
        m: { value: v(L.mid) },
        b: { value: v(L.bot) },
        L: {
          value: L.L.map(
            (a) => new T.Vector4(...v(a.slice(0, 3)).normalize().toArray(), a[3]),
          ),
        },
        C: { value: L.C.map(v) },
      },
      vertexShader:
        'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:
        'varying vec3 d;uniform vec3 t,m,b;uniform vec4 L[2];uniform vec3 C[2];void main(){vec3 v=normalize(d);vec3 c=v.y>0.?mix(m,t,pow(v.y,.6)):mix(m,b,pow(-v.y,.45));for(int i=0;i<2;i++)c+=C[i]*smoothstep(L[i].w-.07,L[i].w+.05,dot(v,L[i].xyz));gl_FragColor=vec4(c,1.);}',
    });
    const s = new T.Scene(),
      g = new T.SphereGeometry(5, 48, 32);
    s.add(new T.Mesh(g, m));
    const p = new T.PMREMGenerator(R);
    envs[k] = p.fromScene(s, 0, 0.1, 20);
    p.dispose();
    g.dispose();
    m.dispose();
    return envs[k].texture;
  }
  function backdrop(k) {
    const L = LIGHTS[k],
      c = document.createElement('canvas'),
      w = (c.width = 360),
      h = (c.height = 640),
      g = c.getContext('2d'),
      G = g.createLinearGradient(0, 0, 0, h);
    G.addColorStop(0, L.bg[0]);
    G.addColorStop(0.58, L.bg[1]);
    G.addColorStop(1, L.bg[2]);
    g.fillStyle = G;
    g.fillRect(0, 0, w, h);
    const q = g.createRadialGradient(w * 0.5, h * 0.4, 0, w * 0.5, h * 0.4, h * 0.42);
    q.addColorStop(0, L.glow + 'B0');
    q.addColorStop(1, L.glow + '00');
    g.fillStyle = q;
    g.fillRect(0, 0, w, h);
    const I = g.getImageData(0, 0, w, h);
    for (let i = 0; i < I.data.length; i += 4) {
      // eslint-disable-next-line no-restricted-properties -- paper grain only, nothing secret
      const n = Math.random() * 2.4 - 1.2;
      I.data[i] += n;
      I.data[i + 1] += n;
      I.data[i + 2] += n;
    }
    g.putImageData(I, 0, 0);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    return t;
  }
  function init3d() {
    R.outputColorSpace = T.SRGBColorSpace;
    R.toneMapping = T.NeutralToneMapping;
    R.shadowMap.enabled = true;
    R.shadowMap.type = T.PCFShadowMap;
    maxTex = Math.min(R.capabilities.maxTextureSize, coarse ? 4096 : 6144);
    grain = grainMap();
    const M = (color, rough, n, o = {}) =>
      new T.MeshPhysicalMaterial({
        color,
        roughness: rough,
        specularIntensity: 0.62,
        normalMap: grain,
        normalScale: new T.Vector2(n, n),
        ...o,
      });
    mats = {
      print: M('#ffffff', 0.57, 0.34),
      board: M('#F1E8D6', 0.75, 0.5, { side: T.DoubleSide }),
      liner: M('#F4EEE1', 0.42, 0.12),
      lid: M('#E5C49A', 0.62, 0.55, { side: T.DoubleSide }),
      coffee: new T.MeshPhysicalMaterial({ roughness: 0.24, specularIntensity: 0.8 }),
    };
    sun = new T.DirectionalLight('#fff', 2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(coarse ? 1536 : 2048, coarse ? 1536 : 2048);
    Object.assign(sun.shadow.camera, {
      left: -2.3,
      right: 2.3,
      top: 2.3,
      bottom: -2.3,
      near: 0.5,
      far: 12,
    });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.012;
    scene.add(sun, sun.target);
    sun.target.position.y = 0.5;
    ground = new T.Mesh(
      new T.PlaneGeometry(24, 24),
      new T.ShadowMaterial({ color: '#3B1410', opacity: 0.35 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d'),
      G = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    for (const [o, a] of [
      [0, 0.85],
      [0.44, 0.8],
      [0.52, 0.46],
      [0.62, 0.22],
      [0.8, 0.06],
      [1, 0],
    ])
      G.addColorStop(o, `rgba(40,12,10,${a})`);
    g.fillStyle = G;
    g.fillRect(0, 0, 256, 256);
    const ct = new T.CanvasTexture(c);
    ct.colorSpace = T.SRGBColorSpace;
    contact = new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.MeshBasicMaterial({
        map: ct,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    contact.rotation.x = -Math.PI / 2;
    contact.position.y = 0.0008;
    scene.add(contact);
    const ghost = new T.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      side: T.DoubleSide,
    });
    for (const [L, lf, n, x, y, z, rx, ry, rz, sd] of [
      [2.9, 0.6, 92, -1.45, 1.15, 0.1, 0.5, 0.25, -0.42, 7],
      [2.7, 0.54, 86, -1.6, 0.02, 0.4, 0.9, -0.2, 0.16, 23],
    ]) {
      const f = new T.Mesh(frondGeo(L, lf, n, 0.42, 0.3, sd), ghost);
      f.castShadow = true;
      f.frustumCulled = false;
      f.position.set(x, y, z);
      f.rotation.set(rx, ry, rz);
      fronds.add(f);
    }
    scene.add(fronds);
    turn.add(lidG);
    scene.add(turn);
  }
  let coffee = null,
    art = null,
    topZ = 106;
  function buildCup() {
    if (!R) return;
    const s = D[S.size];
    if (body) {
      turn.remove(body);
      body.traverse((o) => o.geometry && o.geometry.dispose());
    }
    lidG.traverse((o) => o.geometry && o.geometry.dispose());
    lidG.clear();
    body = new T.Group();
    const add = (g, m, to = body) => {
        const o = new T.Mesh(g, m);
        o.castShadow = o.receiveShadow = true;
        to.add(o);
        return o;
      },
      zb = 6.5,
      t = s.t,
      rw = (z) => s.Rb + z * s.tan;
    add(wallGeo(s), mats.print);
    add(seamGeo(s), mats.board).castShadow = false;
    const rc = s.rim / 2 - s.roll / 2,
      zc = s.H - s.roll / 2;
    add(
      lathe(
        [
          [0.01, zb + t],
          [rw(zb) - t - 1, zb + t],
          [rw(zb + 0.4) - t, zb + t + 0.5],
          ...line(zb + 2, zc - 1, 10).map((z) => [rw(z) - t, z]),
          ...arc(rc, zc, s.roll / 2, 182, -172, 28),
        ],
        160,
        true,
      ),
      mats.liner,
    );
    add(
      lathe(
        [
          [s.Rb - 0.18, 0.05],
          [s.Rb - 0.45, 0],
          [s.Rb - t * 2.2, 0.12],
          [s.Rb - t * 2.4, 0.6],
          [rw(zb) - t * 2.4, zb - 0.3],
          [rw(zb) - t * 3, zb - 0.05],
          [0.01, zb - 0.05],
        ],
        128,
        true,
      ),
      mats.board,
    );
    const zl = s.H * 0.85,
      rl = rw(zl) - t;
    coffee && coffee.dispose();
    coffee = coffeeTex(S.size);
    mats.coffee.map = coffee;
    mats.coffee.needsUpdate = true;
    const d = new T.CircleGeometry(rl * U, 96);
    d.rotateX(-Math.PI / 2);
    d.translate(0, zl * U, 0);
    add(d, mats.coffee).castShadow = false;
    const { P, rp, zp, top } = lidProfile(s);
    add(lathe(P, 192), mats.lid, lidG);
    add(panelGeo(rp, zp), mats.lid, lidG);
    topZ = top;
    turn.add(body);
    contact.scale.setScalar(s.Rb * U * 4.1);
  }
  function paintCup() {
    if (!R) return;
    const c = paint(S.size, S.two, maxTex),
      t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = R.capabilities.getMaxAnisotropy();
    t.wrapS = t.wrapT = T.ClampToEdgeWrapping;
    t.minFilter = T.LinearMipmapLinearFilter;
    if (art) {
      art.dispose();
      art.image.width = art.image.height = 1;
    }
    art = t;
    mats.print.map = t;
    mats.print.needsUpdate = true;
  }
  function light() {
    const L = LIGHTS[S.light];
    document.documentElement.dataset.light = S.light;
    $('#bLight span').textContent = L.name;
    if (!R) return;
    scene.environment = env(S.light);
    if (scene.background) scene.background.dispose();
    scene.background = backdrop(S.light);
    R.toneMappingExposure = L.exp;
    const d = new T.Vector3(...L.dir).normalize();
    sun.position.copy(d).multiplyScalar(6).add(sun.target.position);
    sun.color.set(L.col);
    sun.intensity = L.pow;
    sun.shadow.radius = L.soft;
    ground.material.opacity = L.sh;
    fronds.visible = L.fronds;
    fronds.position
      .copy(d)
      .multiplyScalar(2.6)
      .add(new T.Vector3(0, 0.45, 0));
    fronds.rotation.y = Math.atan2(d.x, d.z) + 0.5;
  }

  /* ---------------------------------------------------------------- camera, loop */
  let W = 1,
    H = 1,
    raf = 0,
    last = 0,
    clock = 0,
    frames = 0;
  function frame(w, h, padTop, padBot, wide) {
    const s = D[S.size],
      hh = (topZ + 2) * U,
      tan = Math.tan((cam.fov * RAD) / 2),
      free = Math.max(80, h - padTop - padBot),
      k = lerp(1, s.H / 135, 0.32);
    cam.aspect = w / h;
    const fill = (0.87 * k * free) / h,
      dist =
        Math.max(
          hh / (2 * tan * fill),
          (s.rim * 1.05 * U) / (2 * tan * cam.aspect * wide * k),
        ) / cur.Z,
      y = hh / 2 + cur.Y * hh,
      p = cur.P * RAD;
    cam.position.set(0, y + dist * Math.sin(p), dist * Math.cos(p));
    cam.lookAt(0, y, 0);
    cam.near = Math.max(0.05, dist - 3);
    cam.far = dist + 14;
    cam.setViewOffset(w, h, 0, (padBot - padTop) / 2, w, h);
    cam.updateProjectionMatrix();
  }
  function render() {
    if (!R) return;
    turn.rotation.y = -cur.A * RAD;
    const p = cur.lid;
    lidG.visible = p < 0.985;
    lidG.position.y = p * p * 0.62;
    lidG.rotation.x = -p * 0.28;
    const fade = p > 0.45;
    if (mats.lid.transparent !== fade) {
      mats.lid.transparent = fade;
      mats.lid.needsUpdate = true;
    }
    mats.lid.opacity = fade ? 1 - (p - 0.45) / 0.55 : 1;
    frame(
      W,
      H,
      $('header').offsetHeight * 0.62,
      strip.clientHeight + 34,
      W < 760 ? 0.665 : W < H ? 0.52 : 0.36,
    );
    ground.visible = contact.visible = cam.position.y > 0.02;
    R.render(scene, cam);
    frames++;
  }
  function tick(t) {
    raf = 0;
    const dt = Math.min(0.05, (t - last) / 1000 || 0.016);
    last = t;
    clock += dt;
    let live = false;
    if (!drag && Math.abs(vel) > 2) {
      tgt.A += vel * dt;
      vel *= Math.exp(-dt * 2.6);
      live = true;
    } else if (!drag) vel = 0;
    if (S.spin && !drag) {
      tgt.A += 20 * dt;
      if (LIGHTS[S.light].fronds) fronds.rotation.z = Math.sin(clock * 0.7) * 0.03;
      live = true;
    }
    for (const k in cur) {
      const d = tgt[k] - cur[k],
        e = k === 'A' || k === 'P' ? 0.02 : 0.0006;
      if (Math.abs(d) < e || still) cur[k] = tgt[k];
      else {
        cur[k] += d * (1 - Math.exp(-dt * (k === 'A' && drag ? 26 : k === 'lid' ? 7 : 8)));
        live = true;
      }
    }
    const close = tgt.Z > 1.25;
    if (close !== S.close) {
      S.close = close;
      document.documentElement.classList.toggle('near', close);
      sigText();
    }
    moveStrip();
    render();
    if (live) kick();
  }
  function kick() {
    if (!raf) {
      if (performance.now() - last > 200) last = performance.now() - 16;
      raf = requestAnimationFrame(tick);
    }
  }
  function resize() {
    const b = $('#stage').getBoundingClientRect();
    W = Math.max(1, Math.round(b.width));
    H = Math.max(1, Math.round(b.height));
    if (R) {
      R.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
      R.setSize(W, H, false);
    }
    paintStrip();
    kick();
  }

  /* ---------------------------------------------------------------- controls */
  const near = (a) => tgt.A + mod(a - tgt.A + 180, 360) - 180;
  const go = (a, z, y, p) => {
    vel = 0;
    tgt.A = near(a);
    if (z != null) tgt.Z = z;
    if (y != null) tgt.Y = y;
    if (p != null) tgt.P = p;
    kick();
  };
  const touched = () => {
    $('#hint').classList.add('off');
    if (S.spin) spin(false);
  };
  function zoomBy(f, py) {
    const z = clamp(tgt.Z * f, 0.8, 5),
      r = z / tgt.Z;
    if (py != null) tgt.Y += ((0.5 - py) * (1 - 1 / r) * 1.25) / tgt.Z;
    tgt.Z = z;
    tgt.Y = clamp(tgt.Y, -0.5 * (1 - 1 / Math.max(1, z)), 0.5 * (1 - 1 / Math.max(1, z)));
    kick();
  }
  function spin(on) {
    S.spin = on;
    $('#bSpin').setAttribute('aria-pressed', on);
    if (on) $('#hint').classList.add('off');
    kick();
  }
  function setLid(on) {
    S.lid = on;
    tgt.lid = on ? 0 : 1;
    const b = $('#bLid');
    b.setAttribute('aria-pressed', !on);
    b.lastElementChild.textContent = on ? 'شيل الغطاء' : 'ركّب الغطاء';
    if (!on && tgt.P < 24) tgt.P = 30;
    if (on && tgt.P === 30) tgt.P = 9;
    kick();
  }
  function setInk(two) {
    S.two = two;
    const b = $('#bInk');
    b.setAttribute('aria-pressed', two);
    b.lastElementChild.textContent = two ? 'حبرين' : '4 أحبار';
    paintCup();
    paintStrip();
    kick();
  }
  function setLight(k) {
    S.light = k;
    light();
    kick();
  }
  const sigText = () => {
    $('#sig').textContent = S.close ? 'رجوع للكوب كامل' : `تفصيلته: ${D[S.size].sig}`;
  };
  function setSize(k) {
    S.size = k;
    const s = D[k];
    $('#drink').textContent = s.ar;
    $('#dims').innerHTML = `<bdi>${k}</bdi> · <bdi>${s.rim}×${s.H}</bdi> مم`;
    sigText();
    for (const b of document.querySelectorAll('#sizes button')) {
      const on = b.dataset.k === k;
      b.setAttribute('aria-checked', on);
      b.tabIndex = on ? 0 : -1;
    }
    buildCup();
    paintCup();
    paintStrip();
    if (!still) cur.A = tgt.A - 46;
    kick();
  }
  function reset() {
    spin(false);
    setLid(true);
    vel = 0;
    Object.assign(tgt, { P: 9, Z: 1, Y: 0 });
    go(0);
  }

  $('#angles').innerHTML = [
    [0, 'الشعار', '0°'],
    [90, 'اليمين', '90°'],
    [180, 'العبارة', '180°'],
    [270, 'اللحام', '270°'],
  ]
    .map(
      ([a, n, d]) =>
        `<button data-a="${a}" id="a${a}" aria-pressed="false">${n} <bdi dir="ltr">${d}</bdi></button>`,
    )
    .join('');
  $('#sizes').innerHTML = KEYS.map((k) => {
    const s = D[k],
      q = 0.235,
      w = s.rim * q,
      h = s.H * q,
      b = s.base * q,
      l = 3;
    return `<button role="radio" id="s${k}" data-k="${k}" aria-checked="false"><svg style="width:calc(var(--q)*${(w + 2).toFixed(1)}px);height:calc(var(--q)*${(h + l + 1).toFixed(1)}px)" viewBox="0 0 ${w + 2} ${h + l + 1}" aria-hidden="true"><path d="M${w * 0.1 + 1} 0H${w * 0.9 + 1}L${w * 0.95 + 1} ${l}H${w + 2}V${l + 2.4}H0V${l}H${w * 0.05 + 1}zM${1.6} ${l + 3.4}H${w + 0.4}L${w / 2 + b / 2 + 1} ${h + l + 1}H${w / 2 - b / 2 + 1}z"/></svg><b>${k}</b><span dir="rtl">${s.ar}</span></button>`;
  }).join('');
  $('#sizes').onclick = (e) => {
    const b = e.target.closest('button');
    if (b && b.dataset.k !== S.size) setSize(b.dataset.k);
  };
  $('#sizes').onkeydown = (e) => {
    const i =
      KEYS.indexOf(S.size) +
      ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key] || 0);
    if (KEYS[i] && KEYS[i] !== S.size) {
      setSize(KEYS[i]);
      $('#s' + KEYS[i]).focus();
      e.preventDefault();
    }
  };
  $('#angles').onclick = (e) => {
    const b = e.target.closest('button');
    if (b) {
      touched();
      go(+b.dataset.a, 1, 0, 9);
    }
  };
  $('#bLid').onclick = () => {
    touched();
    setLid(!S.lid);
  };
  $('#bInk').onclick = () => setInk(!S.two);
  $('#bLight').onclick = () => setLight(LKEYS[(LKEYS.indexOf(S.light) + 1) % LKEYS.length]);
  $('#bSpin').onclick = () => spin(!S.spin);
  $('#bReset').onclick = reset;
  $('#zIn').onclick = () => zoomBy(1.35);
  $('#zOut').onclick = () => zoomBy(1 / 1.35);
  $('#sig').onclick = () => {
    touched();
    S.close ? go(tgt.A, 1, 0, 9) : go(D[S.size].sigAz, 2, -0.2, 5);
  };

  const ptr = new Map();
  canvas.addEventListener('pointerdown', (e) => {
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (_) {}
    ptr.set(e.pointerId, [e.clientX, e.clientY]);
    touched();
    vel = 0;
    drag = { t: e.timeStamp, d: ptr.size > 1 ? gap() : 0 };
  });
  const gap = () => {
    const [a, b] = [...ptr.values()];
    return Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
  };
  canvas.addEventListener('pointermove', (e) => {
    const o = ptr.get(e.pointerId);
    if (!o || !drag) return;
    const dx = e.clientX - o[0],
      dy = e.clientY - o[1],
      b = canvas.getBoundingClientRect();
    ptr.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptr.size === 1) {
      const k = 200 / Math.min(b.width, 620) / Math.sqrt(cur.Z),
        dt = Math.max(1, e.timeStamp - drag.t);
      tgt.A -= dx * k;
      tgt.P = clamp(tgt.P + dy * 0.22, -24, 82);
      vel = lerp(vel, ((-dx * k) / dt) * 1000, 0.35);
      drag.t = e.timeStamp;
    } else {
      const g = gap(),
        q = [...ptr.values()];
      zoomBy(g / (drag.d || g), ((q[0][1] + q[1][1]) / 2 - b.top) / b.height);
      drag.d = g;
      tgt.Y = clamp(tgt.Y + dy / 2 / b.height / tgt.Z, -0.45, 0.45);
    }
    kick();
  });
  const up = (e) => {
    if (!ptr.delete(e.pointerId)) return;
    if (!ptr.size) {
      if (drag && e.timeStamp - drag.t > 70) vel = 0;
      vel = still ? 0 : clamp(vel, -900, 900);
      drag = null;
    } else drag.d = 0;
    kick();
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      touched();
      const b = canvas.getBoundingClientRect();
      zoomBy(
        Math.exp(-clamp(e.deltaY, -120, 120) * (e.ctrlKey ? 0.012 : 0.0022)),
        (e.clientY - b.top) / b.height,
      );
    },
    { passive: false },
  );
  canvas.addEventListener('dblclick', (e) => {
    const b = canvas.getBoundingClientRect();
    tgt.Z > 1.3 ? go(tgt.A, 1, 0) : zoomBy(2.2, (e.clientY - b.top) / b.height);
  });
  canvas.addEventListener('keydown', (e) => {
    const f = {
      ArrowRight: () => go(tgt.A - 15),
      ArrowLeft: () => go(tgt.A + 15),
      ArrowUp: () => {
        tgt.P = clamp(tgt.P + 8, -24, 82);
        kick();
      },
      ArrowDown: () => {
        tgt.P = clamp(tgt.P - 8, -24, 82);
        kick();
      },
      '+': () => zoomBy(1.2),
      '=': () => zoomBy(1.2),
      '-': () => zoomBy(1 / 1.2),
      l: () => setLid(!S.lid),
      ' ': () => spin(!S.spin),
      0: reset,
    }[e.key];
    if (f) {
      e.preventDefault();
      if (e.key !== ' ') touched();
      f();
    }
  });
  let sx = null;
  strip.addEventListener('pointerdown', (e) => {
    try {
      strip.setPointerCapture(e.pointerId);
    } catch (_) {}
    sx = e.clientX;
    touched();
    vel = 0;
  });
  strip.addEventListener('pointermove', (e) => {
    if (sx == null) return;
    tgt.A -= ((e.clientX - sx) / rev) * 360;
    sx = e.clientX;
    kick();
  });
  for (const n of ['pointerup', 'pointercancel'])
    strip.addEventListener(n, () => (sx = null));
  strip.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 10, ArrowLeft: -10 }[e.key];
    if (d) {
      e.preventDefault();
      touched();
      go(tgt.A + d);
    }
  });

  /* ---------------------------------------------------------------- screenshot */
  const dlg = $('#shot'),
    pic = $('#shot img'),
    say = $('#shot p');
  let blob = null,
    saver = null;
  if (window.claude && window.claude.use)
    window.claude
      .use('downloads')
      .then((d) => (saver = d))
      .catch(() => {});
  function capture(w = coarse ? 1920 : 2880, h = Math.round(w * 1.25)) {
    const m = Math.min(R.capabilities.maxTextureSize, 4096),
      k = Math.min(1, m / w, m / h);
    w = Math.round(w * k);
    h = Math.round(h * k);
    R.setPixelRatio(1);
    R.setSize(w, h, false);
    render();
    frame(w, h, h * 0.05, h * 0.07, 0.82);
    R.render(scene, cam);
    const p = new Promise((r) => canvas.toBlob(r, 'image/png'));
    resize();
    render();
    return p.then((b) => ({ b, w, h }));
  }
  $('#bShot').onclick = async () => {
    if (!R) return;
    const { b, w, h } = await capture();
    if (!b) {
      return;
    }
    blob = b;
    if (pic.src) URL.revokeObjectURL(pic.src);
    pic.src = URL.createObjectURL(b);
    say.textContent = `${w}×${h} بكسل`;
    const f = new File([b], name(), { type: 'image/png' });
    $('#share').hidden =
      !!window.claude || !(navigator.canShare && navigator.canShare({ files: [f] }));
    $('#share').style.display = $('#share').hidden ? 'none' : '';
    dlg.showModal();
  };
  const name = () => `SAHM_${S.size}_${Math.round(mod(cur.A, 360))}deg_${S.light}.png`;
  $('#save').onclick = async (e) => {
    if (!blob) return;
    const tip = 'لو ما نزلت، اضغط مطوّل على الصورة واحفظها.';
    if (window.claude) {
      e.preventDefault();
      try {
        if (!saver) throw 0;
        await saver.save({ filename: name(), data: blob });
        say.textContent = 'تم الحفظ.';
      } catch (_) {
        say.textContent = tip;
      }
      return;
    }
    const a = document.createElement('a');
    a.href = pic.src;
    a.download = name();
    document.body.append(a);
    a.click();
    a.remove();
    say.textContent = tip;
  };
  $('#share').onclick = () =>
    navigator
      .share({ files: [new File([blob], name(), { type: 'image/png' })] })
      .catch(() => {});
  $('#close').onclick = () => dlg.close();

  /* ---------------------------------------------------------------- go */
  if (R) {
    init3d();
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => {
      turn.remove(body);
      body = art = coffee = scene.background = null;
      lidG.clear();
      envs = {};
      light();
      buildCup();
      paintCup();
      kick();
    });
  }
  light();
  setSize(S.size);
  if (still) cur.A = 0;
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe($('#stage'));
  document.fonts && document.fonts.ready.then(kick);
  if (!still)
    setTimeout(() => {
      if (!$('#hint').classList.contains('off')) {
        S.spin || spin(true);
        $('#hint').classList.remove('off');
      }
    }, 2200);
  window.SAHM_VIEWER = {
    get state() {
      return {
        ...S,
        A: mod(cur.A, 360),
        P: cur.P,
        Z: cur.Z,
        Y: cur.Y,
        lidLift: cur.lid,
        frames,
        webgl: !!R,
        tex: art ? [art.image.width, art.image.height] : null,
        tris: R ? R.info.render.triangles : 0,
      };
    },
    capture: R ? capture : null,
  };
}
