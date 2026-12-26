import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PROFILE_DIR,
  ROOT_DIR,
  buildPixelTextMask,
  buildSampleGitHubData,
  buildSevenAccentShades,
  escapeXml,
  finalizeCardSvg,
  formatCompactRange,
  interpolateHex,
  loadPhotoGrid,
  placeIcon,
  renderSectionHeader,
  seededNoise,
  wrapText
} from './core.mjs';

const CONFIG_PATH = path.join(PROFILE_DIR, 'config.json');
const DATA_PATH = path.join(PROFILE_DIR, 'data', 'github.json');
const CARDS_DIR = path.join(PROFILE_DIR, 'cards');
const README_PATH = path.join(ROOT_DIR, 'README.md');

// 1. HEADER CARD (1280 x 420)
export async function renderHeaderCard(config, photoGrid, theme, mode) {
  const width = 1280;
  const height = 420;
  const shades7 = buildSevenAccentShades(theme, mode);

  const N = photoGrid.gridSize;
  const pitch = 8;
  const cell = 6.4;
  const gx0 = 44;
  const gy0 = 50;
  const photoRects = [];

  for (let r = 0; r < N; r += 1) {
    for (let c = 0; c < N; c += 1) {
      const bucket = photoGrid.buckets[r][c];
      let fill = theme.squares[0];
      if (bucket !== null) {
        // Flip shades between light and dark mode so face contrast polarity always reads naturally
        const shadeIdx = mode === 'light' ? 6 - bucket : bucket;
        fill = shades7[shadeIdx];
      }
      const delayIdx = Math.min(44, Math.floor(((c + r) / (N * 2 - 2)) * 38));
      photoRects.push(
        `<rect class="sq-pop d${delayIdx}" x="${(gx0 + c * pitch).toFixed(1)}" y="${(gy0 + r * pitch).toFixed(1)}" width="${cell}" height="${cell}" rx="1.6" fill="${fill}"/>`
      );
    }
  }

  const { cols, rows, mask } = buildPixelTextMask(config.headerName, 3, 2);
  const rightX0 = 412;
  const rightY0 = 50;
  const availW = width - rightX0 - 44;
  const namePitch = Math.min(20, Math.floor((availW + 4) / cols));
  const nameCell = Math.max(8, namePitch - 4);
  const nameRx = Math.max(2, Math.round(nameCell * 0.2));

  const baseGridRects = [];
  const randomOverlayRects = [];
  const nameLitRects = [];
  const clipRects = [];

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x = rightX0 + c * namePitch;
      const y = rightY0 + r * namePitch;

      baseGridRects.push(
        `<rect x="${x}" y="${y}" width="${nameCell}" height="${nameCell}" rx="${nameRx}" fill="${theme.squares[0]}"/>`
      );

      const noise = seededNoise(c + 3, r + 7);
      if (noise > 0.52) {
        const randLvl = noise > 0.88 ? 3 : noise > 0.72 ? 2 : 1;
        const colBucket = Math.min(19, Math.floor((c / Math.max(1, cols - 1)) * 19));
        randomOverlayRects.push(
          `<rect class="rand-sq rs${colBucket}" x="${x}" y="${y}" width="${nameCell}" height="${nameCell}" rx="${nameRx}" fill="${theme.squares[randLvl]}" opacity="0"/>`
        );
      }

      if (mask[r][c]) {
        const colBucket = Math.min(29, Math.floor((c / Math.max(1, cols - 1)) * 29));
        nameLitRects.push(
          `<rect class="name-sq ns${colBucket}" x="${x}" y="${y}" width="${nameCell}" height="${nameCell}" rx="${nameRx}" fill="${theme.squares[4]}"/>`
        );
        clipRects.push(
          `<rect x="${x}" y="${y}" width="${nameCell}" height="${nameCell}" rx="${nameRx}"/>`
        );
      }
    }
  }

  const gridPixelW = cols * namePitch - 4;
  const gridPixelH = rows * namePitch - 4;
  const infoY = rightY0 + gridPixelH + 34;
  const roleLines = wrapText(config.role, 64).slice(0, 2);
  const roleSvg = roleLines
    .map(
      (line, idx) =>
        `<text x="${rightX0}" y="${infoY + 26 + idx * 24}" font-family="'JBMono', monospace" font-size="16" font-weight="700" fill="${theme.text}">${escapeXml(line)}</text>`
    )
    .join('\n');

  const locY = infoY + 26 + roleLines.length * 24 + 18;
  const randDelayRules = Array.from(
    { length: 20 },
    (_, i) => `.rs${i}{animation-delay:${(i * 0.035).toFixed(3)}s}`
  ).join('');
  const nameDelayRules = Array.from(
    { length: 30 },
    (_, i) => `.ns${i}{animation-delay:${(0.85 + i * 0.038).toFixed(3)}s}`
  ).join('');

  const extraCss = `
.rand-sq{animation:randGraph 13s ease-in-out infinite both;}
.name-sq{transform-box:fill-box;transform-origin:center;animation:nameLight 13s cubic-bezier(0.22,1,0.36,1) infinite both;}
.sweep-bar{animation:lightSweep 13s ease-in-out infinite both;}
@keyframes randGraph{
  0%{opacity:0;}
  3%{opacity:0.95;}
  9%{opacity:0.95;}
  16%{opacity:0;}
  100%{opacity:0;}
}
@keyframes nameLight{
  0%{opacity:0;transform:scale(0.35);}
  5%{opacity:1;transform:scale(1.1);}
  9%{opacity:1;transform:scale(1);}
  81%{opacity:1;transform:scale(1);}
  87%{opacity:0;transform:scale(0.35);}
  100%{opacity:0;transform:scale(0.35);}
}
@keyframes lightSweep{
  0%,17%{opacity:0;transform:translateX(-220px);}
  21%{opacity:0.95;}
  31%{opacity:0;transform:translateX(${gridPixelW + 220}px);}
  100%{opacity:0;transform:translateX(${gridPixelW + 220}px);}
}
${randDelayRules}
${nameDelayRules}
`.trim();

  const sweepColor = mode === 'light' ? '#FFFFFF' : '#E8FFFF';
  const sweepAlpha = mode === 'light' ? '0.68' : '0.72';

  const defs = `
    <clipPath id="damian-name-clip">
      ${clipRects.join('\n      ')}
    </clipPath>
    <linearGradient id="damian-sweep-grad" x1="0" y1="0" x2="1" y2="0.18">
      <stop offset="0%" stop-color="${sweepColor}" stop-opacity="0"/>
      <stop offset="50%" stop-color="${sweepColor}" stop-opacity="${sweepAlpha}"/>
      <stop offset="100%" stop-color="${sweepColor}" stop-opacity="0"/>
    </linearGradient>
  `;

  const pinY = locY - 12;
  const pixelPin = `
    <g fill="${theme.squares[4]}">
      <rect x="${rightX0 + 3}" y="${pinY}" width="6" height="3" rx="0.8"/>
      <rect x="${rightX0}" y="${pinY + 3}" width="3" height="6" rx="0.8"/>
      <rect x="${rightX0 + 9}" y="${pinY + 3}" width="3" height="6" rx="0.8"/>
      <rect x="${rightX0 + 3}" y="${pinY + 9}" width="6" height="3" rx="0.8"/>
      <rect x="${rightX0 + 4.5}" y="${pinY + 12}" width="3" height="3" rx="0.8"/>
    </g>
  `;

  const body = `
    <rect x="34" y="40" width="340" height="340" rx="8" fill="none" stroke="${theme.border}" stroke-width="1"/>
    <g id="portrait-grid">${photoRects.join('\n      ')}</g>
    <g id="name-grid-base">${baseGridRects.join('\n      ')}</g>
    <g id="name-grid-random">${randomOverlayRects.join('\n      ')}</g>
    <g id="name-grid-lit">${nameLitRects.join('\n      ')}</g>
    <g clip-path="url(#damian-name-clip)">
      <rect class="sweep-bar" x="${rightX0 - 40}" y="${rightY0 - 10}" width="180" height="${gridPixelH + 20}" fill="url(#damian-sweep-grad)" opacity="0"/>
    </g>
    <line x1="${rightX0}" y1="${infoY}" x2="${rightX0 + gridPixelW}" y2="${infoY}" stroke="${theme.border}" stroke-width="1"/>
    <g class="fade-in d14">${roleSvg}</g>
    <g class="fade-in d18">
      ${pixelPin}
      <text x="${rightX0 + 20}" y="${locY}" font-family="'JBMono', monospace" font-size="14" font-weight="400" fill="${theme.secondaryText}">${escapeXml(config.location)}</text>
      <rect x="${rightX0 + 20 + config.location.length * 8.6 + 16}" y="${locY - 9}" width="7" height="7" rx="1.5" fill="${theme.squares[3]}"/>
      <text x="${rightX0 + 20 + config.location.length * 8.6 + 32}" y="${locY}" font-family="'JBMono', monospace" font-size="14" font-weight="700" fill="${theme.squares[4]}">@${escapeXml(config.githubUsername)}</text>
    </g>
  `;

  return finalizeCardSvg({
    width,
    height,
    title: `${config.headerName} — ${config.role} (${config.location})`,
    theme,
    loopSeconds: 13,
    delayCount: 46,
    delayStep: 0.036,
    extraCss,
    defs,
    body
  });
}

