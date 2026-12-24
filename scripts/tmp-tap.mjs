// tap.mjs FILE ROUNDS PARALLEL THROTTLE: is a tap on a check late, or lost?
import { createRequire } from 'node:module'; const { chromium } = createRequire(new URL('../packages/core/package.json', import.meta.url))('playwright');
const [, , file, rounds = '40', parallel = '8', rate = '6'] = process.argv; const b = await chromium.launch(); let late = 0, lost = 0, n = 0; const delays = [];
const one = async () => {
  const c = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); const p = await c.newPage(); await p.goto('file://' + file); await p.waitForSelector('.stage-canvas'); const s = await c.newCDPSession(p); await s.send('Emulation.setCPUThrottlingRate', { rate: +rate });
  await p.getByRole('button', { name: 'Slider', exact: true }).tap(); await p.locator('.slider-stage').scrollIntoViewIfNeeded(); const box = await p.locator('.slider-stage').boundingBox(); const y = box.y + 30; const t = (type, x) => s.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await t('touchStart', box.x + box.width * 0.5); await t('touchMove', box.x + box.width * 0.3); await t('touchMove', box.x + box.width * 0.2); await t('touchEnd', 0);
  await p.evaluate(() => { globalThis.log = []; for (const e of ['touchstart', 'touchend', 'touchcancel', 'click']) document.addEventListener(e, (ev) => globalThis.log.push(e + '@' + Math.round(performance.now()) + ':' + (ev.target.closest('.route-item')?.dataset.checkIndex ?? ev.target.className)), true); });
  await p.locator('.route-item').nth(1).tap(); const at = Date.now(); n++;
  if ((await p.locator('.check-position').textContent()) === '2 / 4') { await c.close(); return; }
  late++; while (Date.now() - at < 4000 && (await p.locator('.check-position').textContent()) !== '2 / 4') await new Promise((r) => setTimeout(r, 10));
  if ((await p.locator('.check-position').textContent()) === '2 / 4') delays.push(Date.now() - at); else { lost++; console.log('LOST', await p.evaluate(() => globalThis.log.join(' ')), await p.evaluate(() => scrollY)); }
  await c.close();
};
let left = +rounds; await Promise.all(Array.from({ length: +parallel }, async () => { while (left-- > 0) await one(); })); console.log({ rounds: n, late, lost, delays: delays.sort((x, y) => x - y).slice(-8) }); await b.close();
