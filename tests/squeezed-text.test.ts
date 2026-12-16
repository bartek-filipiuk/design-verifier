import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { audit } from '../dist/audit.js';
import { validateConfig } from '../dist/config.js';
import { buildReview } from '../dist/review.js';
import type { Snapshot, TextBlock } from '../src/types.js';

const fixtures = new URL('./fixtures/', import.meta.url);
const pages: Record<string, string> = {
  '/anywhere': 'squeezed/b2-grid-anywhere.html', '/breakword': 'squeezed/b2-grid-breakword.html',
  '/guards': 'squeezed/guards.html', '/stolarnia-po': 'stolarnia-po.html', '/stolarnia-przed': 'stolarnia-przed.html',
  '/hyphen': 'squeezed/n08-hyphen-break.html', '/soft-hyphen': 'squeezed/s03-soft-hyphen.html', '/email': 'squeezed/s04-email-card.html',
  '/big-quote': 'squeezed/s01-big-quote.html', '/quote': 'squeezed/n05-quote-moderate.html', '/br': 'squeezed/s02-br-lines.html',
  '/width0': 'squeezed/s05-width0-panel.html', '/grid3': 'squeezed/n09-grid3-768-16px.html',
};

test('squeezed-text: a phone-width two-column grid stacking words is P1; tables, code, nav, buttons, display type, markup line breaks and readable pages are not reported', { timeout: 180000 }, async () => {
  const server = createServer(async (req, res) => {
    const file = pages[new URL(req.url!, 'http://x').pathname];
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(file ? await readFile(new URL(file, fixtures)) : '<!doctype html><title>Index</title><main><h1>Fixtures</h1></main>');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = await mkdtemp(path.join(tmpdir(), 'design-verifier-squeezed-'));
  try {
    const target = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const config = validateConfig({ maxPages: Object.keys(pages).length + 1, settleMs: 0, axe: false, sitemap: false, include: Object.keys(pages), viewports: [
      { name: 'desktop', width: 1440, height: 900 }, { name: 'tablet', width: 768, height: 1024 }, { name: 'mobile', width: 390, height: 844 }] });
    const report = await audit(target, config, path.join(root, 'run'), () => {});
    assert.equal(report.failures.length, 0, JSON.stringify(report.failures));
    const fs = report.findings.filter(f => f.rule === 'squeezed-text');
    const summary = JSON.stringify(fs.map(f => [f.severity, f.evidence.map(e => `${e.url.split('/').pop()} ${e.viewport.split(' ')[0]} ${e.selector} ${e.actual.slice(0, 60)}`)]), null, 1);
    const on = (page: string) => fs.filter(f => f.evidence.some(e => e.url.endsWith(page)));
    for (const page of ['/anywhere', '/breakword']) {
      const [f, ...rest] = on(page);
      assert.ok(f && rest.length === 0 && f.severity === 'P1', `${page}: ${summary}`);
      // Only the phone is squeezed: 390 px minus a 304 px sidebar leaves about 86 px for the text.
      assert.ok(f.evidence.every(e => e.viewport.startsWith('mobile') && e.selector.startsWith('body > div > main > p')), summary);
      const perLine = Number(f.evidence[0]!.actual.match(/words-per-line=([\d.]+)/)![1]);
      assert.ok(perLine < 1.5 && /broken-words=[1-9]/.test(f.evidence[0]!.actual), summary);
    }
    // The 120 px column stacks under two words per line without splitting words: a P2 review.
    const [mid, ...others] = on('/guards');
    assert.ok(mid && others.length === 0 && mid.severity === 'P2' && mid.evidence.every(e => e.selector.startsWith('#mid ')), summary);
    assert.match(mid.evidence[0]!.actual, /broken-words=0/);
    // Readable pages and look-alikes: an ordinary 3-card grid at 768 (also the stolarnia "przed" cards), large display
    // type at full width, line breaks by markup (address, opening hours) and text in a collapsed width: 0 panel.
    for (const page of ['/stolarnia-po', '/stolarnia-przed', '/grid3', '/big-quote', '/quote', '/br', '/width0']) assert.equal(on(page).length, 0, `${page}: ${summary}`);
    // Breaks at hyphens, soft hyphens, e-mail addresses and URLs are not words split mid-word: a narrow column stays P2.
    for (const page of ['/hyphen', '/soft-hyphen']) {
      const [f] = on(page);
      assert.ok(f && f.severity === 'P2' && f.evidence.every(e => /broken-words=0/.test(e.actual)), `${page}: ${summary}`);
    }
    const email = on('/email')[0]!.evidence.find(e => e.viewport.startsWith('tablet') && e.actual.includes('jan.kowalski'));
    assert.ok(email && /broken-words=0/.test(email.actual), summary);
    const snapshot = report.snapshots.find(s => s.url.endsWith('/anywhere') && s.viewport.name === 'mobile')!;
    const review = buildReview(on('/anywhere')[0]!, snapshot, config);
    assert.match(review.observation, /words fit on a line here/); assert.match(review.observation, /split in the middle/);
    assert.equal(report.findings.some(f => f.rule === 'text-line-length' && f.evidence.some(e => e.url.endsWith('/anywhere'))), false);
  } finally { server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }); }
});

