// Draws every PNG icon from docs/media/icon.svg with Chromium. Run it by hand after changing the
// SVG, then commit the PNG files: the build only copies them.
// Usage: node packages/extension-reporter/scripts/icons.mjs
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const extension = join(dirname(fileURLToPath(import.meta.url)), '..');
const media = join(extension, '../../docs/media');
const icon = `data:image/svg+xml;base64,${readFileSync(join(media, 'icon.svg')).toString('base64')}`;
const browser = await chromium.launch();

async function draw(path, width, height, html) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<body style="margin:0;background:transparent">${html}`);
  await page.locator('img').evaluate((img) => img.decode());
  await page.screenshot({ path, omitBackground: true });
  await page.close();
}
const square = (size) => `<img src="${icon}" width="${size}" height="${size}" style="display:block">`;

mkdirSync(join(extension, 'icons'), { recursive: true });
for (const size of [16, 32, 48, 128]) await draw(join(extension, 'icons', `icon-${size}.png`), size, size, square(size));
await draw(join(media, 'icon.png'), 512, 512, square(512));
await draw(
  join(media, 'social-preview.png'),
  1280,
  640,
  `<div style="width:1280px;height:640px;box-sizing:border-box;padding:0 110px;display:flex;align-items:center;gap:72px;background:#18181b;color:#fafafa;font-family:system-ui,sans-serif">
    <img src="${icon}" width="340" height="340" style="flex:none">
    <div><div style="font-size:82px;font-weight:750;letter-spacing:-2px">reportthebug</div>
    <div style="font-size:38px;line-height:1.35;margin-top:18px;color:#d4d4d8">One click bug reports that your AI agent can read and fix</div></div>
  </div>`,
);
await browser.close();
