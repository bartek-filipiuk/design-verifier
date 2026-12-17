import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { audit } from '../dist/audit.js';
import { validateConfig } from '../dist/config.js';
import { buildReview } from '../dist/review.js';
import type { HeadingBlock, Snapshot } from '../src/types.js';

const fixtures = new URL('./fixtures/heading/', import.meta.url);
const pages: Record<string, string> = {
  '/pl-tight': 'pl-tight.html', '/pl-fixed': 'pl-fixed.html', '/single-line': 'single-line.html', '/en-tight': 'en-tight.html', '/guards': 'guards.html',
};

test('heading-line-height: wrapped Polish headings under 1.1 are P2, English ones without accents P3; fixed, single-line and hidden headings are not reported', { timeout: 180000 }, async () => {
  const server = createServer(async (req, res) => {
    const file = pages[new URL(req.url!, 'http://x').pathname];
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(file ? await readFile(new URL(file, fixtures)) : '<!doctype html><title>Index</title><main><h1>Fixtures</h1></main>');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = await mkdtemp(path.join(tmpdir(), 'design-verifier-heading-'));
  try {
    const target = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const config = validateConfig({ maxPages: Object.keys(pages).length + 1, settleMs: 0, axe: false, sitemap: false, include: Object.keys(pages), viewports: [
      { name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 390, height: 844 }] });
    const report = await audit(target, config, path.join(root, 'run'), () => {});
    assert.equal(report.failures.length, 0, JSON.stringify(report.failures));
    const fs = report.findings.filter(f => f.rule === 'heading-line-height');
    const summary = JSON.stringify(fs.map(f => [f.severity, f.evidence.map(e => `${e.url.split('/').pop()} ${e.viewport.split(' ')[0]} ${e.selector} ${e.actual}`)]), null, 1);
    const on = (page: string, selector?: string) => fs.filter(f => f.evidence.some(e => e.url.endsWith(page) && (!selector || e.selector === selector)));

    // Polish page: the h1 broken by <br> at every width, an h2 that wraps only on the phone, display text in a div,
    // and an 18px card title that stays a P3 review.
    assert.equal(on('/pl-tight').length, 4, summary);
    const h1 = on('/pl-tight', 'body > main > h1')[0]!;
    assert.ok(h1.severity === 'P2' && h1.evidence.length === 2, summary);
    assert.match(h1.evidence[0]!.actual, /^line-height 0\.94 \(45\.12px \/ 48px\), 2 lines; accents: page language pl/);
    assert.match(h1.evidence[0]!.expected, /≥ 1\.1 for wrapped headings with diacritics/);
    assert.equal(h1.id, `DV-${createHash('sha1').update(`heading-line-height:${h1.evidence[0]!.url}:body > main > h1`).digest('hex').slice(0, 8)}`);
    const wrap = on('/pl-tight', '#wrap')[0]!;
    assert.ok(wrap.severity === 'P2' && wrap.evidence.every(e => e.viewport.startsWith('mobile')), summary);
    assert.ok(on('/pl-tight', 'body > main > div')[0]?.severity === 'P2', summary);
    const card = on('/pl-tight', 'body > main > article > h3')[0]!;
    assert.ok(card.severity === 'P3' && /accents: page language pl/.test(card.evidence[0]!.actual) && /review: under 24px/.test(card.evidence[0]!.expected), summary);

    // The same page at line-height 1.14, single-line headings (a .sr-only span inside does not count as a line), and
    // look-alikes: line-height normal, SVG text, hidden, aria-hidden, closed <details>, a collapsed panel, vertical
    // and rotated text (words stack vertically on one line), a 28vw watermark, small paragraph text and a button.
    for (const page of ['/pl-fixed', '/single-line', '/guards']) assert.equal(on(page).length, 0, `${page}: ${summary}`);

    // English without accents is a P3 review; an accented capital makes it P2 whatever the page language.
    assert.ok(on('/en-tight', '#plain')[0]?.severity === 'P3', summary);
    assert.match(on('/en-tight', '#plain')[0]!.evidence[0]!.expected, /review: no diacritics detected/);
    const cafe = on('/en-tight', '#cafe')[0]!;
    assert.ok(cafe.severity === 'P2' && /accents: accented capital/.test(cafe.evidence[0]!.actual), summary);

    const snapshot = report.snapshots.find(s => s.url.endsWith('/pl-tight') && s.viewport.name === 'mobile')!;
    const review = buildReview(h1, snapshot, config);
    assert.match(review.observation, /line-height 0\.94/); assert.match(review.action, /1\.14–1\.2/);
  } finally { server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }); }
});

