import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROFILE_DIR = __dirname;
export const ROOT_DIR = path.resolve(__dirname, '..');
const FONTS_DIR = path.join(__dirname, 'fonts');

// ============================================================================
// 1. XML, COLOR & TEXT HELPERS
// ============================================================================

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function decodeXmlEntities(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

export function hexToRgb(hex) {
  const num = parseInt(hex.replace('#', ''), 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToHex([r, g, b]) {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function interpolateHex(hexA, hexB, t) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex([
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t
  ]);
}

export function wrapText(text, maxChars) {
  const words = String(text || '').trim().split(/\s+/);
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) current = word;
    else if (current.length + 1 + word.length <= maxChars) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function formatCompactRange(startIso, endIso) {
  if (!startIso || !endIso) return 'No active range';
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (sy === ey) return `${months[sm - 1]} ${sd} - ${months[em - 1]} ${ed}, ${ey}`;
  return `${months[sm - 1]} ${sd}, ${sy} - ${months[em - 1]} ${ed}, ${ey}`;
}

export function seededNoise(x, y = 1) {
  const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return v - Math.floor(v);
}

// ============================================================================
// 2. JETBRAINS MONO PER-CARD WOFF2 BASE64 SUBSETTER
// ============================================================================

let regularFontBuffer = null;
let boldFontBuffer = null;
const subsetCache = new Map();

async function ensureFontsLoaded() {
  if (!regularFontBuffer) {
    regularFontBuffer = await fs.readFile(path.join(FONTS_DIR, 'JetBrainsMono-Regular.ttf'));
  }
  if (!boldFontBuffer) {
    boldFontBuffer = await fs.readFile(path.join(FONTS_DIR, 'JetBrainsMono-Bold.ttf'));
  }
}

function extractTextCharacters(svgBody) {
  const textMatches = svgBody.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g);
  let combined = ' ';
  for (const match of textMatches) {
    combined += decodeXmlEntities(match[1].replace(/<[^>]+>/g, ''));
  }
  return [...new Set([...combined])].sort().join('') || ' ';
}

async function getSubsetBase64(weight, charset) {
  await ensureFontsLoaded();
  const key = `${weight}:${charset}`;
  if (subsetCache.has(key)) return subsetCache.get(key);

  const src = weight === 700 ? boldFontBuffer : regularFontBuffer;
  const woff2 = await subsetFont(src, charset, { targetFormat: 'woff2' });
  const b64 = Buffer.from(woff2).toString('base64');
  subsetCache.set(key, b64);
  return b64;
}

export async function buildEmbeddedFontCss(svgBody) {
  const charset = extractTextCharacters(svgBody);
  const [regB64, boldB64] = await Promise.all([
    getSubsetBase64(400, charset),
    getSubsetBase64(700, charset)
  ]);

  return [
    `@font-face{font-family:'JBMono';font-weight:400;font-style:normal;font-display:block;src:url('data:font/woff2;base64,${regB64}') format('woff2');}`,
    `@font-face{font-family:'JBMono';font-weight:700;font-style:normal;font-display:block;src:url('data:font/woff2;base64,${boldB64}') format('woff2');}`
  ].join('\n');
}

// ============================================================================
// 3. SIMPLE-ICONS RESOLVER + CLEAN LINE-ICON FALLBACKS
// ============================================================================

const SLUG_OVERRIDES = {
  unity: 'siUnity',
  php: 'siPhp',
  javascript: 'siJavascript',
  js: 'siJavascript',
  html5: 'siHtml5',
  html: 'siHtml5',
  css3: 'siCss',
  css: 'siCss',
  mysql: 'siMysql',
  firebase: 'siFirebase',
  git: 'siGit',
  github: 'siGithub',
  'node.js': 'siNodedotjs',
  nodejs: 'siNodedotjs',
  node: 'siNodedotjs',
  facebook: 'siFacebook'
};

const CUSTOM_LINE_ICONS = {
  'c#': `
    <polygon points="12,2.2 20.5,7.1 20.5,16.9 12,21.8 3.5,16.9 3.5,7.1" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/>
    <path d="M11.6 8.6A3.6 3.6 0 1 0 11.6 15.4" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"/>
    <path d="M14.2 9.4V14.6M16.8 9.4V14.6M13.2 11.1H17.8M13.2 13.0H17.8" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>
  `,
  java: `
    <path d="M9.5 3.2C8.3 4.7 10.7 5.8 9.5 7.4M13.5 3.2C12.3 4.7 14.7 5.8 13.5 7.4" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/>
    <path d="M6.2 9.5H16.2V13.8A5 5 0 0 1 6.2 13.8Z" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/>
    <path d="M16.2 10.5H17.8A2.1 2.1 0 0 1 17.8 14.7H16.0" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>
    <path d="M4.6 20.2H17.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
  `,
  portfolio: `
    <rect x="3" y="4" width="18" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.75"/>
    <line x1="3" y1="8.5" x2="21" y2="8.5" stroke="currentColor" stroke-width="1.6"/>
    <rect x="5.4" y="5.6" width="1.4" height="1.4" fill="currentColor"/>
    <rect x="7.8" y="5.6" width="1.4" height="1.4" fill="currentColor"/>
    <path d="M9.6 12.2L7.4 14.3L9.6 16.4M14.4 12.2L16.6 14.3L14.4 16.4M12.7 11.6L11.3 17.0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
  `,
  email: `
    <rect x="3" y="5" width="18" height="14" rx="2.4" fill="none" stroke="currentColor" stroke-width="1.75"/>
    <path d="M4.2 6.5L12 12.6L19.8 6.5" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
  `
};

const DEFAULT_FALLBACK_LINE_ICON = `
  <rect x="3.5" y="3.5" width="7" height="7" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.75"/>
  <rect x="13.5" y="3.5" width="7" height="7" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.75"/>
  <rect x="3.5" y="13.5" width="7" height="7" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.75"/>
  <rect x="13.5" y="13.5" width="7" height="7" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.75"/>
`;

export function placeIcon(nameOrKey, x, y, size, color) {
  const key = String(nameOrKey || '').trim().toLowerCase();
  let markup = DEFAULT_FALLBACK_LINE_ICON.trim();

  if (CUSTOM_LINE_ICONS[key]) {
    markup = CUSTOM_LINE_ICONS[key].trim();
  } else {
    const override = SLUG_OVERRIDES[key];
    const normalized = key.replace(/\+/g, 'plus').replace(/\./g, 'dot').replace(/[^a-z0-9]/g, '');
    const autoKey = normalized ? `si${normalized[0].toUpperCase()}${normalized.slice(1)}` : null;
    const exportKey = override || (autoKey !== 'siSharp' ? autoKey : null);
    if (exportKey && simpleIcons[exportKey]) {
      markup = `<path d="${simpleIcons[exportKey].path}" fill="currentColor"/>`;
    }
  }

  const scale = (size / 24).toFixed(4);
  return `<g transform="translate(${x}, ${y}) scale(${scale})" style="color:${color}">${markup}</g>`;
}

// ============================================================================
// 4. 5X7 PIXEL FONT MASK BUILDER
// ============================================================================

const GLYPHS_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '_': ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ' ': ['000', '000', '000', '000', '000', '000', '000']
};

export function buildPixelTextMask(text, padX = 3, padY = 2) {
  const upper = String(text || 'DAMIAN').toUpperCase();
  const glyphs = [...upper].map((ch) => GLYPHS_5X7[ch] || GLYPHS_5X7[' ']);
  const textCols =
    glyphs.reduce((sum, g) => sum + g[0].length, 0) + Math.max(0, glyphs.length - 1);
  const cols = textCols + padX * 2;
  const rows = 7 + padY * 2;
  const mask = Array.from({ length: rows }, () => Array(cols).fill(false));

  let cursorX = padX;
  for (const glyph of glyphs) {
    const gw = glyph[0].length;
    for (let r = 0; r < 7; r += 1) {
      for (let c = 0; c < gw; c += 1) {
        if (glyph[r][c] === '1') mask[padY + r][cursorX + c] = true;
      }
    }
    cursorX += gw + 1;
  }
  return { cols, rows, mask };
}

// ============================================================================
// 5. SHARP 40X40 FACE PORTRAIT SEGMENTATION & 7-SHADE ACCENT QUANTIZER
// ============================================================================

function colorDistance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function buildSevenAccentShades(theme, mode) {
  const [, s1, s2, s3, s4] = theme.squares;
  const s0 = interpolateHex(theme.squares[0], s1, mode === 'light' ? 0.58 : 0.68);
  return [
    s0,
    s1,
    interpolateHex(s1, s2, 0.5),
    s2,
    interpolateHex(s2, s3, 0.5),
    s3,
    s4
  ];
}

export async function loadPhotoGrid(photoConfig) {
  const gridSize = photoConfig?.gridSize ?? 40;
  const photoPath = path.resolve(ROOT_DIR, photoConfig?.path ?? 'assets/images/avatar-placeholder.jpg');

  const meta = await sharp(photoPath).metadata();
  const imgW = meta.width || 400;
  const imgH = meta.height || 400;

  const cropCfg = photoConfig?.crop ?? {};
  const left = Math.max(0, Math.round(imgW * (cropCfg.leftRatio ?? 0.04)));
  const top = Math.max(0, Math.round(imgH * (cropCfg.topRatio ?? 0.015)));
  const width = Math.min(imgW - left, Math.round(imgW * (cropCfg.widthRatio ?? 0.92)));
  const height = Math.min(imgH - top, Math.round(imgH * (cropCfg.heightRatio ?? 0.78)));

  // Pass 1: clean unsharpened buffer for halo-free background segmentation
  const cleanRes = await sharp(photoPath)
    .extract({ left, top, width, height })
    .resize(gridSize, gridSize, { fit: 'cover', kernel: 'lanczos3' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  // Pass 2: detail-sharpened buffer so eyes, eyebrows, nose, and lips pop crisply at 40x40
  const sharpRes = await sharp(photoPath)
    .extract({ left, top, width, height })
    .resize(gridSize * 3, gridSize * 3, { fit: 'cover' })
    .sharpen({ sigma: 1.35, m1: 1.4, m2: 2.5 })
    .resize(gridSize, gridSize, { fit: 'cover', kernel: 'lanczos3' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const getCleanRgba = (x, y) => {
    const idx = (y * gridSize + x) * cleanRes.info.channels;
    return [
      cleanRes.data[idx],
      cleanRes.data[idx + 1],
      cleanRes.data[idx + 2],
      cleanRes.info.channels === 4 ? cleanRes.data[idx + 3] : 255
    ];
  };

  const getSharpRgb = (x, y) => {
    const idx = (y * gridSize + x) * sharpRes.info.channels;
    return [sharpRes.data[idx], sharpRes.data[idx + 1], sharpRes.data[idx + 2]];
  };

  const corners = [
    getCleanRgba(0, 0),
    getCleanRgba(gridSize - 1, 0),
    getCleanRgba(0, Math.floor(gridSize * 0.25)),
    getCleanRgba(gridSize - 1, Math.floor(gridSize * 0.25))
  ];
  const avgCorner = [0, 1, 2].map(
    (c) => corners.reduce((sum, rgb) => sum + rgb[c], 0) / corners.length
  );

  const tolerance = photoConfig?.background?.cornerTolerance ?? 26;
  const shoulderLine = Math.floor(gridSize * 0.78);
  const bgMask = Array.from({ length: gridSize }, () => Array(gridSize).fill(false));
  const queue = [];

  const trySeed = (x, y) => {
    const rgba = getCleanRgba(x, y);
    if (!bgMask[y][x] && (rgba[3] < 40 || colorDistance(rgba, avgCorner) <= tolerance)) {
      bgMask[y][x] = true;
      queue.push([x, y]);
    }
  };

  for (let x = 0; x < gridSize; x += 1) trySeed(x, 0);
  for (let y = 0; y < shoulderLine; y += 1) {
    trySeed(0, y);
    trySeed(gridSize - 1, y);
  }

  while (queue.length > 0) {
    const [cx, cy] = queue.shift();
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1]
    ]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= gridSize || ny < 0 || ny >= gridSize || bgMask[ny][nx]) continue;
      const rgba = getCleanRgba(nx, ny);
      // Tighten tolerance below shoulder line so a white shirt collar isn't absorbed into studio backdrop
      const localTol = ny < shoulderLine ? tolerance : Math.min(10, tolerance * 0.4);
      if (rgba[3] < 40 || colorDistance(rgba, avgCorner) <= localTol) {
        bgMask[ny][nx] = true;
        queue.push([nx, ny]);
      }
    }
  }

  // Keep largest connected foreground component
  const visited = Array.from({ length: gridSize }, () => Array(gridSize).fill(false));
  let largestComp = [];

  for (let y = 0; y < gridSize; y += 1) {
    for (let x = 0; x < gridSize; x += 1) {
      if (bgMask[y][x] || visited[y][x]) continue;
      const comp = [];
      const q = [[x, y]];
      visited[y][x] = true;
      while (q.length > 0) {
        const [ux, uy] = q.shift();
        comp.push([ux, uy]);
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1]
        ]) {
          const vx = ux + dx;
          const vy = uy + dy;
          if (vx >= 0 && vx < gridSize && vy >= 0 && vy < gridSize && !bgMask[vy][vx] && !visited[vy][vx]) {
            visited[vy][vx] = true;
            q.push([vx, vy]);
          }
        }
      }
      if (comp.length > largestComp.length) largestComp = comp;
    }
  }

  const fgMask = Array.from({ length: gridSize }, () => Array(gridSize).fill(false));
  for (const [x, y] of largestComp) fgMask[y][x] = true;

  const rawLumAt = (x, y) => {
    const [r, g, b] = getSharpRgb(x, y);
    return 0.299 * r + 0.587 * g + 0.114 * b;
  };

  const isBoundary = (x, y) =>
    x === 0 ||
    x === gridSize - 1 ||
    y === 0 ||
    !fgMask[y][x - 1] ||
    !fgMask[y][x + 1] ||
    !fgMask[y - 1][x] ||
    (y + 1 < gridSize && !fgMask[y + 1][x]);

  // Suppress bright studio-wall anti-aliasing bleed along dark hair/ear silhouette edges
  const lumAt = (x, y) => {
    const base = rawLumAt(x, y);
    if (!isBoundary(x, y)) return base;
    let minInterior = base;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1]
    ]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && nx < gridSize && ny >= 0 && ny < gridSize && fgMask[ny][nx] && !isBoundary(nx, ny)) {
        minInterior = Math.min(minInterior, rawLumAt(nx, ny));
      }
    }
    return minInterior;
  };

  const fgLuminances = largestComp.map(([x, y]) => lumAt(x, y)).sort((a, b) => a - b);
  const pLow = fgLuminances[Math.floor(fgLuminances.length * 0.05)] ?? 20;
  const pHigh = fgLuminances[Math.floor(fgLuminances.length * 0.94)] ?? 230;
  const span = Math.max(1, pHigh - pLow);

  const buckets = Array.from({ length: gridSize }, (_, y) =>
    Array.from({ length: gridSize }, (__, x) => {
      if (!fgMask[y][x]) return null;
      const norm = Math.max(0, Math.min(0.9999, (lumAt(x, y) - pLow) / span));
      return Math.floor(norm * 7);
    })
  );

  return { gridSize, buckets };
}

