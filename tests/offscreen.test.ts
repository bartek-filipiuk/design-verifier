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

test('horizontal-overflow: content cut off past the viewport edge is reported; moving tracks and decoration are not', { timeout: 120000 }, async () => {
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
    const config = validateConfig({ maxPages: pages.length + 1, settleMs: 0, axe: false, sitemap: false, include: pages.map(p => `/${p}`), viewports: [{ name: 'mobile', width: 390, height: 844 }] });
    const report = await audit(target, config, path.join(root, 'run'), () => {});
    assert.equal(report.failures.length, 0, JSON.stringify(report.failures));
    const overflow = report.findings.filter(f => f.rule === 'horizontal-overflow');
    const on = (page: string) => overflow.flatMap(f => f.evidence.filter(e => e.url.endsWith(`/${page}`)).map(e => ({ f, e })));
    const summary = JSON.stringify(overflow.map(f => f.evidence.map(e => `${e.url.split('/').pop()} ${e.selector} ${e.actual.slice(0, 90)}`)), null, 1);
    const cut = overflow.find(f => f.title.startsWith('Content is cut off'));
    assert.ok(cut && cut.severity === 'P1' && cut.confidence === 'high', summary);

    // Fixed header wider than the phone, also one with a vertical-only hide-on-scroll transform.
    for (const page of ['b1-fixed.html', 'fixed-header-transform.html']) {
      const [hit] = on(page);
      assert.ok(hit && hit.f === cut && hit.e.selector === 'body > header' && /position: fixed/.test(hit.e.actual), `${page}: ${summary}`);
    }
    // overflow-x: hidden on html/body, on body only, and on a page wrapper (overflow-x-hidden): the culprit, not html.
    for (const [page, clip] of [['b1-hidden.html', 'body'], ['w2-body-only-hidden.html', 'body'], ['w1-wrapper-hidden.html', 'body > div']] as const) {
      const hits = on(page);
      assert.ok(hits.length >= 1 && hits.every(h => h.f === cut && h.e.selector !== 'html'), `${page}: ${summary}`);
      assert.ok(hits.some(h => h.e.actual.includes(`clipped by ${clip} (`) && h.e.actual.includes('text="Konto"')), `${page}: ${summary}`);
    }
    // A long code line widening the article under a clipped body: paragraphs and code are cut.
    const [pre] = on('b3-pre-hidden.html');
    assert.ok(pre && pre.f === cut && pre.e.selector === 'body > main > article', summary);
    // A decorative blob that widens the page is still a sideways scroll, now named instead of `html`.
    const [blob] = on('b5-blob.html');
    assert.ok(blob && blob.f !== cut && blob.e.selector === 'body > main > section > div' && /document=\d+px/.test(blob.e.actual), summary);
    // Intentional patterns: marquee, overflow-x:auto carousel, transform carousel track, off-canvas menus,
    // clipped hero decoration, an aria-hidden logo row and text clipped by a card inside the screen.
    for (const page of ['w3-marquee.html', 'w4-carousel-auto.html', 'carousel-transform.html', 'offcanvas.html', 'w5-hero-decor-clipped.html', 'aria-hidden-track.html', 'inner-clip.html']) {
      assert.deepEqual(on(page).map(h => h.e.selector), [], `${page}: ${summary}`);
    }
    const snapshot = report.snapshots.find(s => s.url.endsWith('/w1-wrapper-hidden.html'))!;
    const review = buildReview(cut, snapshot, config);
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
});
