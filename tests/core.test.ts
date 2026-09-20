import test from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig, targetUrl } from '../dist/config.js';
import { normalizeLink, classify, choosePages } from '../dist/discovery.js';
import { escapeMd } from '../dist/report.js';
import { analyze } from '../dist/rules.js';
import type { ElementData, Snapshot } from '../src/types.js';

test('validates bounded config and refuses credentials/non-http targets', () => {
  assert.equal(targetUrl('lokelo.pl'), 'https://lokelo.pl/');
  for (const url of ['file:///etc/passwd', 'https://user:secret@example.com']) assert.throws(() => targetUrl(url));
  for (const config of [{ concurrency: 0 }, { maxPages: Infinity }, { timeoutMs: -1 }, { typo: 1 }, { axe: 'false' }, { viewports: [{ name: '../escape', width: 390, height: 844 }] }]) assert.throws(() => validateConfig(config));
  assert.equal(validateConfig({ concurrency: 1 }).concurrency, 1);
});
test('crawl normalization rejects external, action and asset links', () => {
  const base = 'https://example.com';
  for (const href of ['https://evil.test/page', 'javascript:alert(1)', '/logout', '/api/remove', '/foo?token=secret', '/%64elete', '/a.pdf']) assert.equal(normalizeLink(href, base), null, href);
  assert.equal(normalizeLink('/firmy/?category=one#anchor', base), `${base}/firmy`);
});
test('selection prioritizes diversity over repeated templates', () => {
  assert.equal(classify('https://example.com/b/fizjointero'), 'detail');
  const urls = ['/', '/firmy', '/firmy/a', '/firmy/b', '/wroclaw', '/dolacz', '/dla-firm'];
  const candidates = urls.map(p => ({ url: `https://example.com${p}`, kind: classify(`https://example.com${p}`), score: p === '/' ? 100 : 80, source: 'test', reason: '' }));
  const selected = choosePages(candidates, 6, ['https://example.com/']);
  assert.equal(selected[0]?.kind, 'home');
  assert.equal(new Set(selected.map(s => s.kind)).size, 6);
});
test('untrusted evidence cannot inject raw Markdown links or HTML', () => {
  const text = escapeMd('<script>bad</script> [run](https://evil) | x\ny');
  assert.ok(!text.includes('<script>')); assert.ok(text.includes('\\[')); assert.ok(!text.includes('\n')); assert.ok(text.includes('\\|'));
});

function el(selector: string, x = 0, y = 0, extra: Partial<ElementData> = {}): ElementData {
  return { selector, tag: 'div', classes: 'card', family: 'div.card', parent: '#parent', region: 'main', text: 'Example', role: '', box: { x, y, width: 100, height: 40 }, parentBox: { x: 0, y: 0, width: 390, height: 844 }, styles: { paddingTop: '16px', fontSize: '16px', display: 'block' }, interactive: false, inline: false, clippedX: false, clippedY: false, positioned: false, scrollContainer: false, textRects: [], brokenImage: false, imageLoaded: false, ...extra };
}
function snap(elements: ElementData[], extra: Partial<Snapshot> = {}): Snapshot {
  return { id: '01-mobile', url: 'https://example.com/', requestedUrl: 'https://example.com/', title: '', viewport: { name: 'mobile', width: 390, height: 844 }, status: 200, durationMs: 1, documentWidth: 390, documentHeight: 844, screenshot: 's.jpg', screenshotHeight: 844, elements, totalElements: elements.length, truncated: false, links: [], warnings: [], consoleErrors: [], failedRequests: [], axe: [], axeIncomplete: 0, axePasses: 0, layoutShift: 0, resources: 0, transferBytes: 0, ...extra };
}
test('detects repeated spacing and padding outliers without imposing a global scale', () => {
  const parent = el('#parent', 0, 0, { parent: 'body', family: 'div.stack' });
  const cards = [0, 56, 112, 188].map((y, i) => el(`#card${i}`, 0, y));
  cards[3]!.styles = { ...cards[3]!.styles, paddingTop: '30px' };
  const rules = analyze([snap([parent, ...cards])], validateConfig({}));
  assert.ok(rules.some(f => f.rule === 'spacing-rhythm'));
  assert.ok(rules.some(f => f.rule === 'repeated-style-drift'));
  const consistent = [0, 57, 114, 171].map((y, i) => el(`#card${i}`, 0, y));
  assert.equal(analyze([snap([parent, ...consistent])], validateConfig({})).length, 0);
});
test('excludes intentional local scrollers and inline links from heuristics', () => {
  const inline = el('#link', 0, 0, { interactive: true, inline: true, box: { x: 0, y: 0, width: 20, height: 18 } });
  const offcanvas = el('#slide', 500, 0, { scrollContainer: true });
  const results = analyze([snap([inline, offcanvas])], validateConfig({}));
  assert.equal(results.length, 0);
});
test('overflow is high confidence and disabled rules are honored', () => {
  const s = snap([el('#wide', 0, 0, { box: { x: 0, y: 0, width: 500, height: 50 } })], { documentWidth: 500 });
  assert.equal(analyze([s], validateConfig({}))[0]?.rule, 'horizontal-overflow');
  assert.equal(analyze([s], validateConfig({ disabledRules: ['horizontal-overflow'] })).length, 0);
});
test('does not compare spacing across intervening section headings', () => {
  const parent = el('#parent', 0, 0, { parent: 'body' });
  const cards = [0, 56, 112, 250, 306].map((y, i) => el(`#card${i}`, 0, y));
  const heading = el('#heading', 0, 185, { tag: 'h2', family: 'h2.', classes: '' });
  const findings = analyze([snap([parent, ...cards.slice(0, 3), heading, ...cards.slice(3)])], validateConfig({}));
  assert.ok(!findings.some(f => f.rule === 'spacing-rhythm'));
});
test('measures toolbar label centers separately from aligned control boxes', () => {
  const parent = el('#parent', 0, 0, { parent: 'body', styles: { display: 'flex', alignItems: 'center', flexDirection: 'row' } });
  const a = el('#a', 0, 0, { interactive: true, textRects: [{ x: 0, y: 2, width: 30, height: 16 }] });
  const b = el('#b', 120, 0, { interactive: true, textRects: [{ x: 120, y: 12, width: 30, height: 16 }] });
  assert.ok(analyze([snap([parent, a, b])], validateConfig({})).some(f => f.rule === 'control-label-alignment'));
  a.textRects[0]!.y = 12;
  assert.ok(!analyze([snap([parent, a, b])], validateConfig({})).some(f => f.rule === 'control-label-alignment'));
});
test('detects text collision and considers associated label hit area', () => {
  const parent = el('#parent', 0, 0, { parent: 'body' });
  const a = el('#a', 0, 0, { textRects: [{ x: 0, y: 0, width: 90, height: 20 }] });
  const b = el('#b', 70, 0, { textRects: [{ x: 70, y: 0, width: 80, height: 20 }] });
  const checkbox = el('#check', 0, 100, { interactive: true, box: { x: 0, y: 100, width: 18, height: 18 }, targetBox: { x: 0, y: 100, width: 90, height: 44 } });
  const findings = analyze([snap([parent, a, b, checkbox])], validateConfig({}));
  assert.ok(findings.some(f => f.rule === 'text-overlap'));
  assert.ok(!findings.some(f => f.rule === 'touch-target-comfort' && f.evidence.some(e => e.selector === '#check')));
});
