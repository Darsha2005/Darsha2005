// profile/render.mjs
// Draws dark-mode cards into profile/cards/ and writes README.md.
// Uses profile/data/github.json when present, otherwise sample data (labelled on the cards).
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (...p) => path.join(ROOT, ...p);
const CARDS_DIR = at('profile', 'cards');
const DATA_DIR = at('profile', 'data');

const config = JSON.parse(await readFile(at('profile', 'config.json'), 'utf8'));
const FONT = await readFile(
  at('node_modules', '@fontsource', 'jetbrains-mono', 'files', 'jetbrains-mono-latin-400-normal.woff2')
);

const exists = (f) => access(f).then(() => true, () => false);

// ---------------------------------------------------------------- colours
const PAL = {
  light: {
    card: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', sub: '#7A5E5A',
    shades: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'],
  },
  dark: {
    card: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', sub: '#A98F8B',
    shades: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'],
  },
};
const LANG_SHADE_ORDER = [3, 4, 2, 1];
const LANG_COLORS = {
  JavaScript: '#f1e05a', TypeScript: '#3178c6', Python: '#3572A5', HTML: '#e34c26',
  CSS: '#563d7c', Shell: '#89e051', Go: '#00ADD8', Rust: '#dea584', Java: '#b07219',
  C: '#555555', 'C++': '#f34b7d', Ruby: '#701516', Swift: '#F05138', Kotlin: '#A97BFF',
  Vue: '#41b883', Dart: '#00B4AB', PHP: '#4F5D95',
};

// Interpolate the five palette stops into n shades (used for the 7-shade photo).
const hexToRgb = (h) => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const rgbToHex = (rgb) =>
  '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();

function ramp(stops, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * (stops.length - 1);
    const a = Math.floor(t), b = Math.min(a + 1, stops.length - 1), f = t - a;
    const A = hexToRgb(stops[a]), B = hexToRgb(stops[b]);
    out.push(rgbToHex(A.map((v, k) => v + (B[k] - v) * f)));
  }
  return out;
}

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;'
})[c]);

const delayAttr = (ctx, d) =>
  ` style="animation-delay:${((d % ctx.T) - ctx.T).toFixed(2)}s"`;

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

const iso = (d) => d.toISOString().slice(0, 10);

const fmtDate = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC'
});

const num = (n) => Number(n).toLocaleString('en-US');

function wrapText(s, max) {
  const lines = [];
  let cur = '';

  for (const w of String(s).split(/\s+/)) {
    if ((cur + ' ' + w).trim().length > max) {
      if (cur) lines.push(cur);
      cur = w;
    } else {
      cur = (cur + ' ' + w).trim();
    }
  }

  if (cur) lines.push(cur);
  return lines;
}

// Text: records its characters so each card embeds only the glyphs it uses.
function tx(ctx, x, y, str, o = {}) {
  const s = String(str);

  for (const ch of s) ctx.chars.add(ch);

  return `<text x="${x}" y="${y}"${o.cls ? ` class="${o.cls}"` : ''} font-size="${o.size ?? 16}" fill="${o.fill ?? ctx.c.text}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.delay !== undefined ? delayAttr(ctx, o.delay) : ''}>${esc(s)}</text>`;
}

// Square (rect), optionally animated.
function box(ctx, x, y, w, h, o = {}) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.rx ?? 2}" fill="${o.fill ?? ctx.c.card}"${o.stroke ? ` stroke="${o.stroke}" stroke-width="${o.sw ?? 1}"` : ''}${o.cls ? ` class="${o.cls}"` : ''}${o.delay !== undefined ? delayAttr(ctx, o.delay) : ''}/>`;
}

const frame = (ctx, W, H, r = 14) =>
  `<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="${r}" fill="${ctx.c.card}" stroke="${ctx.c.border}"/>`;

// ---------------------------------------------------------------- icons
const ICONS = new Map(
  Object.values(simpleIcons)
    .filter((i) => i && i.slug && i.path)
    .map((i) => [i.slug, i])
);

const LINE_ICONS = {
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10v7M8 7v.01M12 17v-4a2 2 0 0 1 4 0v4M12 10v7"/>',
  email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
};

// Logo at (x, y) scaled to `size`. Missing logos get a simple line icon with the initial.
function icon(ctx, key, label, x, y, size, color) {
  const s = size / 24;

  if (ICONS.has(key)) {
    return `<g transform="translate(${x} ${y}) scale(${s})"><path fill="${color}" d="${ICONS.get(key).path}"/></g>`;
  }

  if (LINE_ICONS[key]) {
    return `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${LINE_ICONS[key]}</g>`;
  }

  const letter = String(label || key).charAt(0).toUpperCase();

  return `<g transform="translate(${x} ${y})"><rect x="2" y="2" width="${size - 4}" height="${size - 4}" rx="${size * 0.2}" fill="none" stroke="${color}" stroke-width="2"/>${tx(ctx, size / 2, size / 2 + size * 0.18, letter, { size: size * 0.45, anchor: 'middle', fill: color })}</g>`;
}