// 2. ABOUT CARD (1280 x 288)
export async function renderAboutCard(config, theme) {
  const width = 1280;
  const commits = config.about || [];
  const rowGap = 50;
  const startY = 92;
  const height = startY + Math.max(1, commits.length - 1) * rowGap + 54;
  const graphX = 48;

  const branchElements = [];
  const commitRows = [];

  commits.forEach((item, idx) => {
    const cy = startY + idx * rowGap;
    const shortHash = crypto
      .createHash('sha1')
      .update(`${item.message} (${item.date})`)
      .digest('hex')
      .slice(0, 7);
    const nodeDelay = Math.min(44, idx * 8 + 3);

    if (idx < commits.length - 1) {
      const steps = 4;
      for (let s = 1; s <= steps; s += 1) {
        const sy = cy + s * (rowGap / (steps + 1)) - 2.5;
        branchElements.push(
          `<rect class="sq-pop d${Math.min(46, nodeDelay + s * 2)}" x="${graphX - 2.5}" y="${sy.toFixed(1)}" width="5" height="5" rx="1.2" fill="${theme.squares[2]}"/>`
        );
      }
    }

    const isHead = idx === 0;
    const nodeSize = isHead ? 14 : 11;
    const half = nodeSize / 2;
    branchElements.push(
      `<rect class="sq-pop d${nodeDelay}" x="${graphX - half}" y="${cy - half - 4}" width="${nodeSize}" height="${nodeSize}" rx="2.8" fill="${isHead ? theme.squares[4] : theme.squares[3]}"/>`
    );
    if (isHead) {
      branchElements.push(
        `<rect class="sq-pop d${nodeDelay}" x="${graphX - half - 4}" y="${cy - half - 8}" width="${nodeSize + 8}" height="${nodeSize + 8}" rx="4" fill="none" stroke="${theme.squares[3]}" stroke-width="1.2"/>`
      );
    }

    let msgX = 76 + 7 * 8.4 + 14;
    let headBadge = '';
    if (isHead) {
      const badgeW = 132;
      headBadge = `
        <rect x="${msgX}" y="${cy - 17}" width="${badgeW}" height="22" rx="4" fill="${theme.squares[0]}" stroke="${theme.squares[3]}" stroke-width="1"/>
        <text x="${msgX + 8}" y="${cy - 2}" font-family="'JBMono', monospace" font-size="12.5" font-weight="700" fill="${theme.squares[4]}">${escapeXml('(HEAD -> main)')}</text>
      `;
      msgX += badgeW + 14;
    }

    commitRows.push(`
      <g class="fade-in d${nodeDelay + 1}">
        <text x="76" y="${cy - 1}" font-family="'JBMono', monospace" font-size="13.5" font-weight="700" fill="${theme.squares[4]}">${shortHash}</text>
        ${headBadge}
        <text x="${msgX}" y="${cy - 1}" font-family="'JBMono', monospace" font-size="13.5" font-weight="400" fill="${theme.text}">${escapeXml(item.message)}</text>
        <text x="${width - 36}" y="${cy - 1}" text-anchor="end" font-family="'JBMono', monospace" font-size="12.5" font-weight="400" fill="${theme.secondaryText}">(${escapeXml(item.date)})</text>
      </g>
    `);
  });

  const body = `
    ${renderSectionHeader('ABOUT', '$ git log --graph --oneline', theme, width - 32)}
    <line x1="32" y1="50" x2="${width - 32}" y2="50" stroke="${theme.border}" stroke-width="1"/>
    ${branchElements.join('\n    ')}
    ${commitRows.join('\n    ')}
  `;

  return finalizeCardSvg({
    width,
    height,
    title: 'About Damian — Git commit history log',
    theme,
    loopSeconds: 12,
    delayCount: 48,
    delayStep: 0.04,
    body
  });
}

