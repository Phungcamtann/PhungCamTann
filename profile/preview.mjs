import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { PROFILE_DIR, ROOT_DIR } from './core.mjs';
import {
  renderLanguagesCard,
  renderProjectCard,
  renderStatsCard,
  renderStreakCard
} from './render.mjs';

const execFileAsync = promisify(execFile);
const CARDS_DIR = path.join(PROFILE_DIR, 'cards');
const CONFIG_PATH = path.join(PROFILE_DIR, 'config.json');
const DATA_PATH = path.join(PROFILE_DIR, 'data', 'github.json');
const README_PATH = path.join(ROOT_DIR, 'README.md');
const PORT = Number(process.env.PORT || 4173);

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function validateSvgFile(filePath, expectSampleLabel) {
  const fileName = path.basename(filePath);
  const content = await fs.readFile(filePath, 'utf8');

  assert.match(content, /^<svg\s[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, `${fileName}: missing root <svg xmlns>`);
  assert.ok(content.trim().endsWith('</svg>'), `${fileName}: missing closing </svg>`);
  assert.ok(!/<script\b/i.test(content), `${fileName}: <script> is forbidden`);
  assert.ok(!/\bon[a-z]+\s*=/i.test(content), `${fileName}: inline event handler is forbidden`);
  assert.ok(!/:hover\b/i.test(content), `${fileName}: :hover is forbidden`);
  assert.ok(!/@import\b/i.test(content), `${fileName}: @import is forbidden`);

  const withoutXmlns = content.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '');
  assert.ok(!/https?:\/\//i.test(withoutXmlns), `${fileName}: contains external http(s) URL`);

  const fontMatches = [...content.matchAll(/data:font\/woff2;base64,([A-Za-z0-9+/=]+)/g)];
  assert.ok(fontMatches.length >= 1, `${fileName}: missing base64 embedded WOFF2 font`);
  for (const match of fontMatches) {
    const byteLen = Buffer.from(match[1], 'base64').length;
    assert.ok(byteLen > 400 && byteLen < 45000, `${fileName}: unexpected subset font size (${byteLen} bytes)`);
  }

  assert.match(content, /@keyframes\s+[a-zA-Z0-9_-]+/, `${fileName}: missing @keyframes`);
  const durations = [...content.matchAll(/animation:[^;]*?\b(\d+(?:\.\d+)?)s\b/g)].map((m) => Number(m[1]));
  assert.ok(durations.length > 0, `${fileName}: missing animation duration`);
  for (const d of durations) {
    assert.ok(d >= 10 && d <= 14, `${fileName}: animation loop ${d}s outside 10-14s range`);
  }
  assert.match(content, /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/, `${fileName}: missing prefers-reduced-motion`);

  if (expectSampleLabel) {
    assert.ok(content.includes('>Sample data<'), `${fileName}: missing "Sample data" label`);
  }

  const meta = await sharp(Buffer.from(content)).metadata();
  assert.equal(meta.format, 'svg', `${fileName}: sharp did not recognize valid SVG`);
  if (fileName.startsWith('header-')) {
    assert.equal(meta.width, 1280);
    assert.equal(meta.height, 420);
  } else if (
    fileName.startsWith('about-') ||
    fileName.startsWith('stack-') ||
    fileName.startsWith('streak-') ||
    fileName.startsWith('projects-heading-') ||
    fileName.startsWith('footer-')
  ) {
    assert.equal(meta.width, 1280);
  } else if (
    fileName.startsWith('stats-') ||
    fileName.startsWith('languages-') ||
    fileName.startsWith('project-')
  ) {
    assert.equal(meta.width, 630);
  }

  const pngBuffer = await sharp(Buffer.from(content)).png().toBuffer();
  assert.ok(pngBuffer.length > 1000, `${fileName}: rasterized PNG unexpectedly empty`);
}

export async function runVerification() {
  const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));

  const envWithoutToken = { ...process.env };
  delete envWithoutToken.GITHUB_TOKEN;
  delete envWithoutToken.PROFILE_TOKEN;
  const { stdout } = await execFileAsync(process.execPath, [path.join(PROFILE_DIR, 'fetch.mjs')], {
    env: envWithoutToken
  });
  assert.ok(stdout.includes('GITHUB_TOKEN'), 'fetch.mjs must exit 0 with message when GITHUB_TOKEN is missing');

  const hasRealData = await fileExists(DATA_PATH);
  const files = (await fs.readdir(CARDS_DIR)).filter((f) => f.endsWith('.svg')).sort();
  const expectedFiles = (8 + config.projects.length + config.links.length) * 2;
  assert.equal(files.length, expectedFiles, `Expected ${expectedFiles} SVG files, found ${files.length}`);

  const sampleFlags = [];
  for (const file of files) {
    const usesApiData =
      file.startsWith('stats-') || file.startsWith('languages-') || file.startsWith('streak-');
    const fullPath = path.join(CARDS_DIR, file);
    await validateSvgFile(fullPath, false);
    if (usesApiData) {
      const txt = await fs.readFile(fullPath, 'utf8');
      const hasBadge = txt.includes('>Sample data<');
      if (hasRealData) {
        assert.ok(!hasBadge, `${file}: real GitHub data present, should not show "Sample data"`);
      }
      sampleFlags.push(hasBadge);
    }
  }
  assert.ok(
    sampleFlags.every((flag) => flag === sampleFlags[0]),
    'API data cards must consistently all carry or all omit the "Sample data" badge'
  );

  const readme = await fs.readFile(README_PATH, 'utf8');
  const pictures = [...readme.matchAll(/<picture>[\s\S]*?<\/picture>/g)];
  assert.equal(pictures.length, 8 + config.projects.length + config.links.length);

  for (const [block] of pictures) {
    assert.match(block, /media="\(prefers-color-scheme:\s*dark\)"/);
    assert.match(block, /media="\(prefers-color-scheme:\s*light\)"/);
    for (const [, relPath] of block.matchAll(/(?:srcset|src)="([^"]+)"/g)) {
      assert.ok(await fileExists(path.join(ROOT_DIR, relPath)), `Missing card: ${relPath}`);
    }
    assert.match(block, /<img\b[^>]*\balt="[^"]+"/);
    assert.match(block, /<img\b[^>]*\bwidth="(100%|49%|44%|23%|21%)"/);
  }

  for (const proj of config.projects) assert.ok(readme.includes(`href="${proj.url}"`));
  for (const link of config.links) assert.ok(readme.includes(`href="${link.url}"`));

  // Edge-case unit test
  const zeroData = {
    isSample: true,
    stats: { commits: 0, pullRequests: 0, issues: 1, stars: 0, repos: 0 },
    languages: [],
    calendar: { totalContributions: 0, weeks: [] },
    streaks: { current: { count: 0, start: null, end: null }, longest: { count: 0, start: null, end: null } }
  };
  const edgeSvgs = await Promise.all([
    renderStatsCard(zeroData, config.themes.dark),
    renderLanguagesCard(zeroData, config.themes.dark),
    renderStreakCard(zeroData, config.themes.dark),
    renderProjectCard(
      { name: 'Edge & <Test>', url: 'https://github.com/x/y', description: 'A & B < C', language: 'C#', tags: ['C#'] },
      0,
      config.themes.dark
    )
  ]);
  for (const svg of edgeSvgs) {
    const m = await sharp(Buffer.from(svg)).metadata();
    assert.equal(m.format, 'svg');
  }

  console.log(`[check] All ${files.length} SVGs, README.md layout, no-token fetch, and edge-case tests PASSED.`);
}