// ---------------------------------------------------------------- pixel font for the name (5 x 7)
const GLYPHS = {
  A: [' ### ', '#   #', '#   #', '#####', '#   #', '#   #', '#   #'],
  B: ['#### ', '#   #', '#   #', '#### ', '#   #', '#   #', '#### '],
  C: [' ### ', '#   #', '#    ', '#    ', '#    ', '#   #', ' ### '],
  D: ['#### ', '#   #', '#   #', '#   #', '#   #', '#   #', '#### '],
  E: ['#####', '#    ', '#    ', '#### ', '#    ', '#    ', '#####'],
  F: ['#####', '#    ', '#    ', '#### ', '#    ', '#    ', '#    '],
  G: [' ### ', '#   #', '#    ', '# ###', '#   #', '#   #', ' ####'],
  H: ['#   #', '#   #', '#   #', '#####', '#   #', '#   #', '#   #'],
  I: [' ### ', '  #  ', '  #  ', '  #  ', '  #  ', '  #  ', ' ### '],
  J: ['  ###', '   # ', '   # ', '   # ', '   # ', '#  # ', ' ##  '],
  K: ['#   #', '#  # ', '# #  ', '##   ', '# #  ', '#  # ', '#   #'],
  L: ['#    ', '#    ', '#    ', '#    ', '#    ', '#    ', '#####'],
  M: ['#   #', '## ##', '# # #', '# # #', '#   #', '#   #', '#   #'],
  N: ['#   #', '##  #', '# # #', '#  ##', '#   #', '#   #', '#   #'],
  O: [' ### ', '#   #', '#   #', '#   #', '#   #', '#   #', ' ### '],
  P: ['#### ', '#   #', '#   #', '#### ', '#    ', '#    ', '#    '],
  Q: [' ### ', '#   #', '#   #', '#   #', '# # #', '#  # ', ' ## #'],
  R: ['#### ', '#   #', '#   #', '#### ', '# #  ', '#  # ', '#   #'],
  S: [' ####', '#    ', '#    ', ' ### ', '    #', '    #', '#### '],
  T: ['#####', '  #  ', '  #  ', '  #  ', '  #  ', '  #  ', '  #  '],
  U: ['#   #', '#   #', '#   #', '#   #', '#   #', '#   #', ' ### '],
  V: ['#   #', '#   #', '#   #', '#   #', '#   #', ' # # ', '  #  '],
  W: ['#   #', '#   #', '#   #', '# # #', '# # #', '## ##', '#   #'],
  X: ['#   #', '#   #', ' # # ', '  #  ', ' # # ', '#   #', '#   #'],
  Y: ['#   #', '#   #', ' # # ', '  #  ', '  #  ', '  #  ', '  #  '],
  Z: ['#####', '    #', '   # ', '  #  ', ' #   ', '#    ', '#####'],
  ' ': ['     ', '     ', '     ', '     ', '     ', '     ', '     '],
};

// Cells (col,row) of the name on a 52-column grid, centred, up to 8 letters.
function namePixels(name) {
  const s = String(name).toUpperCase().replace(/[^A-Z ]/g, '').slice(0, 8);
  const width = s.length * 6 - 1;
  const start = Math.max(0, Math.round((52 - width) / 2));
  const cells = [];

  [...s].forEach((ch, i) => {
    (GLYPHS[ch] ?? GLYPHS[' ']).forEach((row, r) => {
      [...row.padEnd(5)].forEach((px, c) => {
        if (px === '#') cells.push({ col: start + i * 6 + c, row: r });
      });
    });
  });

  return cells;
}

// ---------------------------------------------------------------- data
function sampleCalendar() {
  const rand = rng(20261215);
  const now = new Date();
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const out = [];

  for (let i = 364; i >= 0; i--) {
    const r = rand();
    out.push({
      date: iso(new Date(end - i * 864e5)),
      count: r < 0.28 ? 0 : 1 + Math.floor(rand() * 11)
    });
  }

  return out;
}

async function loadData() {
  const file = at('profile', 'data', 'github.json');

  if (await exists(file)) {
    const gh = JSON.parse(await readFile(file, 'utf8'));

    if (String(gh.login).toLowerCase() === config.username.toLowerCase()) {
      return {
        sample: false,
        commits: gh.commits,
        pullRequests: gh.pullRequests,
        issues: gh.issues,
        stars: gh.stars,
        repos: gh.repos,
        calendar: gh.calendar,
        languages: gh.languages
      };
    }

    console.warn('profile/data/github.json belongs to another user; using sample data.');
  }

  const calendar = sampleCalendar();

  return {
    sample: true,
    commits: calendar.reduce((a, d) => a + d.count, 0),
    pullRequests: 31,
    issues: 9,
    stars: 64,
    repos: 14,
    calendar,
    languages: [
      { name: 'TypeScript', size: 42000, color: '#3178c6' },
      { name: 'JavaScript', size: 27000, color: '#f1e05a' },
      { name: 'CSS', size: 14000, color: '#563d7c' },
      { name: 'HTML', size: 9000, color: '#e34c26' },
      { name: 'Python', size: 8000, color: '#3572A5' },
    ],
  };
}