// ============================================================================
// 6. SAMPLE DATA FALLBACK & SVG SHELL FINALIZER
// ============================================================================

export function buildSampleGitHubData(username) {
  const endDate = new Date(Date.UTC(2026, 11, 26));
  const endWeekday = endDate.getUTCDay();
  const totalDays = 52 * 7 + endWeekday + 1;
  const startDate = new Date(endDate.getTime() - (totalDays - 1) * 86400000);

  const weeks = [];
  let currentWeek = [];
  let totalContributions = 0;

  const longestStartIdx = totalDays - 118;
  const longestEndIdx = longestStartIdx + 18;
  const currentStartIdx = totalDays - 6;

  for (let i = 0; i < totalDays; i += 1) {
    const d = new Date(startDate.getTime() + i * 86400000);
    const iso = d.toISOString().slice(0, 10);
    const weekday = d.getUTCDay();
    const r = seededNoise(i + 41);

    let count = 0;
    if (i >= longestStartIdx && i <= longestEndIdx) {
      count = 2 + Math.floor(seededNoise(i + 300) * 9);
    } else if (i >= currentStartIdx) {
      count = 1 + Math.floor(seededNoise(i + 500) * 7);
    } else if (i === longestStartIdx - 1 || i === longestEndIdx + 1 || i === currentStartIdx - 1) {
      count = 0;
    } else if (r > 0.44) {
      count = 1 + Math.floor((r - 0.44) * 14);
    }

    let level = 'NONE';
    if (count >= 10) level = 'FOURTH_QUARTILE';
    else if (count >= 6) level = 'THIRD_QUARTILE';
    else if (count >= 3) level = 'SECOND_QUARTILE';
    else if (count >= 1) level = 'FIRST_QUARTILE';

    totalContributions += count;
    currentWeek.push({ date: iso, contributionCount: count, contributionLevel: level, weekday });

    if (weekday === 6 || i === totalDays - 1) {
      weeks.push({ contributionDays: currentWeek });
      currentWeek = [];
    }
  }

  const allDays = weeks.flatMap((w) => w.contributionDays);
  return {
    username,
    fetchedAt: null,
    isSample: true,
    stats: { commits: 342, pullRequests: 24, issues: 15, stars: 19, repos: 8, followers: 12 },
    languages: [
      { name: 'C#', color: '#178600', size: 42000 },
      { name: 'PHP', color: '#4F5D95', size: 26000 },
      { name: 'JavaScript', color: '#f1e05a', size: 14000 },
      { name: 'Java', color: '#b07219', size: 11000 },
      { name: 'HTML/CSS', color: '#e34c26', size: 7000 }
    ],
    calendar: { totalContributions, weeks },
    streaks: {
      current: { count: 6, start: allDays[currentStartIdx].date, end: allDays[totalDays - 1].date },
      longest: { count: 19, start: allDays[longestStartIdx].date, end: allDays[longestEndIdx].date }
    }
  };
}