// 3. STACK CARD (1280 x 366) — 8 square tiles per row
export async function renderStackCard(config, theme) {
  const width = 1280;
  const items = (config.stack || []).map((entry) =>
    typeof entry === 'string' ? { name: entry, icon: entry } : entry
  );
  const perRow = 8;
  const rows = Math.max(1, Math.ceil(items.length / perRow));
  const tileSize = 136;
  const gap = 16;
  const startX = Math.round((width - (perRow * tileSize + (perRow - 1) * gap)) / 2);
  const startY = 66;
  const height = startY + rows * tileSize + (rows - 1) * gap + 32;

  const tiles = [];
  for (let idx = 0; idx < rows * perRow; idx += 1) {
    const r = Math.floor(idx / perRow);
    const c = idx % perRow;
    const tx = startX + c * (tileSize + gap);
    const ty = startY + r * (tileSize + gap);

    if (idx < items.length) {
      const item = items[idx];
      const iconBoxX = tx + (tileSize - 54) / 2;
      const iconBoxY = ty + 22;
      tiles.push(`
        <g class="tile-flip tf${idx}">
          <rect x="${tx}" y="${ty}" width="${tileSize}" height="${tileSize}" rx="8" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>
          <rect x="${tx + 10}" y="${ty + 10}" width="6" height="6" rx="1.4" fill="${theme.squares[2]}"/>
          <rect x="${tx + tileSize - 16}" y="${ty + 10}" width="6" height="6" rx="1.4" fill="${theme.squares[3]}"/>
          <rect x="${iconBoxX}" y="${iconBoxY}" width="54" height="54" rx="8" fill="${theme.card}" stroke="${theme.border}" stroke-width="1"/>
          ${placeIcon(item.icon || item.name, iconBoxX + 12, iconBoxY + 12, 30, theme.squares[4])}
          <text x="${tx + tileSize / 2}" y="${ty + 108}" text-anchor="middle" font-family="'JBMono', monospace" font-size="13" font-weight="700" fill="${theme.text}">${escapeXml(item.name)}</text>
        </g>
      `);
    } else {
      tiles.push(`
        <g opacity="0.45">
          <rect x="${tx}" y="${ty}" width="${tileSize}" height="${tileSize}" rx="8" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1" stroke-dasharray="4 4"/>
          <rect x="${tx + tileSize / 2 - 4}" y="${ty + tileSize / 2 - 4}" width="8" height="8" rx="2" fill="${theme.border}"/>
        </g>
      `);
    }
  }

  const flipDelays = Array.from(
    { length: items.length },
    (_, i) => `.tf${i}{animation-delay:${(0.08 + i * 0.105).toFixed(3)}s}`
  ).join('');

  const extraCss = `
.tile-flip{transform-box:fill-box;transform-origin:center;animation:flipTile 12s cubic-bezier(0.22,1,0.36,1) infinite both;}
@keyframes flipTile{
  0%{opacity:0;transform:scaleX(0.04) scaleY(0.92);}
  6%{opacity:1;transform:scaleX(1.05) scaleY(1);}
  9.5%{opacity:1;transform:scaleX(1) scaleY(1);}
  83%{opacity:1;transform:scaleX(1) scaleY(1);}
  89%{opacity:0;transform:scaleX(0.04) scaleY(0.92);}
  100%{opacity:0;transform:scaleX(0.04) scaleY(0.92);}
}
${flipDelays}
`.trim();

  const body = `
    ${renderSectionHeader('TECH STACK', `// ${items.length} tools • 8 tiles/row`, theme, width - 32)}
    <line x1="32" y1="50" x2="${width - 32}" y2="50" stroke="${theme.border}" stroke-width="1"/>
    ${tiles.join('\n    ')}
  `;

  return finalizeCardSvg({
    width,
    height,
    title: `Tech Stack — ${items.map((i) => i.name).join(', ')}`,
    theme,
    loopSeconds: 12,
    extraCss,
    body
  });
}

// 4. STATS CARD (630 x 352)
export async function renderStatsCard(githubData, theme) {
  const width = 630;
  const height = 352;
  const stats = githubData.stats;
  const metrics = [
    { label: 'Commits', value: stats.commits ?? 0 },
    { label: 'PRs', value: stats.pullRequests ?? 0 },
    { label: 'Issues', value: stats.issues ?? 0 },
    { label: 'Stars', value: stats.stars ?? 0 },
    { label: 'Repos', value: stats.repos ?? 0 }
  ];

  const maxRows = 10;
  const colsPerTower = 3;
  const sq = 16;
  const gap = 4;
  const pitch = sq + gap;
  const towerW = colsPerTower * sq + (colsPerTower - 1) * gap;
  const spacing = 106;
  const firstTowerX = Math.round((width - (metrics.length - 1) * spacing - towerW) / 2);
  const baseBottomY = 294;

  const maxLog = Math.log10(Math.max(10, ...metrics.map((m) => m.value)) + 1);
  const elements = [];

  metrics.forEach((metric, mIdx) => {
    const tx = firstTowerX + mIdx * spacing;
    const activeRows =
      metric.value <= 0
        ? 0
        : Math.max(1, Math.min(maxRows, Math.round((Math.log10(metric.value + 1) / maxLog) * maxRows)));

    for (let row = 0; row < maxRows; row += 1) {
      const ry = baseBottomY - (row + 1) * pitch + gap;
      for (let col = 0; col < colsPerTower; col += 1) {
        elements.push(
          `<rect x="${tx + col * pitch}" y="${ry}" width="${sq}" height="${sq}" rx="3" fill="${theme.squares[0]}" opacity="0.55"/>`
        );
      }
    }

    for (let row = 0; row < activeRows; row += 1) {
      const ry = baseBottomY - (row + 1) * pitch + gap;
      const ratio = (row + 1) / Math.max(1, activeRows);
      const shade = ratio > 0.72 ? theme.squares[4] : ratio > 0.36 ? theme.squares[3] : theme.squares[2];
      const dropIdx = Math.min(39, mIdx * 4 + row * 2);
      const rowSquares = Array.from(
        { length: colsPerTower },
        (_, col) => `<rect x="${tx + col * pitch}" y="${ry}" width="${sq}" height="${sq}" rx="3" fill="${shade}"/>`
      ).join('');
      elements.push(`<g class="block-drop bd${dropIdx}">${rowSquares}</g>`);
    }

    const topBlockY = activeRows > 0 ? baseBottomY - activeRows * pitch + gap : baseBottomY + gap;
    const labelDelay = Math.min(44, mIdx * 4 + activeRows * 2 + 2);
    elements.push(`
      <text class="fade-in d${labelDelay}" x="${tx + towerW / 2}" y="${topBlockY - 9}" text-anchor="middle" font-family="'JBMono', monospace" font-size="14" font-weight="700" fill="${theme.text}">${metric.value.toLocaleString('en-US')}</text>
      <text x="${tx + towerW / 2}" y="324" text-anchor="middle" font-family="'JBMono', monospace" font-size="12" font-weight="700" fill="${theme.secondaryText}">${escapeXml(metric.label)}</text>
    `);
  });

  const dropDelays = Array.from(
    { length: 40 },
    (_, i) => `.bd${i}{animation-delay:${(0.08 + i * 0.038).toFixed(3)}s}`
  ).join('');

  const extraCss = `
.block-drop{animation:dropBlock 12s cubic-bezier(0.22,1,0.36,1) infinite both;}
@keyframes dropBlock{
  0%{opacity:0;transform:translateY(-28px);}
  6%{opacity:1;transform:translateY(2px);}
  9%{opacity:1;transform:translateY(0);}
  83%{opacity:1;transform:translateY(0);}
  89%{opacity:0;transform:translateY(-16px);}
  100%{opacity:0;transform:translateY(-28px);}
}
${dropDelays}
`.trim();

  const body = `
    ${renderSectionHeader('GITHUB STATS', '// log10 scale', theme, width - 28, githubData.isSample)}
    <line x1="28" y1="50" x2="${width - 28}" y2="50" stroke="${theme.border}" stroke-width="1"/>
    <line x1="36" y1="${baseBottomY + 6}" x2="${width - 36}" y2="${baseBottomY + 6}" stroke="${theme.border}" stroke-width="1"/>
    ${elements.join('\n    ')}
  `;

  return finalizeCardSvg({
    width,
    height,
    title: `GitHub Stats — ${metrics.map((m) => `${m.label}: ${m.value}`).join(', ')}`,
    theme,
    loopSeconds: 12,
    delayCount: 46,
    delayStep: 0.038,
    extraCss,
    body
  });
}

// 5. LANGUAGES CARD (630 x 352)
export async function renderLanguagesCard(githubData, theme) {
  const width = 630;
  const height = 352;
  const rawLangs = (githubData.languages || []).filter((l) => l.size > 0);

  const entries =
    rawLangs.length <= 5
      ? rawLangs.map((l) => ({ name: l.name, size: l.size }))
      : [
          ...rawLangs.slice(0, 4).map((l) => ({ name: l.name, size: l.size })),
          { name: 'Other', size: rawLangs.slice(4).reduce((s, l) => s + l.size, 0) }
        ];

  const totalBytes = entries.reduce((sum, e) => sum + e.size, 0);
  const palette = [
    theme.squares[4],
    theme.squares[3],
    theme.squares[2],
    interpolateHex(theme.squares[1], theme.squares[2], 0.45),
    theme.squares[1]
  ];

  let apportioned = [];
  if (totalBytes > 0) {
    const quotas = entries.map((e, idx) => {
      const exact = (e.size / totalBytes) * 100;
      return {
        name: e.name,
        count: Math.floor(exact),
        remainder: exact - Math.floor(exact),
        color: palette[idx % palette.length]
      };
    });
    const rem = 100 - quotas.reduce((sum, q) => sum + q.count, 0);
    const byRem = [...quotas].sort((a, b) => b.remainder - a.remainder);
    for (let i = 0; i < rem; i += 1) byRem[i % byRem.length].count += 1;
    apportioned = quotas.filter((q) => q.count > 0);
  }

  const cellColors = [];
  for (const item of apportioned) {
    for (let k = 0; k < item.count; k += 1) cellColors.push(item.color);
  }
  while (cellColors.length < 100) cellColors.push(theme.squares[0]);

  const gridSquares = [];
  for (let idx = 0; idx < 100; idx += 1) {
    const x = 32 + (idx % 10) * 24;
    const y = 74 + Math.floor(idx / 10) * 24;
    gridSquares.push(
      `<rect x="${x}" y="${y}" width="20" height="20" rx="3.2" fill="${theme.squares[0]}"/>`,
      `<rect class="sq-pop d${Math.floor(idx / 2)}" x="${x}" y="${y}" width="20" height="20" rx="3.2" fill="${cellColors[idx]}"/>`
    );
  }

  const legX = 296;
  const legendItems = apportioned.map((item, idx) => {
    const ly = 88 + idx * 44;
    const miniActive = Math.max(1, Math.round(item.count / 10));
    const miniBar = Array.from(
      { length: 10 },
      (_, m) =>
        `<rect x="${legX + 24 + m * 10}" y="${ly + 16}" width="7" height="7" rx="1.5" fill="${m < miniActive ? item.color : theme.squares[0]}"/>`
    ).join('');

    return `
      <g class="fade-in d${Math.min(48, 8 + idx * 6)}">
        <rect x="${legX}" y="${ly}" width="16" height="16" rx="3.2" fill="${item.color}"/>
        <text x="${legX + 24}" y="${ly + 13}" font-family="'JBMono', monospace" font-size="13.5" font-weight="700" fill="${theme.text}">${escapeXml(item.name)}</text>
        <text x="${width - 32}" y="${ly + 13}" text-anchor="end" font-family="'JBMono', monospace" font-size="13.5" font-weight="700" fill="${theme.secondaryText}">${item.count}%</text>
        ${miniBar}
      </g>
    `;
  });

  const body = `
    ${renderSectionHeader('LANGUAGES', '// 1 square = 1%', theme, width - 28, githubData.isSample)}
    <line x1="28" y1="50" x2="${width - 28}" y2="50" stroke="${theme.border}" stroke-width="1"/>
    ${gridSquares.join('\n    ')}
    ${legendItems.join('\n    ')}
    <text x="${legX}" y="328" font-family="'JBMono', monospace" font-size="11.5" font-weight="400" fill="${theme.secondaryText}">10x10 grid • 100 squares total</text>
  `;

  return finalizeCardSvg({
    width,
    height,
    title: `Top Languages — ${apportioned.map((a) => `${a.name} ${a.count}%`).join(', ')}`,
    theme,
    loopSeconds: 12,
    delayCount: 50,
    delayStep: 0.032,
    body
  });
}

// 6. STREAK CARD (1280 x 288)
export async function renderStreakCard(githubData, theme) {
  const width = 1280;
  const height = 288;
  const weeks = githubData.calendar?.weeks || [];
  const streaks = githubData.streaks || {
    current: { count: 0, start: null, end: null },
    longest: { count: 0, start: null, end: null }
  };

  const levelMap = {
    NONE: 0,
    FIRST_QUARTILE: 1,
    SECOND_QUARTILE: 2,
    THIRD_QUARTILE: 3,
    FOURTH_QUARTILE: 3
  };

  const calX = 68;
  const calY = 92;
  const sq = 11;
  const pitch = 14;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthLabels = [];
  let lastMonth = -1;
  let lastLabelX = -100;

  const baseSquares = [];
  const streakSquares = [];
  const allDays = [];
  let streakDayIndex = 0;
  const longestTotal = Math.max(1, streaks.longest?.count || 1);

  weeks.forEach((week, wIdx) => {
    const colX = calX + wIdx * pitch;
    const firstDay = week.contributionDays?.[0];
    if (firstDay) {
      const m = Number(firstDay.date.slice(5, 7)) - 1;
      if (m !== lastMonth && colX - lastLabelX >= 36) {
        monthLabels.push(
          `<text x="${colX}" y="${calY - 12}" font-family="'JBMono', monospace" font-size="11" font-weight="400" fill="${theme.secondaryText}">${months[m]}</text>`
        );
        lastMonth = m;
        lastLabelX = colX;
      }
    }

    for (const day of week.contributionDays || []) {
      allDays.push(day);
      const rowY = calY + day.weekday * pitch;
      const baseLvl = levelMap[day.contributionLevel] ?? (day.contributionCount > 0 ? 1 : 0);
      const colDelay = Math.min(29, Math.floor((wIdx / Math.max(1, weeks.length - 1)) * 28));

      baseSquares.push(
        `<rect class="sq-pop d${colDelay}" x="${colX}" y="${rowY}" width="${sq}" height="${sq}" rx="2.2" fill="${theme.squares[baseLvl]}"/>`
      );

      if (
        streaks.longest?.count > 0 &&
        day.date >= streaks.longest.start &&
        day.date <= streaks.longest.end
      ) {
        const sBucket = Math.min(39, Math.floor((streakDayIndex / longestTotal) * 39));
        streakDayIndex += 1;
        streakSquares.push(
          `<rect class="streak-day sd${sBucket}" x="${colX - 0.5}" y="${rowY - 0.5}" width="${sq + 1}" height="${sq + 1}" rx="2.4" fill="${theme.squares[4]}" stroke="${theme.card}" stroke-width="0.8"/>`
        );
      }
    }
  });

  const streakDelayCss = Array.from(
    { length: 40 },
    (_, i) => `.sd${i}{animation-delay:${(1.25 + i * 0.042).toFixed(3)}s}`
  ).join('');

  const extraCss = `
.streak-day{transform-box:fill-box;transform-origin:center;animation:streakIgnite 13s cubic-bezier(0.22,1,0.36,1) infinite both;}
@keyframes streakIgnite{
  0%{opacity:0;transform:scale(0.3);}
  4.5%{opacity:1;transform:scale(1.26);}
  8%{opacity:1;transform:scale(1);}
  78%{opacity:1;transform:scale(1);}
  84%{opacity:0;transform:scale(0.3);}
  100%{opacity:0;transform:scale(0.3);}
}
${streakDelayCss}
`.trim();

  const panelX = 842;
  const panelW = 406;
  const statBoxes = [
    {
      y: 64,
      label: 'TOTAL CONTRIBUTIONS',
      value: `${(githubData.calendar?.totalContributions ?? 0).toLocaleString('en-US')}`,
      range: formatCompactRange(allDays[0]?.date, allDays[allDays.length - 1]?.date),
      highlight: false
    },
    {
      y: 136,
      label: 'CURRENT STREAK',
      value: `${streaks.current?.count ?? 0} days`,
      range:
        streaks.current?.count > 0
          ? formatCompactRange(streaks.current.start, streaks.current.end)
          : 'No active streak today',
      highlight: false
    },
    {
      y: 208,
      label: 'LONGEST STREAK',
      value: `${streaks.longest?.count ?? 0} days`,
      range:
        streaks.longest?.count > 0
          ? formatCompactRange(streaks.longest.start, streaks.longest.end)
          : 'No contributions recorded',
      highlight: true
    }
  ];

  const panelsSvg = statBoxes
    .map(
      (box, idx) => `
        <g class="fade-in d${16 + idx * 6}">
          <rect x="${panelX}" y="${box.y}" width="${panelW}" height="60" rx="7" fill="${theme.squares[0]}" stroke="${box.highlight ? theme.squares[4] : theme.border}" stroke-width="${box.highlight ? '1.4' : '1'}"/>
          <rect x="${panelX + 14}" y="${box.y + 14}" width="8" height="8" rx="1.8" fill="${box.highlight ? theme.squares[4] : theme.squares[3]}"/>
          <text x="${panelX + 28}" y="${box.y + 22}" font-family="'JBMono', monospace" font-size="11" font-weight="700" fill="${theme.secondaryText}">${box.label}</text>
          <text x="${panelX + 14}" y="${box.y + 45}" font-family="'JBMono', monospace" font-size="16" font-weight="700" fill="${box.highlight ? theme.squares[4] : theme.text}">${escapeXml(box.value)}</text>
          <text x="${panelX + panelW - 14}" y="${box.y + 45}" text-anchor="end" font-family="'JBMono', monospace" font-size="11.5" font-weight="400" fill="${theme.secondaryText}">${escapeXml(box.range)}</text>
        </g>`
    )
    .join('\n');

  const legendSquares = theme.squares
    .map((col, idx) => `<rect x="${678 + idx * 15}" y="225" width="11" height="11" rx="2.2" fill="${col}"/>`)
    .join('');

  const body = `
    ${renderSectionHeader('CONTRIBUTION STREAK', '// full year & longest streak replay', theme, width - 32, githubData.isSample)}
    <line x1="32" y1="50" x2="${width - 32}" y2="50" stroke="${theme.border}" stroke-width="1"/>
    ${monthLabels.join('\n    ')}
    <text x="32" y="${calY + pitch + 9}" font-family="'JBMono', monospace" font-size="10.5" fill="${theme.secondaryText}">Mon</text>
    <text x="32" y="${calY + 3 * pitch + 9}" font-family="'JBMono', monospace" font-size="10.5" fill="${theme.secondaryText}">Wed</text>
    <text x="32" y="${calY + 5 * pitch + 9}" font-family="'JBMono', monospace" font-size="10.5" fill="${theme.secondaryText}">Fri</text>
    <g id="calendar-year">${baseSquares.join('\n      ')}</g>
    <g id="calendar-longest-streak">${streakSquares.join('\n      ')}</g>
    <g class="fade-in d22">
      <rect x="68" y="225" width="11" height="11" rx="2.2" fill="${theme.squares[4]}"/>
      <text x="86" y="235" font-family="'JBMono', monospace" font-size="11.5" fill="${theme.secondaryText}">Longest streak lights up day-by-day</text>
      <text x="642" y="235" font-family="'JBMono', monospace" font-size="11.5" fill="${theme.secondaryText}">Less</text>
      ${legendSquares}
      <text x="758" y="235" font-family="'JBMono', monospace" font-size="11.5" fill="${theme.secondaryText}">More</text>
    </g>
    ${panelsSvg}
  `;

  return finalizeCardSvg({
    width,
    height,
    title: `Contribution Streak — Total: ${githubData.calendar?.totalContributions ?? 0}, Longest streak: ${streaks.longest?.count ?? 0} days`,
    theme,
    loopSeconds: 13,
    delayCount: 38,
    delayStep: 0.035,
    extraCss,
    body
  });
}

// 7A. PROJECTS HEADING CARD (1280 x 72)
export async function renderProjectsHeadingCard(config, theme) {
  const width = 1280;
  const height = 72;
  const count = (config.projects || []).length;
  const stripCols = 22;
  const stripX0 = width - 32 - stripCols * 14;
  const stripRects = [];

  for (let r = 0; r < 2; r += 1) {
    for (let c = 0; c < stripCols; c += 1) {
      const n = seededNoise(c + 11, r + 5);
      const lvl = n > 0.8 ? 4 : n > 0.58 ? 3 : n > 0.35 ? 2 : n > 0.18 ? 1 : 0;
      stripRects.push(
        `<rect class="sq-pop d${Math.min(35, c + r * 3)}" x="${stripX0 + c * 14}" y="${23 + r * 14}" width="10" height="10" rx="2" fill="${theme.squares[lvl]}"/>`
      );
    }
  }

  const body = `
    <g class="fade-in d0">
      <rect x="32" y="24" width="10" height="10" rx="2" fill="${theme.squares[4]}"/>
      <rect x="46" y="24" width="10" height="10" rx="2" fill="${theme.squares[3]}"/>
      <rect x="32" y="38" width="10" height="10" rx="2" fill="${theme.squares[2]}"/>
      <rect x="46" y="38" width="10" height="10" rx="2" fill="${theme.squares[4]}"/>
      <text x="70" y="41" font-family="'JBMono', monospace" font-size="15" font-weight="700" letter-spacing="0.8" fill="${theme.text}">FEATURED PROJECTS</text>
      <text x="256" y="41" font-family="'JBMono', monospace" font-size="12.5" font-weight="400" fill="${theme.secondaryText}">// ${count} repositories • select a card to open</text>
    </g>
    ${stripRects.join('\n    ')}
  `;

  return finalizeCardSvg({
    width,
    height,
    title: `Featured Projects (${count} repositories)`,
    theme,
    loopSeconds: 12,
    delayCount: 38,
    delayStep: 0.035,
    body
  });
}

// 7B. PROJECT CARD (630 x 216)
export async function renderProjectCard(project, index, theme) {
  const width = 630;
  const height = 216;
  const descSvg = wrapText(project.description, 56)
    .slice(0, 3)
    .map(
      (line, idx) =>
        `<text x="30" y="${92 + idx * 22}" font-family="'JBMono', monospace" font-size="13" font-weight="400" fill="${theme.secondaryText}">${escapeXml(line)}</text>`
    )
    .join('\n');

  const matrixRects = [];
  for (let r = 0; r < 2; r += 1) {
    for (let c = 0; c < 4; c += 1) {
      matrixRects.push(
        `<rect class="sq-pop d${c * 3 + r * 2 + 2}" x="${width - 118 + c * 12}" y="${25 + r * 12}" width="8" height="8" rx="1.8" fill="${theme.squares[((c + r + index) % 4) + 1]}"/>`
      );
    }
  }

  let tagCursorRight = width - 30;
  const tagChips = [...(project.tags || [])]
    .reverse()
    .map((tag, tIdx) => {
      const chipW = Math.round(tag.length * 8.2 + 20);
      tagCursorRight -= chipW;
      const chipX = tagCursorRight;
      tagCursorRight -= 8;
      return `
        <g class="sq-pop d${10 + tIdx * 3}">
          <rect x="${chipX}" y="164" width="${chipW}" height="24" rx="4" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>
          <text x="${chipX + chipW / 2}" y="180" text-anchor="middle" font-family="'JBMono', monospace" font-size="11.5" font-weight="700" fill="${theme.secondaryText}">${escapeXml(tag)}</text>
        </g>`;
    })
    .join('\n');

  const body = `
    <g class="fade-in d1">
      <rect x="30" y="25" width="24" height="24" rx="5" fill="${theme.squares[0]}" stroke="${theme.squares[3]}" stroke-width="1"/>
      <rect x="36" y="31" width="5" height="5" rx="1" fill="${theme.squares[4]}"/>
      <rect x="43" y="31" width="5" height="5" rx="1" fill="${theme.squares[3]}"/>
      <rect x="36" y="38" width="5" height="5" rx="1" fill="${theme.squares[2]}"/>
      <rect x="43" y="38" width="5" height="5" rx="1" fill="${theme.squares[4]}"/>
      <text x="66" y="43" font-family="'JBMono', monospace" font-size="17" font-weight="700" fill="${theme.text}">${escapeXml(project.name)}</text>
    </g>
    ${matrixRects.join('\n    ')}
    <g class="sq-pop d8">
      <rect x="${width - 54}" y="23" width="24" height="24" rx="5" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>
      <path d="M${width - 46} 39L${width - 38} 31M${width - 44} 31H${width - 38}V37" fill="none" stroke="${theme.squares[4]}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
    <line x1="30" y1="62" x2="${width - 30}" y2="62" stroke="${theme.border}" stroke-width="1"/>
    <g class="fade-in d5">${descSvg}</g>
    <g class="sq-pop d7">
      <rect x="30" y="170" width="12" height="12" rx="2.8" fill="${theme.squares[4]}"/>
      <text x="49" y="181" font-family="'JBMono', monospace" font-size="12.5" font-weight="700" fill="${theme.text}">${escapeXml(project.language)}</text>
    </g>
    ${tagChips}
  `;

  return finalizeCardSvg({
    width,
    height,
    title: `${project.name} (${project.language}) — ${project.description}`,
    theme,
    loopSeconds: 12,
    delayCount: 28,
    delayStep: 0.045,
    body
  });
}

// 8. LINK BUTTON CARD (300 x 84)
export async function renderLinkCard(link, index, theme) {
  const width = 300;
  const height = 84;
  const pips = [];
  for (let r = 0; r < 2; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      pips.push(
        `<rect class="sq-pop d${(c + r) * 3 + 2}" x="${width - 54 + c * 12}" y="${31 + r * 12}" width="8" height="8" rx="1.8" fill="${theme.squares[((r + c + index) % 4) + 1]}"/>`
      );
    }
  }

  const body = `
    <g class="sq-pop d1">
      <rect x="18" y="18" width="48" height="48" rx="8" fill="${theme.squares[0]}" stroke="${theme.squares[3]}" stroke-width="1.2"/>
      ${placeIcon(link.icon || link.label, 30, 30, 24, theme.squares[4])}
    </g>
    <g class="fade-in d4">
      <text x="80" y="47" font-family="'JBMono', monospace" font-size="15.5" font-weight="700" fill="${theme.text}">${escapeXml(link.label)}</text>
    </g>
    ${pips.join('\n    ')}
  `;

  return finalizeCardSvg({
    width,
    height,
    title: `${link.label} — ${link.url.replace(/^(?:mailto:|https?:\/\/)/, '').replace(/\/$/, '')}`,
    theme,
    loopSeconds: 11,
    delayCount: 20,
    delayStep: 0.05,
    body
  });
}

// 9. FOOTER CARD (1280 x 134)
export async function renderFooterCard(config, theme) {
  const width = 1280;
  const height = 134;
  const barCount = 42;
  const sq = 15;
  const pitch = 19;
  const barX = 36;
  const barY = 66;

  const trackRects = [];
  const fillRects = [];
  for (let i = 0; i < barCount; i += 1) {
    const x = barX + i * pitch;
    const t = i / (barCount - 1);
    const fill = t > 0.66 ? theme.squares[4] : t > 0.33 ? theme.squares[3] : theme.squares[2];
    trackRects.push(`<rect x="${x}" y="${barY}" width="${sq}" height="${sq}" rx="2.8" fill="${theme.squares[0]}"/>`);
    fillRects.push(`<rect class="sq-pop d${i + 3}" x="${x}" y="${barY}" width="${sq}" height="${sq}" rx="2.8" fill="${fill}"/>`);
  }

  const doneX = barX + barCount * pitch + 20;
  const doneDelay = barCount + 5;

  const body = `
    <g class="fade-in d0">
      <rect x="36" y="29" width="10" height="10" rx="2" fill="${theme.squares[4]}"/>
      <text x="56" y="39" font-family="'JBMono', monospace" font-size="14" font-weight="700" fill="${theme.squares[4]}">$</text>
      <text x="72" y="39" font-family="'JBMono', monospace" font-size="14" font-weight="700" fill="${theme.text}">git push origin main</text>
      <text x="${width - 36}" y="39" text-anchor="end" font-family="'JBMono', monospace" font-size="12" font-weight="400" fill="${theme.secondaryText}">origin/${escapeXml(config.githubUsername)}</text>
    </g>
    <g id="push-bar-track">${trackRects.join('\n      ')}</g>
    <g id="push-bar-fill">${fillRects.join('\n      ')}</g>
    <g class="sq-pop d${doneDelay}">
      <rect x="${doneX}" y="${barY - 6}" width="${width - 36 - doneX}" height="27" rx="5" fill="${theme.squares[0]}" stroke="${theme.squares[3]}" stroke-width="1"/>
      <rect x="${doneX + 10}" y="${barY + 3}" width="9" height="9" rx="2" fill="${theme.squares[4]}"/>
      <text x="${doneX + 27}" y="${barY + 12}" font-family="'JBMono', monospace" font-size="13.5" font-weight="700" fill="${theme.text}">Everything up-to-date</text>
    </g>
    <text class="fade-in d${doneDelay}" x="36" y="109" font-family="'JBMono', monospace" font-size="11.5" font-weight="400" fill="${theme.secondaryText}">Enumerating objects: 100% (${barCount}/${barCount}), done.</text>
  `;

  return finalizeCardSvg({
    width,
    height,
    title: 'git push origin main — Everything up-to-date',
    theme,
    loopSeconds: 12,
    delayCount: barCount + 8,
    delayStep: 0.042,
    body
  });
}

// ============================================================================
// README GENERATOR & CLI ENTRYPOINT
// ============================================================================

async function loadGitHubData(username) {
  try {
    const parsed = JSON.parse(await fs.readFile(DATA_PATH, 'utf8'));
    return { ...parsed, isSample: Boolean(parsed.isSample) };
  } catch {
    console.log('[render] profile/data/github.json not found. Using sample data with "Sample data" badges.');
    return buildSampleGitHubData(username);
  }
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function pictureTag(baseName, widthAttr, altText, inline = false) {
  const safeAlt = escapeXml(altText);
  if (inline) {
    return `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${baseName}-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/${baseName}-light.svg"><img alt="${safeAlt}" src="profile/cards/${baseName}-light.svg" width="${widthAttr}"></picture>`;
  }
  return [
    `<picture>`,
    `  <source media="(prefers-color-scheme: dark)" srcset="profile/cards/${baseName}-dark.svg">`,
    `  <source media="(prefers-color-scheme: light)" srcset="profile/cards/${baseName}-light.svg">`,
    `  <img alt="${safeAlt}" src="profile/cards/${baseName}-light.svg" width="${widthAttr}">`,
    `</picture>`
  ].join('\n');
}