// Longest run of days with contributions, and the current run ending today (or yesterday).
function streaks(cal) {
  let best = { len: 0, from: null, to: null, idx: [] };
  let run = [];

  const close = () => {
    if (run.length > best.len) {
      best = {
        len: run.length,
        from: cal[run[0]].date,
        to: cal[run.at(-1)].date,
        idx: [...run]
      };
    }

    run = [];
  };

  cal.forEach((d, i) => {
    if (d.count > 0) run.push(i);
    else close();
  });

  close();

  let end = cal.length - 1;
  if (cal[end].count === 0) end--;

  let j = end;
  while (j >= 0 && cal[j].count > 0) j--;

  const len = end - j;

  const cur = len > 0
    ? { len, from: cal[j + 1].date, to: cal[end].date }
    : { len: 0, from: null, to: null };

  return { best, cur };
}

// Split 100 squares between languages using largest remainders.
function allocate(items) {
  const total = items.reduce((a, i) => a + i.size, 0) || 1;
  const raw = items.map((i) => (i.size / total) * 100);
  const base = raw.map(Math.floor);
  const left = 100 - base.reduce((a, b) => a + b, 0);

  raw.map((r, i) => [r - base[i], i])
    .sort((a, b) => b[0] - a[0])
    .slice(0, left)
    .forEach(([, i]) => base[i]++);

  return base;
}

// Photo to a 40x40 grid of shade indexes (0 = background, 1..6 = face).
async function photoLevels(photoPath, mode) {
  const { data, info } = await sharp(photoPath)
    .flatten({ background: '#ffffff' })
    .resize(40, 40, { fit: 'cover', position: 'attention' })
    .greyscale()
    .normalise()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const grid = [];

  for (let r = 0; r < 40; r++) {
    const row = [];

    for (let c = 0; c < 40; c++) {
      const dx = (c + 0.5 - 20) / 20;
      const dy = (r + 0.5 - 20) / 20;

      if (dx * dx + dy * dy > 0.95) {
        row.push(0);
        continue;
      }

      const v = data[(r * 40 + c) * info.channels] / 255;
      const f = mode === 'light' ? 1 - v : v;

      row.push(1 + Math.round(f * 5));
    }

    grid.push(row);
  }

  return grid;
}

async function ensurePhoto() {
  const p = at(config.photo);

  if (await exists(p)) return { path: p, sample: false };

  await mkdir(DATA_DIR, { recursive: true });

  const out = at('profile', 'data', 'sample-photo.png');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400">
<rect width="400" height="400" fill="#c9b8b2"/>
<path d="M60 400 C70 290 130 260 200 260 C270 260 330 290 340 400Z" fill="#6b4a40"/>
<ellipse cx="200" cy="170" rx="82" ry="100" fill="#8a6253"/>
<ellipse cx="170" cy="160" rx="9" ry="7" fill="#2a1a16"/>
<ellipse cx="230" cy="160" rx="9" ry="7" fill="#2a1a16"/>
<path d="M170 215 Q200 232 230 215" stroke="#2a1a16" stroke-width="6" fill="none" stroke-linecap="round"/></svg>`;

  await sharp(Buffer.from(svg)).png().toFile(out);

  return { path: out, sample: true };
}

// ---------------------------------------------------------------- animation CSS
function cardCss(T, b64) {
  return `
@font-face{font-family:'JBM';src:url(data:font/woff2;base64,${b64}) format('woff2');}
text{font-family:'JBM',ui-monospace,monospace;}
.p{animation:pop ${T}s ease-out infinite;transform-box:fill-box;transform-origin:center;}
.fl{animation:flip ${T}s ease-in-out infinite;transform-box:fill-box;transform-origin:center;}
.dp{animation:drop ${T}s ease-out infinite;}
.fd{animation:fade ${T}s ease-out infinite;}
.ln{stroke-dasharray:400 400;animation:draw ${T}s ease-in-out infinite;}
.sw{animation:sweep ${T}s ease-in-out infinite;}
@keyframes pop{0%{opacity:0;transform:scale(.25)}4%{opacity:1;transform:scale(1)}80%{opacity:1;transform:scale(1)}88%{opacity:0;transform:scale(.25)}100%{opacity:0;transform:scale(.25)}}
@keyframes flip{0%{transform:scaleY(0)}6%{transform:scaleY(1)}82%{transform:scaleY(1)}90%{transform:scaleY(0)}100%{transform:scaleY(0)}}
@keyframes drop{0%{opacity:0;transform:translateY(-28px)}6%{opacity:1;transform:translateY(0)}80%{opacity:1;transform:translateY(0)}88%{opacity:0;transform:translateY(0)}100%{opacity:0;transform:translateY(0)}}
@keyframes fade{0%{opacity:0}8%{opacity:1}80%{opacity:1}90%{opacity:0}100%{opacity:0}}
@keyframes draw{0%{stroke-dashoffset:400}40%{stroke-dashoffset:0}80%{stroke-dashoffset:0}90%{stroke-dashoffset:400}100%{stroke-dashoffset:400}}
@keyframes sweep{0%,30%{transform:translateX(-340px)}56%,100%{transform:translateX(900px)}}
@media (prefers-reduced-motion: reduce){*{animation:none!important}.sw{display:none}}
`;
}

async function wrapSvg(ctx, W, H, title, body) {
  const sub = await subsetFont(FONT, [...ctx.chars].join(''), {
    targetFormat: 'woff2'
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img">
<title>${esc(title)}</title>
<style>${cardCss(ctx.T, sub.toString('base64'))}</style>
${body}
</svg>
`;
}

