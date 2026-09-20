import test from 'node:test';
import assert from 'node:assert/strict';
import { inferRails, gridTracks, renderGuide, referenceBox, visibleEvidenceBox } from '../dist/guides.js';
import type { ElementData, Snapshot } from '../src/types.js';

function element(selector: string, y: number, parent = 'body', x = 20): ElementData {
  return { selector, tag: 'section', classes: '', parent, family: 'section.', text: 'Panel', box: { x, y, width: 600, height: 100 }, parentBox: { x: 0, y: 0, width: 1000, height: 1000 }, region: 'main', role: '', styles: { paddingLeft: '24px', paddingRight: '24px' }, interactive: false, inline: false, clippedX: false, clippedY: false, positioned: false, scrollContainer: false, textRects: [], brokenImage: false, imageLoaded: false };
}
function snapshot(elements: ElementData[]): Snapshot {
  return { id: '01-desktop', url: 'https://example.com/<untrusted>', requestedUrl: 'https://example.com/', title: '', viewport: { name: 'desktop', width: 1000, height: 1000 }, status: 200, durationMs: 1, documentWidth: 1000, documentHeight: 1000, screenshot: 'screenshots/01-desktop.jpg', screenshotHeight: 1000, elements, totalElements: elements.length, truncated: false, links: [], warnings: [], consoleErrors: [], failedRequests: [], axe: [], axeIncomplete: 0, axePasses: 0, layoutShift: 0, resources: 0, transferBytes: 0 };
}
test('rails represent repeated edges, centers and inner edges, including transparent sections', () => {
  const rails = inferRails(snapshot([element('#a', 0), element('#b', 200), element('#c', 400)]));
  assert.deepEqual(rails.map(r => [r.kind, r.x]), [['edge', 20], ['content', 44], ['center', 320], ['content', 596], ['edge', 620]]);
  assert.ok(rails.every(r => r.selectors.length === 3));
});
test('nested wrappers and same-row elements cannot manufacture a repeated rail', () => {
  assert.equal(inferRails(snapshot([element('#a', 0), element('#b', 10, '#a'), element('#c', 20, '#b')])).length, 0);
  assert.equal(inferRails(snapshot([element('#a', 0), element('#b', 0), element('#c', 0)])).length, 0);
});
test('rail clusters use a bounded tolerance and skip positioned/sidebar elements', () => {
  const shifted = [element('#a', 0, 'body', 20), element('#b', 200, 'body', 23), element('#c', 400, 'body', 26)];
  assert.equal(inferRails(snapshot(shifted), 4).length, 0);
  shifted[2]!.box.x = 22;
  assert.ok(inferRails(snapshot(shifted), 4).length > 0);
  shifted[2]!.positioned = true;
  assert.equal(inferRails(snapshot(shifted), 4).length, 0);
});
test('12-column geometry preserves container bounds and explicit gutters', () => {
  const tracks = gridTracks(456, 768, 12, 24);
  assert.equal(tracks.length, 12); assert.equal(tracks[0]?.x, 456);
  assert.equal(tracks[0]?.width, 42);
  assert.equal(tracks.at(-1)!.x + tracks.at(-1)!.width, 1224);
  assert.equal(tracks[1]!.x - tracks[0]!.x - tracks[0]!.width, 24);
  for (const args of [[0, 100, 12, 24], [0, 1000, 0, 24], [0, 1000, 12, -1]]) assert.throws(() => gridTracks(...args as [number, number, number, number]));
});
test('SVG embeds evidence and escapes untrusted data without external image requests', () => {
  const s = snapshot([element('#a', 0), element('#b', 200), element('#c', 400)]);
  const svg = renderGuide(s, [], new Uint8Array([255, 216, 255]), inferRails(s), referenceBox(s, []));
  assert.ok(svg.includes('data:image/jpeg;base64,/9j/'));
  assert.ok(svg.includes('&lt;untrusted&gt;')); assert.ok(!svg.includes('<untrusted>'));
  assert.match(svg, /height="1140"/);
  assert.ok(!svg.includes('<script'));
  const grid = renderGuide(s, [], new Uint8Array([255]), [], referenceBox(s, []), { columns: 12, gutter: 24 });
  assert.ok(grid.includes('Hypothetical grid')); assert.ok(grid.includes('not detected Bootstrap'));
  assert.throws(() => renderGuide({ ...s, screenshotHeight: '10" onload="alert(1)' } as unknown as Snapshot, [], new Uint8Array(), [], referenceBox(s, [])), /Invalid numeric geometry/);
});
test('evidence boxes stop at nested scroll boundaries instead of drawing over the composer', () => {
  const scroller = element('#scroll', 0); scroller.box.height = 300; scroller.styles.overflowY = 'auto';
  const panel = element('#panel', 250, '#scroll');
  const s = snapshot([scroller, panel]);
  assert.equal(visibleEvidenceBox(s, '#panel', panel.box)?.height, 50);
  panel.box.y = 400;
  assert.equal(visibleEvidenceBox(s, '#panel', panel.box), undefined);
});
