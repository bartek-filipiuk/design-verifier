import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { audit } from '../dist/audit.js';
import { analyze } from '../dist/rules.js';
import { validateConfig } from '../dist/config.js';
import { buildReview } from '../dist/review.js';
import type { Finding, Snapshot } from '../src/types.js';

const dir = new URL('./fixtures/offscreen/', import.meta.url);

test('horizontal-overflow: content cut off past the viewport edge is reported; moving tracks and decoration are not', { timeout: 180000 }, async () => {
  const pages = (await readdir(dir)).filter(f => f.endsWith('.html')).sort();
  const server = createServer(async (req, res) => {
    const name = path.basename(new URL(req.url!, 'http://x').pathname);
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(pages.includes(name) ? await readFile(new URL(name, dir)) : '<!doctype html><title>Index</title><main><h1>Fixtures</h1></main>');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = await mkdtemp(path.join(tmpdir(), 'design-verifier-offscreen-'));
  try {
    const target = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    // maxPages is capped at 30, so the fixtures are audited in two halves.
    const half = Math.ceil(pages.length / 2), reports = [];
    for (const [i, part] of [pages.slice(0, half), pages.slice(half)].entries()) {
      const config = validateConfig({ maxPages: part.length + 1, settleMs: 0, axe: false, sitemap: false, include: part.map(p => `/${p}`), viewports: [{ name: 'mobile', width: 390, height: 844 }] });
      reports.push({ config, report: await audit(target, config, path.join(root, `run-${i}`), () => {}) });
    }
    for (const { report } of reports) assert.equal(report.failures.length, 0, JSON.stringify(report.failures));
    const overflow = reports.flatMap(r => r.report.findings).filter(f => f.rule === 'horizontal-overflow');
    const isCut = (f: Finding) => f.title.startsWith('Content is cut off');
    const on = (page: string) => overflow.flatMap(f => f.evidence.filter(e => e.url.endsWith(`/${page}`)).map(e => ({ f, e, cut: isCut(f) })));
    const summary = JSON.stringify(overflow.map(f => f.evidence.map(e => `${e.url.split('/').pop()} ${e.selector} ${e.actual.slice(0, 90)}`)), null, 1);
    assert.ok(overflow.filter(isCut).every(f => f.severity === 'P1' && f.confidence === 'high'), summary);

    // Fixed header wider than the phone, also one with a vertical-only hide-on-scroll transform.
    for (const page of ['b1-fixed.html', 'fixed-header-transform.html']) {
      const [hit] = on(page);
      assert.ok(hit && hit.cut && hit.e.selector === 'body > header' && /position: fixed/.test(hit.e.actual), `${page}: ${summary}`);
    }
    // overflow-x: hidden or clip on html/body, on body only, and on a page wrapper (overflow-x-hidden): the culprit, not html.
    for (const [page, selector, clip] of [['b1-hidden.html', 'body > header > nav', 'body'], ['w2-body-only-hidden.html', 'body > header > nav', 'body'],
      ['w1-wrapper-hidden.html', 'body > div > header > nav', 'body > div'], ['n02-fn-nowrap-p-clip.html', 'body > main > p:nth-of-type(1)', 'body'],
      ['n01-fn-heading-hidden.html', 'body > main > h1', 'body'], ['o18-body-anim.html', 'body > main > p', 'body'], ['b3-pre-hidden.html', 'body > main > article', 'body'],
      ['img-body-hidden.html', 'body > main > img', 'body'], ['o10-tabs-hidden.html', 'body > main > div > a:nth-of-type(5)', 'body > main > div'],
      // Endless animations that do not move the element (an animated body background, a pulsing ::before, a pulsing
      // badge beside the text) and a finite entrance that runs only without reduced motion do not hide a cut-off line.
      ['p09-fn-body-bg-anim.html', 'body > main > p', 'body'], ['p10-fn-pseudo-anim.html', 'body > main > section > p', 'body'],
      ['p12-spinner-pulse-ok.html', 'body > main > p', 'body'], ['finite-entrance-nopref.html', 'body > main > p', 'body'],
      // A ::before shine sweeping sideways moves the pseudo-element, not the hero; a paused animation moves nothing.
      ['pseudo-shine.html', 'body > main > section > p', 'body'], ['paused-animation.html', 'body > main > p', 'body'],
      // A box that clips its own nowrap text at the screen edge (no ellipsis) is not an .sr-only span.
      ['self-clip-edge.html', 'body > main > div', 'body'],
      // html/body hiding a whole second column is not a carousel slide waiting for its script.
      ['p11-fn-second-column-off.html', 'body > main > div > div:nth-of-type(2)', 'body']] as const) {
      const hits = on(page);
      assert.ok(hits.length >= 1 && hits.every(h => h.cut && h.e.selector !== 'html'), `${page}: ${summary}`);
      assert.ok(hits.some(h => h.e.selector === selector && h.e.actual.includes(`clipped by ${clip} (`)), `${page}: ${summary}`);
    }
    // A scroller wider than the screen is still cut: an overflow-x: scroll box in an auto-layout table grows to its
    // nowrap text, so nothing scrolls inside it. The chips row beside it scrolls and is fine.
    assert.deepEqual(on('p03-div-own-scroller.html').map(h => h.e.selector), ['body > main > table'], summary);
    // Tabs wholly past a hidden-overflow row are unreachable without JS; a whole slide past it (o16) is only waiting.
    assert.ok(on('o10-tabs-hidden.html').some(h => h.e.actual.includes('text="Łazienki"')), summary);
    // A long word or nowrap line inside a box that fits the screen: the evidence box reaches the text's real edge.
    assert.match(on('n01-fn-heading-hidden.html')[0]!.e.actual, /right edge=(7\d\d)px/);
    // A cut-off fixed bar does not hide a real sideways scroll caused by something else on the same page.
    const n03 = on('n03-onlyclipped-suppress.html');
    assert.ok(n03.some(h => h.cut) && n03.some(h => !h.cut && /document=\d+px/.test(h.e.actual)), summary);
    // A decorative blob that widens the page is still a sideways scroll, now named instead of `html`.
    const [blob] = on('b5-blob.html');
    assert.ok(blob && !blob.cut && blob.e.selector === 'body > main > section > div' && /document=\d+px/.test(blob.e.actual), summary);
    // Intentional patterns: marquees (also ones that stop under reduced motion), auto-scroll and transform carousels,
    // a slider before its script runs, off-canvas menus, collapsed dropdowns, ellipsis truncation, bleeding or
    // decorative images, a watermark word, an aria-hidden logo row and text clipped by a card inside the screen.
    for (const page of ['w3-marquee.html', 'n04-marquee-fullbleed-noquery.html', 'o01-marquee-reduced-reset.html', 'o02-marquee-reduced-none.html',
      'o03-marquee-reduced-padded-bodyhidden.html', 'w4-carousel-auto.html', 'carousel-auto-bodyhidden.html', 'carousel-transform.html', 'o15-swiper-like.html',
      'o16-keen-preinit.html', 'offcanvas.html', 'o11-dropdown-maxheight.html', 'o04-truncate-fullbleed.html', 'w5-hero-decor-clipped.html',
      'o05-fixed-bg-image.html', 'o06-hero-bleed-img-inflow.html', 'o07-hero-bleed-img-abs-wrapper.html', 'img-decorative-body.html', 'img-cover-body.html',
      'o12-giant-deco-text.html', 'aria-hidden-track.html', 'inner-clip.html',
      // Code blocks and chip rows that are their own scroller, text-indent image replacement, visually hidden
      // (.sr-only) text at the screen edge, and an element still sliding in with a finite animation.
      'p01-pre-own-scroller.html', 'p02-hljs-code-scroller.html', 'p14-wrapper-hidden-pre-scroller.html', 'p04-text-indent-logo.html',
      'p05-sr-only-flush-right.html', 'p06-sr-only-padded.html', 'p08-slidein-left-finite.html']) {
      assert.deepEqual(on(page).map(h => h.e.selector), [], `${page}: ${summary}`);
    }
    const { report, config } = reports.find(r => r.report.snapshots.some(s => s.url.endsWith('/w1-wrapper-hidden.html')))!;
    const snapshot = report.snapshots.find(s => s.url.endsWith('/w1-wrapper-hidden.html'))!;
    const review = buildReview(report.findings.find(isCut)!, snapshot, config);
    assert.equal(review.title, 'Content is cut off at the edge of the screen');
    assert.match(review.observation, /nobody can scroll to it/);
  } finally { server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }); }
});