// ---------------------------------------------------------------- cards
// Each builder returns { W, H, title, alt, body }.

async function buildHeader(ctx, env) {
  const W = 1280, H = 420, GX = 470, GY = 110, P = 15, S = 12, COLS = 52, ROWS = 7;
  const sh = ctx.c.shades;
  const photoShades = ramp(sh, 7);
  const levels = await photoLevels(env.photo.path, ctx.mode);

  let b = frame(ctx, W, H, 18);

  // Photo: 40 x 40 squares, background left empty.
  const PX = 40, PY = 30, PP = 9, PS = 7;

  levels.forEach((row, r) => row.forEach((lvl, c) => {
    b += box(ctx, PX + c * PP, PY + r * PP, PS, PS, {
      rx: 1.6,
      fill: photoShades[lvl],
      cls: 'p',
      delay: 0.2 + (r + c) * 0.03
    });
  }));

  // Background: random contribution-style graph.
  const rand = rng(7);

  for (let col = 0; col < COLS; col++) {
    for (let row = 0; row < ROWS; row++) {
      const x = rand();
      const lvl = x < 0.5 ? 0 : x < 0.8 ? 1 : 2;

      b += box(ctx, GX + col * P, GY + row * P, S, S, {
        rx: 2,
        fill: sh[lvl]
      });
    }
  }

  // Name lights up from left to right over the graph.
  const cells = namePixels(env.config.shortName);
  const minCol = Math.min(...cells.map((c) => c.col));

  cells.forEach(({ col, row }) => {
    b += box(ctx, GX + col * P, GY + row * P, S, S, {
      rx: 2,
      fill: sh[3],
      cls: 'p',
      delay: 0.5 + (col - minCol) * 0.09
    });
  });

  // Soft light sweep across the graph.
  const gw = COLS * P - 3;
  const gh = ROWS * P - 3;

  b += `<defs><clipPath id="hc"><rect x="${GX}" y="${GY}" width="${gw}" height="${gh}"/></clipPath>
<linearGradient id="hg" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.5" stop-color="#fff" stop-opacity="${ctx.mode === 'light' ? 0.55 : 0.22}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`;

  b += `<g clip-path="url(#hc)"><rect class="sw" x="${GX}" y="${GY - 6}" width="200" height="${gh + 12}" fill="url(#hg)"/></g>`;

  // Role, location and photo note.
  b += tx(ctx, GX, GY + ROWS * P + 52, env.config.role, { size: 20 });
  b += tx(ctx, GX, GY + ROWS * P + 82, env.config.location, {
    size: 15,
    fill: ctx.c.sub
  });

  if (env.photo.sample) {
    b += tx(ctx, PX, 408, 'sample photo', {
      size: 12,
      fill: ctx.c.sub
    });
  }

  return {
    W,
    H,
    title: `${env.config.shortName} header`,
    alt: `${env.config.shortName}, ${env.config.role}, ${env.config.location}`,
    body: b,
  };
}

