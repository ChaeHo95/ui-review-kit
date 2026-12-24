import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../packages/core/package.json', import.meta.url))('playwright');
const file = process.argv[2];
const browser = await chromium.launch();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function round({ delay = 0, hold = 0, drag = true, twice = false }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto('file://' + file);
  await page.waitForSelector('.stage-canvas');
  const session = await context.newCDPSession(page);
  await page.getByRole('button', { name: 'Slider', exact: true }).tap();
  await page.locator('.slider-stage').scrollIntoViewIfNeeded();
  const box = await page.locator('.slider-stage').boundingBox();
  const y = box.y + 30;
  const touch = (type, x) => session.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  if (drag) {
    await touch('touchStart', box.x + box.width * 0.5);
    await touch('touchMove', box.x + box.width * 0.3);
    await touch('touchMove', box.x + box.width * 0.2);
    for (let i = 0; i < hold; i += 1) { await pause(20); await touch('touchMove', box.x + box.width * 0.2 + (i % 2)); }
    await touch('touchEnd', 0);
  }
  const ended = Date.now();
  await pause(delay);
  await page.locator('.route-item').nth(1).tap();
  const gap = Date.now() - ended;
  if (twice) await page.locator('.route-item').nth(1).tap();
  await pause(700);
  const ok = (await page.locator('.check-position').textContent()) === '2 / 4';
  await context.close();
  return { ok, gap };
}
for (const [name, options] of Object.entries({
  'no drag': { drag: false }, 'gap 0': {}, 'gap 50': { delay: 50 }, 'gap 100': { delay: 100 }, 'gap 200': { delay: 200 }, 'gap 300': { delay: 300 }, 'gap 500': { delay: 500 }, 'gap 1000': { delay: 1000 },
  'drag stops before the end': { hold: 10 }, 'two taps': { twice: true },
})) {
  const results = [];
  for (let i = 0; i < 6; i += 1) results.push(...(await Promise.all([round(options), round(options)])));
  console.log(`RESULT ${name}: lost ${results.filter((r) => !r.ok).length} of ${results.length}, gap ${Math.min(...results.map((r) => r.gap))} to ${Math.max(...results.map((r) => r.gap))} ms`);
}
await browser.close();