test('heading-line-height thresholds: two or more lines under 1.1; P2 for accent languages, accented capitals or accents on wrapped lines', async () => {
  const { analyze } = await import('../dist/rules.js');
  const heading = (over: Partial<HeadingBlock>): HeadingBlock => ({ selector: 'body > h1', tag: 'h1', box: { x: 0, y: 0, width: 300, height: 90 }, fontSize: 48, lineHeight: 47, lines: 2, lineTexts: ['Build better', 'websites today'], lang: 'en', ...over });
  const snapshot = (name: string, headings: HeadingBlock[]) => ({ id: `01-${name}`, url: 'https://example.test/', requestedUrl: 'https://example.test/', title: 'T', viewport: { name, width: 390, height: 844 }, status: 200, durationMs: 1, documentWidth: 390, documentHeight: 900, screenshot: 's.jpg', screenshotHeight: 900, elements: [], headings, totalElements: 0, truncated: false, links: [], warnings: [], consoleErrors: [], failedRequests: [], axe: [], axeIncomplete: 0, axePasses: 0, layoutShift: 0, resources: 0, transferBytes: 0 }) as Snapshot;
  const findings = (...snapshots: Snapshot[]) => analyze(snapshots, validateConfig({})).filter(f => f.rule === 'heading-line-height');
  const severity = (over: Partial<HeadingBlock>) => findings(snapshot('mobile', [heading(over)]))[0]?.severity ?? 'none';
  assert.equal(severity({}), 'P3');
  assert.equal(findings(snapshot('mobile', [heading({})]))[0]!.evidence[0]!.actual.startsWith('line-height 0.98 (47px / 48px), 2 lines'), true);
  assert.equal(severity({ lines: 1 }), 'none');
  assert.equal(severity({ lineHeight: 52.8 }), 'none', 'exactly 1.1 passes');
  assert.equal(severity({ lineHeight: 52.7 }), 'none', '1.098 shows as 1.10 and passes');
  assert.equal(severity({ lineHeight: 52.3 }), 'P3');
  for (const lang of ['pl', 'pl-PL', 'cs', 'sk', 'hu', 'de-AT']) assert.equal(severity({ lang }), 'P2', lang);
  assert.equal(severity({ lang: 'plx' }), 'P3');
  // Small titles (cards) stay a review even with accents; 24px and up is P2.
  assert.equal(severity({ lang: 'pl', fontSize: 23.9, lineHeight: 22 }), 'P3');
  assert.equal(severity({ lang: 'pl', fontSize: 24, lineHeight: 24 }), 'P2');
  assert.equal(severity({ lineTexts: ['ŻÓŁW', 'w ogrodzie'] }), 'P2', 'accented capital');
  assert.equal(severity({ lineTexts: ['Ogród', 'w lesie'] }), 'P3', 'a lower-case accent on the first line stays clear of the line above');
  assert.equal(severity({ lineTexts: ['Garden', 'my café'] }), 'P2', 'a lower-case accent on a wrapped line');
  assert.equal(severity({ lineTexts: ['Łąka', 'nad rzeką'] }), 'P3', 'stroke and ogonek are not marks above');
  // One finding per page and selector across viewports, worst severity first.
  const grouped = findings(snapshot('desktop', [heading({ lineHeight: 45 })]), snapshot('mobile', [heading({ lineTexts: ['Ósemka', 'w lesie'] })]));
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0]!.severity, 'P2');
  assert.deepEqual(grouped[0]!.evidence.map(e => e.viewport.split(' ')[0]), ['mobile', 'desktop']);
  assert.equal(findings(snapshot('mobile', []), { ...snapshot('desktop', []), headings: undefined }).length, 0, 'older snapshots without headings');
});