async function buildAbout(ctx, env) {
  const W = 1280, H = 330, gx = 64, y0 = 110, step = 54;
  const items = env.config.about;

  let b = frame(ctx, W, H);

  b += tx(ctx, 40, 42, 'git log --graph --oneline --decorate', {
    size: 15,
    fill: ctx.c.sub
  });

  b += `<line x1="0" y1="62" x2="${W}" y2="62" stroke="${ctx.c.border}"/>`;

  b += `<path class="ln" d="M${gx} ${y0} V${y0 + Math.max(0, items.length - 1) * step}" stroke="${ctx.c.sub}" stroke-width="2" fill="none"/>`;

  items.forEach((it, i) => {
    const y = y0 + i * step;
    const d = 0.4 + i * 0.9;
    const hash = createHash('sha256')
      .update(it.message + it.date)
      .digest('hex')
      .slice(0, 7);

    const head = i === 0;

    b += `<circle class="p" cx="${gx}" cy="${y}" r="6" fill="${head ? ctx.c.shades[3] : ctx.c.card}" stroke="${head ? ctx.c.shades[3] : ctx.c.text}" stroke-width="2"${delayAttr(ctx, d)}/>`;

    const hx = 96;
    const cw = 16 * 0.6;

    b += tx(ctx, hx, y + 6, hash, {
      size: 16,
      fill: ctx.c.sub,
      cls: 'fd',
      delay: d
    });

    let x = hx + 7 * cw + 14;

    if (head) {
      const dec = '(HEAD -> main)';

      b += tx(ctx, x, y + 6, dec, {
        size: 16,
        fill: ctx.c.shades[3],
        cls: 'fd',
        delay: d
      });

      x += dec.length * cw + 12;
    }

    b += tx(ctx, x, y + 6, it.message, {
      size: 16,
      fill: ctx.c.text,
      cls: 'fd',
      delay: d
    });

    b += tx(ctx, W - 40, y + 6, it.date, {
      size: 15,
      fill: ctx.c.sub,
      anchor: 'end',
      cls: 'fd',
      delay: d
    });
  });

  return {
    W,
    H,
    title: 'About: git log',
    alt: `Recent commits: ${items.map((i) => i.message).join('; ')}`,
    body: b
  };
}

async function buildStack(ctx, env) {
  const W = 1280, tw = 140, th = 112, gap = 12, rgap = 16, x0 = 38, y0 = 64;
  const items = env.config.stack.slice(0, 16);
  const rows = Math.max(1, Math.ceil(items.length / 8));
  const H = y0 + rows * th + (rows - 1) * rgap + 36;

  let b = frame(ctx, W, H);

  b += tx(ctx, x0, 38, 'stack', {
    size: 15,
    fill: ctx.c.sub
  });

  items.forEach((it, i) => {
    const r = Math.floor(i / 8);
    const col = i % 8;
    const x = x0 + col * (tw + gap);
    const y = y0 + r * (th + rgap);

    b += `<g class="fl"${delayAttr(ctx, 0.4 + i * 0.4)}>`;

    b += box(ctx, x, y, tw, th, {
      rx: 10,
      stroke: ctx.c.border
    });

    b += icon(ctx, it.icon, it.name, x + tw / 2 - 16, y + 14, 32, ctx.c.text);

    b += tx(ctx, x + tw / 2, y + th - 24, it.name, {
      size: 14,
      anchor: 'middle'
    });

    b += `</g>`;
  });

  return {
    W,
    H,
    title: 'Stack',
    alt: `Stack: ${items.map((i) => i.name).join(', ')}`,
    body: b
  };
}

async function buildStats(ctx, env) {
  const W = 630, H = 300, base = 236, maxH = 150, bh = 16, gapB = 2;
  const d = env.data;

  const stats = [
    ['commits', d.commits],
    ['PRs', d.pullRequests],
    ['issues', d.issues],
    ['stars', d.stars],
    ['repos', d.repos]
  ];

  const max = Math.max(1, ...stats.map((s) => s[1]));

  let b = frame(ctx, W, H);

  b += tx(ctx, 40, 38, 'stats, last 12 months (log scale)', {
    size: 15,
    fill: ctx.c.sub
  });

  if (d.sample) {
    b += tx(ctx, W - 40, 38, 'Sample data', {
      size: 12,
      fill: ctx.c.sub,
      anchor: 'end'
    });
  }

  b += `<line x1="40" y1="${base}" x2="${W - 40}" y2="${base}" stroke="${ctx.c.border}"/>`;

  stats.forEach(([label, v], i) => {
    const cx = 105 + i * 110;
    const h = v > 0
      ? (maxH * Math.log10(v + 1)) / Math.log10(max + 1)
      : 0;

    const count = v > 0
      ? Math.max(1, Math.round(h / (bh + gapB)))
      : 0;

    const start = 0.5 + i * 0.6;

    for (let j = 0; j < count; j++) {
      const y = base - (j + 1) * (bh + gapB) + gapB;

      b += box(ctx, cx - 28, y, 56, bh, {
        rx: 3,
        fill: j === count - 1 ? ctx.c.shades[3] : ctx.c.shades[2],
        cls: 'dp',
        delay: start + j * 0.12
      });
    }

    const topY = base - count * (bh + gapB) + gapB;

    b += tx(ctx, cx, topY - 10, num(v), {
      size: 18,
      anchor: 'middle',
      cls: 'fd',
      delay: start + count * 0.12 + 0.2
    });

    b += tx(ctx, cx, base + 24, label, {
      size: 13,
      anchor: 'middle',
      fill: ctx.c.sub
    });
  });

  return {
    W,
    H,
    title: 'Stats',
    alt: `Last 12 months: ${num(d.commits)} commits, ${num(d.pullRequests)} pull requests, ${num(d.issues)} issues, ${num(d.stars)} stars, ${num(d.repos)} repos`,
    body: b
  };
}

