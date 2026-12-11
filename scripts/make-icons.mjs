// Renders the PNG icons from public/icons/icon.svg. Run with: node scripts/make-icons.mjs
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const svg = readFileSync('public/icons/icon.svg', 'utf8');
// Maskable and Apple icons are cropped by the system, so they get a full-bleed square with the mark inset.
const bleed = svg.replace('rx="112"', 'rx="0"');
const page = (body, size) =>
  `<body style="margin:0;background:#0d0f12"><div style="width:${size}px;height:${size}px;display:grid;place-items:center">${body}</div></body>`;
const jobs = [
  ['icon-192.png', 192, svg, 1],
  ['icon-512.png', 512, svg, 1],
  ['maskable-512.png', 512, bleed, 0.8],
  ['apple-touch-icon.png', 180, bleed, 0.9],
];
const browser = await chromium.launch();
for (const [name, size, src, scale] of jobs) {
  const p = await browser.newPage({ viewport: { width: size, height: size } });
  const inner = src.replace('<svg ', `<svg width="${size * scale}" height="${size * scale}" `);
  await p.setContent(page(inner, size));
  await p.screenshot({ path: `public/icons/${name}`, omitBackground: scale === 1 });
  await p.close();
}
await browser.close();