function forceSchemeInReadmeHtml(readmeHtml, mode) {
  return readmeHtml.replace(/<picture>[\s\S]*?<\/picture>/g, (pictureBlock) => {
    const imgMatch = pictureBlock.match(/<img\b[^>]*>/);
    return imgMatch ? imgMatch[0].replace(/-light\.svg/g, `-${mode}.svg`) : pictureBlock;
  });
}

async function buildPreviewHtml() {
  const readmeRaw = await fs.readFile(README_PATH, 'utf8');
  const lightHtml = forceSchemeInReadmeHtml(readmeRaw, 'light');
  const darkHtml = forceSchemeInReadmeHtml(readmeRaw, 'dark');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>GitHub Profile README Preview — Phungcamtann (DAMIAN)</title>
  <style>
    :root { color-scheme: light dark; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; background: #161b22; color: #e6edf3; }
    .toolbar {
      position: sticky; top: 0; z-index: 20;
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 12px; padding: 12px 24px;
      background: rgba(13, 17, 23, 0.92); backdrop-filter: blur(8px);
      border-bottom: 1px solid #30363d;
    }
    .toolbar-title { font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 10px; }
    .dot { width: 10px; height: 10px; border-radius: 2px; background: #16E7E7; display: inline-block; }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    button, .nav-link {
      background: #21262d; color: #c9d1d9; border: 1px solid #30363d;
      border-radius: 6px; padding: 6px 12px; font-size: 13px; font-weight: 600;
      cursor: pointer; text-decoration: none;
    }
    button.active { background: #0E6E70; border-color: #16E7E7; color: #ffffff; }
    button:hover, .nav-link:hover { border-color: #8b949e; }
    .stage { display: flex; flex-direction: column; align-items: center; gap: 32px; padding: 28px 16px 64px; }
    .stage.side-by-side { flex-direction: row; align-items: flex-start; justify-content: center; flex-wrap: wrap; }
    .gh-frame { width: 958px; max-width: 100%; border-radius: 6px; border: 1px solid; padding: 32px; }
    .gh-frame.light { background: #ffffff; border-color: #d0d7de; color: #1f2328; }
    .gh-frame.dark { background: #0d1117; border-color: #30363d; color: #e6edf3; }
    .gh-header {
      display: flex; align-items: center; justify-content: space-between;
      font-size: 12px; font-weight: 600; padding-bottom: 14px; margin-bottom: 18px;
      border-bottom: 1px solid currentColor; opacity: 0.72;
    }
    .markdown-body { width: 894px; max-width: 100%; margin: 0 auto; line-height: 1.5; }
    .markdown-body p { margin-top: 0; margin-bottom: 12px; }
    .markdown-body img { max-width: 100%; height: auto; vertical-align: middle; }
    .markdown-body a { text-decoration: none; }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <header class="toolbar">
    <div class="toolbar-title">
      <span class="dot"></span>
      <span>PhungCamTann / README.md — GitHub README Preview (894px)</span>
    </div>
    <div class="controls">
      <button id="btn-both" class="active" onclick="setView('both')">Stacked Light &amp; Dark</button>
      <button id="btn-split" onclick="setView('split')">Side-by-Side</button>
      <button id="btn-light" onclick="setView('light')">Light Only</button>
      <button id="btn-dark" onclick="setView('dark')">Dark Only</button>
      <button id="btn-auto" onclick="setView('auto')">Raw &lt;picture&gt;</button>
      <button onclick="replayAnimations()">↻ Replay Loop</button>
      <a class="nav-link" href="/index.html" target="_blank">Open Portfolio ↗</a>
    </div>
  </header>
  <main id="stage" class="stage">
    <section id="pane-light" class="gh-frame light">
      <div class="gh-header"><span>Phungcamtann / README.md</span><span>LIGHT MODE • 894px</span></div>
      <article class="markdown-body">${lightHtml}</article>
    </section>
    <section id="pane-dark" class="gh-frame dark">
      <div class="gh-header"><span>Phungcamtann / README.md</span><span>DARK MODE • 894px</span></div>
      <article class="markdown-body">${darkHtml}</article>
    </section>
    <section id="pane-auto" class="gh-frame dark hidden">
      <div class="gh-header"><span>Phungcamtann / README.md</span><span>LITERAL &lt;picture&gt;</span></div>
      <article class="markdown-body">${readmeRaw}</article>
    </section>
  </main>
  <script>
    function setView(mode) {
      document.getElementById('stage').classList.toggle('side-by-side', mode === 'split');
      for (const id of ['both', 'split', 'light', 'dark', 'auto']) {
        document.getElementById('btn-' + id).classList.toggle('active', id === mode);
      }
      document.getElementById('pane-light').classList.toggle('hidden', mode !== 'both' && mode !== 'split' && mode !== 'light');
      document.getElementById('pane-dark').classList.toggle('hidden', mode !== 'both' && mode !== 'split' && mode !== 'dark');
      document.getElementById('pane-auto').classList.toggle('hidden', mode !== 'auto');
    }
    function replayAnimations() {
      const stamp = Date.now();
      document.querySelectorAll('img').forEach((img) => {
        img.setAttribute('src', img.getAttribute('src').split('?')[0] + '?t=' + stamp);
      });
      document.querySelectorAll('source').forEach((src) => {
        src.setAttribute('srcset', src.getAttribute('srcset').split('?')[0] + '?t=' + stamp);
      });
    }
  </script>
</body>
</html>`;
}

const MIME_TYPES = {
  '.svg': 'image/svg+xml; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.md': 'text/markdown; charset=utf-8'
};

function startServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
      const pathname = decodeURIComponent(urlObj.pathname);

      if (pathname === '/' || pathname === '/preview') {
        const html = await buildPreviewHtml();
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }

      const safeRel = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
      const targetPath = path.resolve(ROOT_DIR, `.${safeRel}`);
      if (!targetPath.startsWith(ROOT_DIR)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      const data = await fs.readFile(targetPath);
      const ext = path.extname(targetPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    }
  });

  server.listen(PORT, '127.0.0.1', () => {
    console.log(`[preview] README preview: http://127.0.0.1:${PORT} | Portfolio preview: http://127.0.0.1:${PORT}/index.html`);
  });
}

if (process.argv.includes('--check')) {
  runVerification().catch((error) => {
    console.error('[check] Verification failed:', error);
    process.exit(1);
  });
} else {
  startServer();
}