async function buildLanguages(ctx, env) {
  const W = 630, H = 300, GX = 40, GY = 52, P = 24, S = 20;
  const d = env.data;

  let langs = d.languages.slice().sort((a, b) => b.size - a.size);

  if (langs.length === 0) {
    langs = [{ name: 'none', size: 1 }];
  }

  let top = langs.slice(0, 5);
  const rest = langs.slice(5);

  if (rest.length) {
    top.push({
      name: 'other',
      size: rest.reduce((a, l) => a + l.size, 0),
      other: true
    });
  }

  const counts = allocate(top);
  const owner = [];

  counts.forEach((n, j) => {
    for (let k = 0; k < n; k++) owner.push(j);
  });

  while (owner.length < 100) {
    owner.push(counts.length - 1);
  }

  // Four accent shades for the top languages; the rest (and 'other') use the secondary text colour so they stay visible.
  const colour = (j) =>
    (j < LANG_SHADE_ORDER.length && !top[j].other
      ? ctx.c.shades[LANG_SHADE_ORDER[j]]
      : ctx.c.sub);

  let b = frame(ctx, W, H);

  b += tx(ctx, 40, 38, 'languages', {
    size: 15,
    fill: ctx.c.sub
  });

  if (d.sample) {
    b += tx(ctx, W - 40, 38, 'Sample data', {
      size: 12,
      fill: ctx.c.sub,
      anchor: 'end'
    });
  }

  for (let k = 0; k < 100; k++) {
    const x = GX + (k % 10) * P;
    const y = GY + Math.floor(k / 10) * P;

    b += box(ctx, x, y, S, S, {
      rx: 4,
      fill: ctx.c.shades[0]
    });

    b += box(ctx, x, y, S, S, {
      rx: 4,
      fill: colour(owner[k]),
      cls: 'p',
      delay: 0.3 + k * 0.045
    });
  }

  top.forEach((l, j) => {
    const y = GY + 12 + j * 40;
    const pct = counts[j];

    b += box(ctx, 340, y - 12, 14, 14, {
      rx: 3,
      fill: colour(j),
      cls: 'fd',
      delay: 0.3 + j * 0.3
    });

    b += tx(ctx, 366, y, l.name, {
      size: 15,
      cls: 'fd',
      delay: 0.3 + j * 0.3
    });

    b += tx(ctx, W - 40, y, `${pct}%`, {
      size: 15,
      anchor: 'end',
      fill: ctx.c.sub,
      cls: 'fd',
      delay: 0.3 + j * 0.3
    });
  });

  return {
    W,
    H,
    title: 'Languages',
    alt: `Languages: ${top.map((l, j) => `${l.name} ${counts[j]}%`).join(', ')}`,
    body: b
  };
}

async function buildStreak(ctx, env) {
  const W = 1280, H = 280, GX = 40, GY = 64, P = 16, S = 12;

  const cal = env.data.calendar
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  const { best, cur } = streaks(cal);
  const total = cal.reduce((a, d) => a + d.count, 0);
  const max = Math.max(1, ...cal.map((d) => d.count));
  const offset = new Date(cal[0].date + 'T00:00:00Z').getUTCDay();
  const sh = ctx.c.shades;

  let b = frame(ctx, W, H);

  b += tx(ctx, 40, 38, 'contributions, last 12 months', {
    size: 15,
    fill: ctx.c.sub
  });

  if (env.data.sample) {
    b += tx(ctx, W - 40, 38, 'Sample data', {
      size: 12,
      fill: ctx.c.sub,
      anchor: 'end'
    });
  }

  cal.forEach((d, i) => {
    const k = offset + i;
    const col = Math.floor(k / 7);
    const row = k % 7;
    const lvl = d.count === 0 ? 0 : Math.min(4, Math.ceil((d.count / max) * 4));

    b += box(ctx, GX + col * P, GY + row * P, S, S, {
      rx: 2,
      fill: sh[lvl]
    });
  });

  // Longest streak lights up one day at a time.
  const len = best.idx.length || 1;

  best.idx.forEach((i, j) => {
    const k = offset + i;
    const col = Math.floor(k / 7);
    const row = k % 7;

    b += box(ctx, GX + col * P, GY + row * P, S, S, {
      rx: 2,
      fill: sh[3],
      cls: 'p',
      delay: 1.0 + j * (7.5 / len)
    });
  });

  const items = [
    ['total contributions', num(total), `${fmtDate(cal[0].date)} to ${fmtDate(cal.at(-1).date)}`],
    ['current streak', `${cur.len} days`, cur.from ? `${fmtDate(cur.from)} to ${fmtDate(cur.to)}` : 'no active streak'],
    ['longest streak', `${best.len} days`, best.from ? `${fmtDate(best.from)} to ${fmtDate(best.to)}` : 'none'],
  ];

  items.forEach(([label, value, dates], i) => {
    const y = 84 + i * 64;

    b += tx(ctx, 940, y, label, {
      size: 13,
      fill: ctx.c.sub
    });

    b += tx(ctx, 940, y + 30, value, {
      size: 26
    });

    b += tx(ctx, 940, y + 50, dates, {
      size: 13,
      fill: ctx.c.sub
    });
  });

  return {
    W,
    H,
    title: 'Streak',
    alt: `Total ${num(total)} contributions. Current streak ${cur.len} days. Longest streak ${best.len} days.`,
    body: b
  };
}