function linkedPictureTag(url, baseName, widthAttr, altText) {
  return `<a href="${escapeXml(url)}">${pictureTag(baseName, widthAttr, altText, true)}</a>`;
}

function buildReadmeMarkdown(config, projectEntries, linkEntries) {
  const stackList = (config.stack || []).map((s) => (typeof s === 'string' ? s : s.name)).join(', ');
  const blocks = [
    `<p align="center">\n${pictureTag('header', '100%', `${config.headerName} — ${config.role} based in ${config.location}`)}\n</p>`,
    `<p align="center">\n${pictureTag('about', '100%', `About ${config.headerName}: recent commit-style milestones`)}\n</p>`,
    `<p align="center">\n${pictureTag('stack', '100%', `Tech Stack: ${stackList}`)}\n</p>`,
    [
      `<p align="center">`,
      `  ${pictureTag('stats', '49%', `${config.githubUsername} GitHub statistics`, true)}`,
      `  ${pictureTag('languages', '49%', `${config.githubUsername} top programming languages`, true)}`,
      `</p>`
    ].join('\n'),
    `<p align="center">\n${pictureTag('streak', '100%', `${config.githubUsername} yearly contribution graph and streak stats`)}\n</p>`,
    `<p align="center">\n${pictureTag('projects-heading', '100%', 'Featured Projects')}\n</p>`
  ];

  for (let i = 0; i < projectEntries.length; i += 2) {
    const pairMarkup = projectEntries
      .slice(i, i + 2)
      .map((entry) =>
        linkedPictureTag(
          entry.project.url,
          entry.baseName,
          '44%',
          `${entry.project.name} (${entry.project.language}): ${entry.project.description}`
        )
      )
      .join('\n  ');
    blocks.push(`<p align="center">\n  ${pairMarkup}\n</p>`);
  }

  if (linkEntries.length > 0) {
    const linksMarkup = linkEntries
      .map((entry) =>
        linkedPictureTag(
          entry.link.url,
          entry.baseName,
          '21%',
          `${entry.link.label}: ${entry.link.url.replace(/^mailto:/, '')}`
        )
      )
      .join('\n  ');
    blocks.push(`<p align="center">\n  ${linksMarkup}\n</p>`);
  }

  blocks.push(
    `<p align="center">\n${pictureTag('footer', '100%', 'git push origin main — Everything up-to-date')}\n</p>`
  );

  return `${blocks.join('\n\n')}\n`;
}