export function renderSectionHeader(title, subtitle, theme, rightX, isSample = false) {
  const badgeW = 108;
  const bx = rightX - badgeW;
  const sampleBadge = isSample
    ? `
    <g class="fade-in d6">
      <rect x="${bx}" y="19" width="${badgeW}" height="22" rx="4" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>
      <rect x="${bx + 8}" y="26" width="8" height="8" rx="1.8" fill="${theme.squares[3]}"/>
      <text x="${bx + 22}" y="34" font-family="'JBMono', monospace" font-size="11" font-weight="700" fill="${theme.secondaryText}">Sample data</text>
    </g>`
    : '';

  return `
    <g class="fade-in d0">
      <rect x="32" y="25" width="9" height="9" rx="2" fill="${theme.squares[4]}"/>
      <rect x="45" y="25" width="9" height="9" rx="2" fill="${theme.squares[3]}"/>
      <rect x="58" y="25" width="9" height="9" rx="2" fill="${theme.squares[2]}"/>
      <text x="76" y="34" font-family="'JBMono', monospace" font-size="13" font-weight="700" letter-spacing="0.8" fill="${theme.text}">${escapeXml(title)}</text>
      ${
        subtitle
          ? `<text x="${76 + title.length * 8.7 + 14}" y="34" font-family="'JBMono', monospace" font-size="12" font-weight="400" fill="${theme.secondaryText}">${escapeXml(subtitle)}</text>`
          : ''
      }
    </g>
    ${sampleBadge}
  `;
}