async function buildProjectsHeading(ctx) {
  const W = 1280, H = 110;
  const rand = rng(11);

  let b = frame(ctx, W, H);

  b += tx(ctx, 40, 64, 'projects', {
    size: 24
  });

  for (let i = 0; i < 16; i++) {
    const lvl = Math.floor(rand() * 5);

    b += box(ctx, 760 + i * 30, 44, 22, 22, {
      rx: 4,
      fill: ctx.c.shades[lvl],
      cls: 'p',
      delay: 0.2 + i * 0.25
    });
  }

  return {
    W,
    H,
    title: 'Projects',
    alt: 'Projects',
    body: b
  };
}

async function buildProject(ctx, p, i) {
  const W = 630, H = 180;

  let b = frame(ctx, W, H);

  b += tx(ctx, 28, 52, p.name, {
    size: 20,
    cls: 'fd',
    delay: 0.2
  });

  wrapText(p.description, 62)
    .slice(0, 2)
    .forEach((line, j) => {
      b += tx(ctx, 28, 84 + j * 22, line, {
        size: 14,
        fill: ctx.c.sub,
        cls: 'fd',
        delay: 0.6 + j * 0.2
      });
    });

  const langColour = LANG_COLORS[p.language] ?? ctx.c.shades[3];

  b += `<circle cx="34" cy="${H - 36}" r="6" fill="${langColour}"${delayAttr(ctx, 1.0)}/>`;
  b += tx(ctx, 48, H - 31, p.language, {
    size: 13,
    fill: ctx.c.sub,
    cls: 'fd',
    delay: 1.0
  });

  let x = 48 + p.language.length * 7.8 + 22;

  (p.tags ?? []).slice(0, 3).forEach((tag, j) => {
    const w = tag.length * 7.8 + 22;

    b += `<rect x="${x}" y="${H - 50}" width="${w}" height="26" rx="13" fill="${ctx.c.card}" stroke="${ctx.c.border}" class="fd"${delayAttr(ctx, 1.2 + j * 0.2)}/>`;

    b += tx(ctx, x + w / 2, H - 32, tag, {
      size: 13,
      fill: ctx.c.sub,
      anchor: 'middle',
      cls: 'fd',
      delay: 1.2 + j * 0.2
    });

    x += w + 10;
  });

  return {
    W,
    H,
    title: p.name,
    alt: `${p.name}: ${p.description} (${p.language})`,
    body: b
  };
}

async function buildLink(ctx, l) {
  const W = 300, H = 72;

  let b = frame(ctx, W, H, 12);

  b += icon(ctx, l.icon, l.label, 24, 20, 32, ctx.c.text);

  b += tx(ctx, 72, 45, l.label, {
    size: 17,
    cls: 'fd',
    delay: 0.3
  });

  return {
    W,
    H,
    title: l.label,
    alt: l.label,
    body: b
  };
}

async function buildFooter(ctx) {
  const W = 1280, H = 130, X = 40, Y = 70, P = 30, S = 22;

  let b = frame(ctx, W, H);

  b += tx(ctx, 40, 48, 'git push origin main', {
    size: 18
  });

  for (let k = 0; k < 40; k++) {
    b += box(ctx, X + k * P, Y, S, S, {
      rx: 4,
      fill: ctx.c.shades[0]
    });
  }

  for (let k = 0; k < 40; k++) {
    b += box(ctx, X + k * P, Y, S, S, {
      rx: 4,
      fill: ctx.c.shades[3],
      cls: 'p',
      delay: 0.6 + k * 0.12
    });
  }

  b += tx(ctx, 40, 118, 'Everything up-to-date', {
    size: 16,
    fill: ctx.c.sub,
    cls: 'fd',
    delay: 6.2
  });

  return {
    W,
    H,
    title: 'Footer',
    alt: 'git push origin main, everything up-to-date',
    body: b
  };
}

