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
  '/pl-tight': 'pl-tight.html', '/pl-fixed': 'pl-fixed.html', '/single-line': 'single-line.html', '/en-tight': 'en-tight.html', '/guards': 'guards.html', '/edge': 'edge.html',
};

test('heading-line-height: tight wrapped headings are P2 only with marks above letters on a wrapped line; language alone, first-line accents and wrappers that space lines apart are not', { timeout: 180000 }, async () => {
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
    const severityOf = (page: string, selector: string) => { const found = on(page, selector); return found.length === 1 ? found[0]!.severity : found.length ? 'many' : 'none'; };

    // Polish page: the h1 broken by <br> (ć on line 2), an h2 without accents that wraps only on the phone, display
    // text in a div (ń on line 2), and an 18px card title with accents on line 2 that stays a P3 review.
    assert.equal(on('/pl-tight').length, 4, summary);
    const h1 = on('/pl-tight', 'body > main > h1')[0]!;
    assert.ok(h1.severity === 'P2' && h1.evidence.length === 2, summary);
    assert.match(h1.evidence[0]!.actual, /^line-height 0\.94 \(45\.1\d?px \/ 48px\), 2 lines; between lines 1–2; computed line-height 45\.12px; accents: marks above on line 2; lang=pl/);
    assert.match(h1.evidence[0]!.expected, /≥ 1\.1 for wrapped headings with diacritics/);
    assert.equal(h1.title, 'A wrapped heading is set too tight for its accents');
    assert.equal(h1.id, `DV-${createHash('sha1').update(`heading-line-height:${h1.evidence[0]!.url}:body > main > h1`).digest('hex').slice(0, 8)}`);
    const wrap = on('/pl-tight', '#wrap')[0]!;
    assert.ok(wrap.severity === 'P3' && wrap.evidence.every(e => e.viewport.startsWith('mobile')), summary);
    assert.equal(wrap.title, 'A wrapped heading has very tight line spacing');
    assert.doesNotMatch(wrap.explanation, /can touch/);
    assert.match(h1.explanation, /can touch the descenders/);
    assert.match(wrap.evidence[0]!.expected, /review: no diacritics on wrapped lines/);
    assert.equal(severityOf('/pl-tight', 'body > main > div'), 'P2', summary);
    const card = on('/pl-tight', 'body > main > article > h3')[0]!;
    assert.ok(card.severity === 'P3' && /marks above on line 2/.test(card.evidence[0]!.actual) && /review: under 24px/.test(card.evidence[0]!.expected), summary);

    // The same page at line-height 1.14, single-line headings (a .sr-only span inside does not count as a line), and
    // look-alikes: line-height normal, SVG text, hidden, aria-hidden, closed <details>, a collapsed panel, vertical
    // and rotated text (words stack vertically on one line), a 28vw watermark, small paragraph text and a button.
    for (const page of ['/pl-fixed', '/single-line', '/guards']) assert.equal(on(page).length, 0, `${page}: ${summary}`);

    // English without accents is a P3 review; an accented capital on line 2 makes it P2.
    assert.equal(severityOf('/en-tight', '#plain'), 'P3', summary);
    const cafe = on('/en-tight', '#cafe')[0]!;
    assert.ok(cafe.severity === 'P2' && /marks above on line 2; lang=en/.test(cafe.evidence[0]!.actual), summary);

    // Edge cases. Lines are measured from their real distance: a strut from the parent's line-height, flex gaps, a
    // block eyebrow, a nested block between two large words and multi-column flow do not make tight lines.
    // A word shifted by position: relative or a pre-reveal transform does not shrink the line box, and a visually
    // hidden heading is not on screen.
    for (const id of ['C-eyebrow', 'D-strut', 'E-flexcol', 'F-sronly', 'K-split', 'L-stat', 'M-link', 'N-cols', 'O-sup', 'W-offset', 'X-reveal', 'Z-hidden-heading']) assert.equal(severityOf('/edge', `#${id}`), 'none', `${id}: ${summary}`);
    // Tight, but no Latin mark above a letter on a wrapped line: no accents, accents on line 1 only (also as capitals or
    // through text-transform), Cyrillic.
    for (const id of ['A-noaccent', 'B-firstline', 'G-upper', 'H-capfirst', 'J-ru', 'R-acc', 'T-tw']) assert.equal(severityOf('/edge', `#${id}`), 'P3', `${id}: ${summary}`);
    // Marks above on a wrapped line: lower case (café), capitals, percentage line-height, display: contents, letters
    // in separate inline blocks, a block eyebrow above a wrapped title, a long word broken mid-word, and a heading
    // positioned inside a zero-height wrapper.
    for (const id of ['I-cafe', 'P-pct', 'S-contents', 'Q-split', 'V-eyebrow-wrap', 'U-hyphen', 'Y-abs']) assert.equal(severityOf('/edge', `#${id}`), 'P2', `${id}: ${summary}`);
    assert.match(on('/edge', '#G-upper')[0]!.evidence[0]!.actual, /text="ÓSEMKA ŻÓŁWI \/ W LESIE"/, 'evidence text follows text-transform');

    const snapshot = report.snapshots.find(s => s.url.endsWith('/pl-tight') && s.viewport.name === 'mobile')!;
    const review = buildReview(h1, snapshot, config);
    assert.match(review.observation, /0\.94× the font size/); assert.match(review.action, /1\.14–1\.2/);
    assert.match(buildReview(wrap, snapshot, config).observation, /Nothing collides now/);
  } finally { server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }); }
});

