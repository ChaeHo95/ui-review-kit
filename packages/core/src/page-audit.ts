import type { Page } from 'playwright';
import { endWithin } from './time-limit.js';

export type DesignObservation = { id: string; selector: string; evidence: string; review: string };

/** Reading a page takes less than a second. Later than this, a script holds it. */
const READ_LIMIT_MS = 10_000;

export async function waitForAuditPage(page: Page): Promise<string | undefined> {
  const deadline = Date.now() + 3000;
  try {
    await page.waitForLoadState('networkidle', { timeout: 3000 });
    const ready = await page.waitForFunction<false | 'broken' | 'ready', void>(
      () => {
        const images = Array.from(document.images).filter(
          (img) =>
            img.currentSrc || img.getAttribute('src') || img.srcset || img.closest('picture'),
        );
        for (const image of images) if (image.loading === 'lazy') image.loading = 'eager';
        if (images.some((image) => !image.complete) || document.fonts.status !== 'loaded')
          return false;
        // Return false synchronously while polling. A Promise is truthy even if it resolves to false.
        return Promise.allSettled(images.map((image) => image.decode())).then((decoded) =>
          decoded.some((item) => item.status === 'rejected') ? 'broken' : 'ready',
        );
      },
      undefined,
      { timeout: Math.max(1, deadline - Date.now()), polling: 75 },
    );
    const state = await endWithin(ready.jsonValue(), Math.max(1000, deadline - Date.now()));
    if (state === 'broken')
      return 'An image could not load or decode. Check the screenshot and image requests.';
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'TimeoutError') throw error;
    return 'Page did not settle within 3 seconds. Verify the screenshot and retry after the page loads.';
  }
}

export async function inspectDesign(page: Page): Promise<DesignObservation[]> {
  const read = page.evaluate(() => {
    const notes: DesignObservation[] = [];
    const box = (el: Element) => el.getBoundingClientRect();
    const visible = (el: Element) =>
      el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      box(el).width > 0 &&
      box(el).height > 0;
    const selector = (el: Element) => {
      const parts: string[] = [];
      for (
        let node: Element | null = el;
        node && node !== document.body;
        node = node.parentElement
      ) {
        const index = node.parentElement
          ? Array.from(node.parentElement.children).indexOf(node) + 1
          : 1;
        parts.unshift(node.localName + ':nth-child(' + index + ')');
      }
      return parts.join(' > ') || 'body';
    };
    const add = (id: string, el: Element, evidence: string, review: string) =>
      notes.push({ id, selector: selector(el), evidence, review });
    const paragraphs = Array.from(document.querySelectorAll('p')).filter(
      (p) => visible(p) && p.innerText.trim().length >= 80,
    );
    const heading = Array.from(document.querySelectorAll('h1')).find(visible);
    const size = (el: Element) => parseFloat(getComputedStyle(el).fontSize);
    const body = paragraphs[0];
    if (heading && body && size(heading) <= size(body)) {
      add(
        'heading-scale',
        heading,
        'Heading ' + size(heading) + 'px, body ' + size(body) + 'px',
        'Check whether weight, placement, and spacing make the main heading easy to find.',
      );
    }
    const spansLines = (p: Element, line: number) => {
      const range = document.createRange();
      range.selectNodeContents(p);
      let top: number | undefined;
      for (const rect of range.getClientRects()) {
        if (!rect.width || !rect.height) continue;
        top ??= rect.top;
        if (Math.abs(rect.top - top) >= line * 0.9) return true;
      }
      return false;
    };
    for (const p of paragraphs) {
      const line = parseFloat(getComputedStyle(p).lineHeight);
      if (line > 0 && size(p) > 0 && line / size(p) < 1.3 && spansLines(p, line)) {
        add(
          'line-spacing',
          p,
          'Line height ' + line + 'px at ' + size(p) + 'px',
          'Review reading comfort and space between lines.',
        );
        break;
      }
    }
    for (const list of document.querySelectorAll('ul,ol,[role=list]')) {
      const rows = Array.from(list.children)
        .filter((el) => el.matches('li,[role=listitem]') && visible(el))
        .map(box);
      if (rows.length < 4) continue;
      const gaps = rows.slice(1).map((r, i) => Math.round(r.top - rows[i].bottom));
      if (gaps.some((gap) => gap < 0)) continue;
      const rtl = getComputedStyle(list).direction === 'rtl';
      const edges = rows.map((r) => Math.round(rtl ? r.right : r.left));
      for (const [id, values] of [
        ['alignment', edges],
        ['spacing', gaps],
      ] as const) {
        const spread =
          values.reduce((max, n) => Math.max(max, n), -Infinity) -
          values.reduce((min, n) => Math.min(min, n), Infinity);
        if (spread >= 8)
          add(
            id,
            list,
            (id === 'alignment' ? 'Leading edges' : 'Vertical gaps') + ' vary by ' + spread + 'px',
            'Check whether the difference communicates grouping or needs alignment.',
          );
        if (notes.length >= 20) return notes;
      }
    }
    return notes;
  });
  return endWithin(read, READ_LIMIT_MS);
}