test('squeezed-text thresholds: 4 lines and 60 characters, a column under 10 em and 60% of the viewport; P2 under 2.5 words per line, P1 under 1.5 in under 7 em or with split words', async () => {
  const { analyze } = await import('../dist/rules.js');
  const block = (over: Partial<TextBlock>): TextBlock => ({ selector: '#c > p', container: '#c', box: { x: 0, y: 0, width: 90, height: 200 }, cpl: 12, lines: 8, lineWidth: 90, fontSize: '16px', text: 'x', collapsed: false, chars: 120, wordLines: 8, wordsPerLine: 2, brokenWords: 0, ...over });
  const severity = (over: Partial<TextBlock>) => {
    const s = { id: '01-mobile', url: 'https://example.test/', requestedUrl: 'https://example.test/', title: 'T', viewport: { name: 'mobile', width: 390, height: 844 }, status: 200, durationMs: 1, documentWidth: 390, documentHeight: 900, screenshot: 's.jpg', screenshotHeight: 900, elements: [], textBlocks: [block(over)], totalElements: 0, truncated: false, links: [], warnings: [], consoleErrors: [], failedRequests: [], axe: [], axeIncomplete: 0, axePasses: 0, layoutShift: 0, resources: 0, transferBytes: 0 } as Snapshot;
    return analyze([s], validateConfig({})).find(f => f.rule === 'squeezed-text')?.severity ?? 'none';
  };
  assert.equal(severity({}), 'P2');
  assert.equal(severity({ wordsPerLine: 2.5 }), 'none');
  assert.equal(severity({ wordsPerLine: 1.49 }), 'P1');
  assert.equal(severity({ brokenWords: 1 }), 'P1');
  assert.equal(severity({ wordLines: 3 }), 'none');
  assert.equal(severity({ chars: 59 }), 'none');
  assert.equal(severity({ wordsPerLine: undefined }), 'none', 'blocks that were not measured (older snapshots, wide columns) are skipped');
  // Narrowness in em: a 130 px column at 16 px (8.1 em) is a review, not P1; at 170 px (10.6 em) the column is wide enough.
  assert.equal(severity({ wordsPerLine: 1.2, lineWidth: 130, box: { x: 0, y: 0, width: 130, height: 200 } }), 'P2');
  assert.equal(severity({ wordsPerLine: 1.2, lineWidth: 170, box: { x: 0, y: 0, width: 170, height: 200 } }), 'none');
  // Display type at full width: 48 px over 342 px is 7.1 em but most of the screen.
  assert.equal(severity({ wordsPerLine: 1.2, fontSize: '48px', lineWidth: 342, box: { x: 0, y: 0, width: 342, height: 400 } }), 'none');
});