test('heading-line-height thresholds: a line pitch under 1.1× the font size; P2 only for a Latin mark above a letter on the lower line of a tight pair, at 24px or more', async () => {
  const { analyze } = await import('../dist/rules.js');
  const heading = (over: Partial<HeadingBlock>): HeadingBlock => ({ selector: 'body > h1', tag: 'h1', box: { x: 0, y: 0, width: 300, height: 90 }, fontSize: 48, lineHeight: 47, lines: 2, lineTexts: ['Build better', 'websites today'], pitches: [47], lang: 'en', ...over });
  const snapshot = (name: string, headings: HeadingBlock[]) => ({ id: `01-${name}`, url: 'https://example.test/', requestedUrl: 'https://example.test/', title: 'T', viewport: { name, width: 390, height: 844 }, status: 200, durationMs: 1, documentWidth: 390, documentHeight: 900, screenshot: 's.jpg', screenshotHeight: 900, elements: [], headings, totalElements: 0, truncated: false, links: [], warnings: [], consoleErrors: [], failedRequests: [], axe: [], axeIncomplete: 0, axePasses: 0, layoutShift: 0, resources: 0, transferBytes: 0 }) as Snapshot;
  const findings = (...snapshots: Snapshot[]) => analyze(snapshots, validateConfig({})).filter(f => f.rule === 'heading-line-height');
  const severity = (over: Partial<HeadingBlock>) => findings(snapshot('mobile', [heading(over)]))[0]?.severity ?? 'none';
  assert.equal(severity({}), 'P3');
  assert.match(findings(snapshot('mobile', [heading({})]))[0]!.evidence[0]!.actual, /^line-height 0\.98 \(47px \/ 48px\), 2 lines; between lines 1–2/);
  assert.equal(severity({ pitches: [] }), 'none', 'single line');
  assert.equal(severity({ pitches: [52.8] }), 'none', 'exactly 1.1 passes');
  assert.equal(severity({ pitches: [52.7] }), 'none', '1.098 shows as 1.10 and passes');
  assert.equal(severity({ pitches: [52.3] }), 'P3');
  assert.equal(severity({ lineHeight: 40, pitches: [72] }), 'none', 'a parent strut or gap spaces the lines apart');
  assert.equal(severity({ lineHeight: 55.2, pitches: [16], lineTexts: ['w ogrodzie', 'Żółw'] }), 'none', 'a shifted word cannot make a line box shorter than its line-height');
  // Mixed font metrics can put the measured pitch a little below the line-height; the line-height is used then.
  assert.match(findings(snapshot('mobile', [heading({ lineHeight: 50, pitches: [49], lineTexts: ['Garden', 'café'] })]))[0]!.evidence[0]!.actual, /^line-height 1\.04 \(50px \/ 48px\)/);
  // Language alone is not enough: accents must sit on a wrapped line.
  for (const lang of ['pl', 'pl-PL', 'cs', 'de-AT']) assert.equal(severity({ lang }), 'P3', lang);
  assert.equal(severity({ lang: 'pl', lineTexts: ['Ogród', 'w lesie'] }), 'P3', 'accent on line 1 only');
  assert.equal(severity({ lang: 'pl', lineTexts: ['Ogród', 'w lesie i polu', 'z Tobą'] , pitches: [47, 47] }), 'P3', 'ogonek and stroke are not marks above');
  assert.equal(severity({ lang: 'pl', lineTexts: ['Ogród', 'który żyje'] }), 'P2', 'accent on line 2 at 48px');
  assert.equal(severity({ lineTexts: ['ŻÓŁW', 'w ogrodzie'] }), 'P3', 'accented capitals on line 1 only');
  assert.equal(severity({ lineTexts: ['Witaj', 'ŻÓŁWIU'] }), 'P2', 'accented capitals on line 2');
  assert.equal(severity({ lineTexts: ['Garden', 'my café'] }), 'P2', 'lower-case accent on line 2');
  assert.equal(severity({ lineTexts: ['Наш новый', 'домашний сайт'], lang: 'ru' }), 'P3', 'Cyrillic й is not a Latin mark');
  assert.equal(severity({ lineTexts: ['Наш', 'дом й'], lang: 'ru' }), 'P3', 'Cyrillic й on line 2');
  // Only tight pairs count: an accent on line 3 below a loose pair is not a P2, below a tight pair it is.
  assert.equal(severity({ lines: 3, lineTexts: ['Garden', 'for you', 'café'], pitches: [47, 60] }), 'P3');
  assert.equal(severity({ lines: 3, lineTexts: ['Garden', 'for you', 'café'], pitches: [60, 47] }), 'P2');
  // The evidence names the tightest pair with an accent on its lower line, not the first one.
  const pairs = findings(snapshot('mobile', [heading({ lines: 4, lineHeight: 40, lineTexts: ['Garden', 'café one', 'plain', 'café two'], pitches: [52, 47, 46] })]))[0]!;
  assert.equal(pairs.severity, 'P2');
  assert.match(pairs.evidence[0]!.actual, /^line-height 0\.96 \(46px \/ 48px\), 4 lines; between lines 3–4;/);
  // Small titles (cards) stay a review even with accents; 24px and up is P2.
  assert.equal(severity({ fontSize: 23.9, lineHeight: 22, pitches: [22], lineTexts: ['Garden', 'café'] }), 'P3');
  assert.equal(severity({ fontSize: 24, lineHeight: 24, pitches: [24], lineTexts: ['Garden', 'café'] }), 'P2');
  // One finding per page and selector across viewports, worst severity first.
  const grouped = findings(snapshot('desktop', [heading({ pitches: [45] })]), snapshot('mobile', [heading({ lineTexts: ['Ósemka', 'w żółtym'] })]));
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0]!.severity, 'P2');
  assert.deepEqual(grouped[0]!.evidence.map(e => e.viewport.split(' ')[0]), ['mobile', 'desktop']);
  assert.equal(findings(snapshot('mobile', []), { ...snapshot('desktop', []), headings: undefined }).length, 0, 'older snapshots without headings');
  assert.equal(findings(snapshot('mobile', [{ ...heading({}), pitches: undefined } as unknown as HeadingBlock])).length, 0, 'snapshots from before line pitches were measured');
});