export async function finalizeCardSvg({
  width,
  height,
  title,
  theme,
  loopSeconds = 12,
  delayCount = 48,
  delayStep = 0.036,
  extraCss = '',
  defs = '',
  body
}) {
  const fontCss = await buildEmbeddedFontCss(body);
  const delayCss = Array.from(
    { length: delayCount },
    (_, i) => `.d${i}{animation-delay:${(i * delayStep).toFixed(3)}s}`
  ).join('');

  const baseCss = `
${fontCss}
.sq-pop{transform-box:fill-box;transform-origin:center;animation:sqPop ${loopSeconds}s cubic-bezier(0.22,1,0.36,1) infinite both;}
.fade-in{animation:fadeHold ${loopSeconds}s ease-out infinite both;}
@keyframes sqPop{
  0%{opacity:0;transform:scale(0.3);}
  5.5%{opacity:1;transform:scale(1.08);}
  9%{opacity:1;transform:scale(1);}
  83%{opacity:1;transform:scale(1);}
  89%{opacity:0;transform:scale(0.35);}
  100%{opacity:0;transform:scale(0.3);}
}
@keyframes fadeHold{
  0%{opacity:0;}
  7%{opacity:1;}
  84%{opacity:1;}
  90%{opacity:0;}
  100%{opacity:0;}
}
${delayCss}
${extraCss}
@media (prefers-reduced-motion: reduce){
  *,*::before,*::after{
    animation:none !important;
    transition:none !important;
  }
}
`.trim();

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">`,
    `  <title>${escapeXml(title)}</title>`,
    `  <defs>`,
    `    <style><![CDATA[\n${baseCss}\n]]></style>`,
    defs ? `    ${defs.trim()}` : '',
    `  </defs>`,
    `  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="${theme.card}" stroke="${theme.border}" stroke-width="1"/>`,
    body,
    `</svg>\n`
  ]
    .filter(Boolean)
    .join('\n');
}
