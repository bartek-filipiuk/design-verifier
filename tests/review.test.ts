import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReview, previewGeometry } from '../dist/review.js';
import { defaults } from '../dist/config.js';
import type { Finding, Snapshot, ElementData } from '../src/types.js';

function fixture() {
  const elements = [600, 600, 680].map((width, i): ElementData => ({ selector: `#panel-${i}`, tag: 'section', parent: 'main', classes: '', family: 'section', region: 'main', text: `Panel text ${i}`, box: { x: 20, y: 100 + 140 * i, width, height: 100 }, parentBox: { x: 0, y: 0, width: 1000, height: 1000 }, role: '', styles: {}, interactive: false, inline: false, clippedX: false, clippedY: false, positioned: false, scrollContainer: false, textRects: [], brokenImage: false, imageLoaded: false }));
  const s: Snapshot = { id: '01-desktop', url: 'https://example.com/', requestedUrl: 'https://example.com/', title: 'Demo', viewport: { name: 'desktop', width: 1000, height: 1000 }, status: 200, durationMs: 1, documentWidth: 1000, documentHeight: 1000, screenshotHeight: 1000, screenshot: 'screenshots/01-desktop.jpg', elements, totalElements: 3, truncated: false, links: [], warnings: [], consoleErrors: [], failedRequests: [], axe: [], axeIncomplete: 0, axePasses: 0, resources: 0, transferBytes: 0, layoutShift: 0 };
  const f: Finding = { id: 'DV-width', rule: 'shared-panel-width', title: 'Width drift', severity: 'P2', confidence: 'medium', category: 'Layout consistency', explanation: 'Technical explanation', recommendation: 'Technical recommendation', acceptance: 'Technical acceptance', evidence: elements.map(e => ({ url: s.url, viewport: 'desktop (1000×1000)', selector: e.selector, box: e.box, snapshot: 'snapshots/01-desktop.json', screenshot: s.screenshot, actual: `Mismatch: width=${e.box.width}px; content-left=44px`, expected: 'Aligned panels' })) };
  return { s, f };
}

test('plain-English width review uses this capture, exact dimensions and numbered evidence', () => {
  const { s, f } = fixture();
  f.evidence.push({ ...f.evidence[0]!, snapshot: 'snapshots/01-mobile.json', box: { x: 16, y: 100, width: 358, height: 100 } });
  const review = buildReview(f, s, defaults);
  assert.match(review.observation, /80 px/);
  assert.equal(review.items.length, 3);
  assert.deepEqual(review.items.map(i => i.measurement), ['600 px wide', '600 px wide', '680 px wide']);
  assert.equal(review.items[2]?.number, 3);
  const geometry = previewGeometry(review.items, 1000, 1000)!;
  assert.deepEqual(geometry.markers, [1, 2, 3]);
  assert.ok(geometry.crop.x <= 20 && geometry.crop.x + geometry.crop.width >= 700);
});

test('matching viewport is explicitly a reference rather than another defect', () => {
  const { s, f } = fixture();
  f.evidence.forEach(e => { e.actual = 'Matching reference: width=600px'; e.box!.width = 600; });
  const review = buildReview(f, s, defaults);
  assert.equal(review.reference, true);
  assert.match(review.observation, /no change is requested here/);
  assert.match(review.action, /Preserve/);
});

test('preview respects nested clipping and does not invent unseen evidence', () => {
  const { s, f } = fixture();
  const parent = { ...s.elements[0]!, selector: '#scroll', parent: 'main', box: { x: 0, y: 0, width: 1000, height: 260 }, styles: { overflowY: 'hidden' } };
  s.elements.forEach(e => { e.parent = '#scroll'; }); s.elements.push(parent);
  const review = buildReview(f, s, defaults);
  assert.equal(review.items[1]?.box?.height, 20);
  assert.equal(review.items[2]?.box, undefined);
  assert.equal(previewGeometry(review.items, 1000, 1000, 2), null);
});

test('distant occurrences get focused crops without pretending every occurrence is shown', () => {
  const { s, f } = fixture();
  s.screenshotHeight = 14000; s.elements[2]!.box.y = 12000;
  const review = buildReview(f, s, defaults);
  const first = previewGeometry(review.items, 1000, 14000, 0)!;
  assert.ok(!first.markers.includes(3)); assert.equal(first.clipped, true);
  const last = previewGeometry(review.items, 1000, 14000, 2)!;
  assert.deepEqual(last.markers, [3]); assert.ok(last.crop.y > 11000);
  assert.equal(previewGeometry(review.items, NaN, 14000), null);
});

test('touch preview uses the measured clickable label area and states the comfort caveat', () => {
  const { s, f } = fixture();
  f.rule = 'touch-target-comfort'; f.evidence = [f.evidence[0]!];
  f.evidence[0]!.actual = 'Clickable box=120×30px; text="Example"';
  s.elements[0]!.targetBox = { x: 20, y: 100, width: 120, height: 30 };
  const review = buildReview(f, s, defaults);
  assert.match(review.observation, /not an automatic accessibility failure/);
  assert.equal(review.items[0]!.measurement, '120 × 30 px clickable area');
  assert.equal(review.items[0]!.box?.width, 120);
});

test('selected item stays highlighted when more than six peers share the same row', () => {
  const items = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, selector: `#${i}`, label: `Item ${i}`, measurement: '40 px', box: { x: i * 60, y: 100, width: 40, height: 40 } }));
  const geometry = previewGeometry(items, 1000, 1000, 8)!;
  assert.ok(geometry.markers.includes(9));
  assert.equal(geometry.clipped, true);
});