export async function renderAll() {
  const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const githubData = await loadGitHubData(config.githubUsername);
  const photoGrid = await loadPhotoGrid(config.photo);

  await fs.mkdir(CARDS_DIR, { recursive: true });
  const existingFiles = await fs.readdir(CARDS_DIR);
  await Promise.all(
    existingFiles.filter((f) => f.endsWith('.svg')).map((f) => fs.unlink(path.join(CARDS_DIR, f)))
  );

  const projectEntries = (config.projects || []).map((project, index) => ({
    project,
    index,
    baseName: `project-${index + 1}-${slugify(project.name)}`
  }));

  const linkEntries = (config.links || []).map((link, index) => ({
    link,
    index,
    baseName: `link-${index + 1}-${slugify(link.label)}`
  }));

  let count = 0;
  for (const mode of ['light', 'dark']) {
    const theme = config.themes[mode];
    const tasks = [
      ['header', () => renderHeaderCard(config, photoGrid, theme, mode)],
      ['about', () => renderAboutCard(config, theme)],
      ['stack', () => renderStackCard(config, theme)],
      ['stats', () => renderStatsCard(githubData, theme)],
      ['languages', () => renderLanguagesCard(githubData, theme)],
      ['streak', () => renderStreakCard(githubData, theme)],
      ['projects-heading', () => renderProjectsHeadingCard(config, theme)],
      ...projectEntries.map((e) => [e.baseName, () => renderProjectCard(e.project, e.index, theme)]),
      ...linkEntries.map((e) => [e.baseName, () => renderLinkCard(e.link, e.index, theme)]),
      ['footer', () => renderFooterCard(config, theme)]
    ];

    for (const [baseName, buildFn] of tasks) {
      const svg = await buildFn();
      await fs.writeFile(path.join(CARDS_DIR, `${baseName}-${mode}.svg`), svg, 'utf8');
      count += 1;
    }
  }

  await fs.writeFile(README_PATH, buildReadmeMarkdown(config, projectEntries, linkEntries), 'utf8');
  console.log(`[render] Generated ${count} SVG cards in profile/cards/ and updated README.md.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  renderAll().catch((error) => {
    console.error('[render] Failed to render cards:', error);
    process.exit(1);
  });
}