// ---------------------------------------------------------------- plan
const TIMES = {
  header: 13,
  about: 11,
  stack: 12,
  stats: 14,
  languages: 12,
  streak: 13,
  'projects-heading': 10,
  'project-1': 11,
  'project-2': 12,
  'project-3': 13,
  'project-4': 14,
  'link-1': 10,
  'link-2': 11,
  'link-3': 12,
  'link-4': 13,
  footer: 12,
};

function plan() {
  const projects = config.projects
    .slice(0, 4)
    .map((p, i) => [`project-${i + 1}`, (ctx) => buildProject(ctx, p, i), p.url]);

  const links = config.links
    .slice(0, 4)
    .map((l, i) => [`link-${i + 1}`, (ctx) => buildLink(ctx, l), l.url]);

  return [
    ['header', buildHeader, null],
    ['about', buildAbout, null],
    ['stack', buildStack, null],
    ['stats', buildStats, null],
    ['languages', buildLanguages, null],
    ['streak', buildStreak, null],
    ['projects-heading', buildProjectsHeading, null],
    ...projects,
    ...links,
    ['footer', buildFooter, null],
  ];
}

// ---------------------------------------------------------------- main
await mkdir(CARDS_DIR, { recursive: true });

const data = await loadData();
const photo = await ensurePhoto();
const env = { data, photo, config };
const meta = {};
const svgs = {};

// Generate DARK MODE ONLY.
for (const mode of ['dark']) {
  for (const [name, build, href] of plan()) {
    const ctx = {
      mode,
      c: PAL[mode],
      T: TIMES[name],
      chars: new Set([' '])
    };

    const r = await build(ctx, env);
    const svg = await wrapSvg(ctx, r.W, r.H, r.title, r.body);

    await writeFile(path.join(CARDS_DIR, `${name}-${mode}.svg`), svg);

    svgs[`${name}-${mode}`] = svg;
    meta[name] ??= { alt: r.alt, href };
  }
}

// README: dark-mode cards only.
const readmeImg = (name, width) => {
  const m = meta[name];

  const img = `<img src="profile/cards/${name}-dark.svg" width="${width}" alt="${esc(m.alt)}">`;

  return m.href
    ? `<a href="${esc(m.href)}">${img}</a>`
    : img;
};

// Layout shared by the README and the preview page.
function layout(img) {
  return [
    '<div align="center">',
    img('header', '100%'),
    img('about', '100%'),
    img('stack', '100%'),
    img('stats', '49%') + img('languages', '49%'),
    img('streak', '100%'),
    img('projects-heading', '100%'),
    img('project-1', '49%') + img('project-2', '49%'),
    img('project-3', '49%') + img('project-4', '49%'),
    config.links.slice(0, 4).map((_, i) => img(`link-${i + 1}`, '23%')).join(' '),
    img('footer', '100%'),
    '</div>',
  ].join('\n');
}

// Generate README with dark-mode cards only.
await writeFile(at('README.md'), layout(readmeImg) + '\n');

// Preview: self-contained dark-mode page at GitHub's README width (896px).
const previewImg = (name, width) => {
  const m = meta[name];

  const src = 'data:image/svg+xml;base64,' +
    Buffer.from(svgs[`${name}-dark`]).toString('base64');

  const img = `<img src="${src}" style="width:${width}" alt="${esc(m.alt)}">`;

  return m.href
    ? `<a href="${m.href}">${img}</a>`
    : img;
};

// Dark-mode-only preview page.
const preview = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Darshan - Dark Profile Cards Preview</title>
<style>
*{box-sizing:border-box;}
body{
  margin:0;
  padding:32px 16px;
  background:#0d1117;
  color:#FBF3EC;
  font-family:system-ui,sans-serif;
}
h2{
  width:896px;
  max-width:100%;
  margin:0 auto 12px;
  color:#FF5A5E;
  font-size:18px;
  font-weight:600;
}
.readme{
  width:896px;
  max-width:100%;
  margin:0 auto 40px;
  padding:24px;
  background:#0d1117;
  border:1px solid #2E1A1C;
  border-radius:12px;
  overflow:hidden;
}
.readme img{
  display:inline-block;
  vertical-align:top;
  max-width:100%;
  height:auto;
}
.readme a{
  display:inline-block;
}
</style>
</head>
<body>
<h2>Darshan's GitHub Profile Cards - Dark Mode</h2>
<div class="readme">${layout(previewImg)}</div>
</body>
</html>
`;

await writeFile(path.join(DATA_DIR, 'preview.html'), preview);

console.log(`Wrote ${Object.keys(svgs).length} cards to profile/cards/, README.md and profile/data/preview.html.`);
console.log(data.sample
  ? 'Data: SAMPLE (no profile/data/github.json). Labelled on the cards.'
  : 'Data: live (profile/data/github.json).');

console.log(photo.sample
  ? 'Photo: SAMPLE (profile/photo.jpg not found).'
  : 'Photo: profile/photo.jpg.');