test('horizontal-overflow cut-off evidence honors disabledRules and older snapshots without offscreen data', () => {
  const snapshot = (offscreen?: Snapshot['offscreen']): Snapshot => ({
    id: '01-mobile', url: 'https://example.test/', requestedUrl: 'https://example.test/', title: 'T', viewport: { name: 'mobile', width: 390, height: 844 },
    status: 200, durationMs: 1, documentWidth: 390, documentHeight: 900, screenshot: 's.jpg', screenshotHeight: 900, elements: [], textBlocks: [], offscreen,
    totalElements: 0, truncated: false, links: [], warnings: [], consoleErrors: [], failedRequests: [], axe: [], axeIncomplete: 0, axePasses: 0, layoutShift: 0, resources: 0, transferBytes: 0,
  });
  const header = { selector: 'body > header', box: { x: 0, y: 0, width: 447, height: 48 }, text: 'Konto', cause: 'fixed' as const, content: 'text' as const };
  const rule = (fs: Finding[]) => fs.filter(f => f.rule === 'horizontal-overflow');
  assert.equal(rule(analyze([snapshot([header])], validateConfig({}))).length, 1);
  assert.equal(rule(analyze([snapshot([header])], validateConfig({ disabledRules: ['horizontal-overflow'] }))).length, 0);
  assert.equal(rule(analyze([snapshot([{ ...header, content: 'none' }])], validateConfig({}))).length, 0, 'decorative boxes are not cut-off content');
  assert.equal(rule(analyze([snapshot(undefined)], validateConfig({}))).length, 0);
  // A wide document only counts as a sideways scroll when html/body let the page scroll (older snapshots: assumed).
  const wide = (viewportScrollsX?: boolean) => rule(analyze([{ ...snapshot([]), documentWidth: 500, viewportScrollsX }], validateConfig({}))).length;
  assert.deepEqual([wide(undefined), wide(true), wide(false)], [1, 1, 0]);
});
