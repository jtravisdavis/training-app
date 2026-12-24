// Renders the PNG icons from public/icons/durian.svg. Run with: node scripts/make-icons.mjs
// A phone can keep an installed icon while its file name stays the same, so a new drawing gets new names
// here, in public/manifest.webmanifest and in index.html.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const svg = readFileSync('public/icons/durian.svg', 'utf8');
// Maskable and Apple icons are cropped by the system, so they get a full-bleed square.
// The maskable one also shrinks the mark, so that a circle crop keeps the drawing whole.
const bleed = (scale) => {
  const out = svg
    .replace('rx="112"', 'rx="0"')
    .replace(
      '<g id="mark">',
      `<g id="mark" transform="translate(256 256) scale(${scale}) translate(-256 -256)">`,
    );
  if (out === svg || !out.includes('scale('))
    throw new Error('durian.svg no longer has the tile corner or the mark group');
  return out;
};
const jobs = [
  ['durian-192.png', 192, svg, true],
  ['durian-512.png', 512, svg, true],
  ['durian-maskable-512.png', 512, bleed(0.88), false],
  ['durian-apple-touch.png', 180, bleed(1), false],
];
const browser = await chromium.launch();
for (const [name, size, src, clear] of jobs) {
  const p = await browser.newPage({ viewport: { width: size, height: size } });
  const sized = src.replace('<svg ', `<svg width="${size}" height="${size}" style="display:block" `);
  await p.setContent(`<body style="margin:0">${sized}</body>`);
  await p.screenshot({ path: `public/icons/${name}`, omitBackground: clear });
  await p.close();
}
await browser.close();
