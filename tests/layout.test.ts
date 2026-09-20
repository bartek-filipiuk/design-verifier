import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { audit } from '../dist/audit.js';
import { analyze } from '../dist/rules.js';
import { validateConfig } from '../dist/config.js';
import type { ElementData, Snapshot } from '../src/types.js';

const config = validateConfig({});
function element(selector: string, x: number, y: number, width: number, overrides: Partial<ElementData> = {}): ElementData {
  return { selector, tag: 'div', classes: selector.slice(1), family: `div.${selector.slice(1)}`, parent: '#shell', region: 'main', text: 'Panel content', role: '', box: { x, y, width, height: 100 }, parentBox: { x: 0, y: 0, width: 1440, height: 1000 }, styles: { display: 'block', backgroundColor: 'rgb(255, 255, 255)', paddingLeft: '24px', paddingRight: '24px', borderRadius: '16px', transform: 'none', textAlign: 'start', fontSize: '16px' }, interactive: false, inline: false, clippedX: false, clippedY: false, positioned: false, scrollContainer: false, textRects: [], brokenImage: false, imageLoaded: false, ...overrides };
}
function snapshot(elements: ElementData[], name = 'desktop', width = 1440): Snapshot {
  return { id: `01-${name}`, url: 'https://fixture.test/', requestedUrl: 'https://fixture.test/', title: 'Fixture', viewport: { name, width, height: 1000 }, status: 200, durationMs: 1, documentWidth: width, documentHeight: 1000, screenshot: `${name}.jpg`, screenshotHeight: 1000, elements, totalElements: elements.length, truncated: false, links: [], warnings: [], consoleErrors: [], failedRequests: [], axe: [], axeIncomplete: 0, axePasses: 0, layoutShift: 0, resources: 0, transferBytes: 0 };
}
function panels(widths = [688, 688, 768], xs = [456, 456, 456]) {
  const shell = element('#shell', 0, 0, 1440, { parent: 'body', styles: { display: 'block' } });
  const wrappers = widths.map((_, i) => element(`#wrapper${i}`, 0, i * 200, 1440, { styles: { display: 'block' } }));
  return [shell, ...wrappers, ...widths.map((w, i) => element(`#panel${i}`, xs[i]!, i * 200, w, { parent: `#wrapper${i}` }))];
}
const newRules = (s: Snapshot[], custom = config) => analyze(s, custom).filter(f => /^(shared-panel|control-height-consistency|form-field-width)/.test(f.rule));

test('different component families in separate wrappers get width evidence and matching mobile references', () => {
  const desktop = snapshot(panels());
  const mobile = snapshot(panels([358, 358, 358], [16, 16, 16]), 'mobile', 390);
  const f = newRules([desktop, mobile]).find(f => f.rule === 'shared-panel-width');
  assert.ok(f); assert.equal(f.evidence.length, 6);
  assert.ok(f.evidence.some(e => e.actual.includes('group spread=80.0px')));
  assert.ok(f.evidence.some(e => e.actual.startsWith('Matching reference') && e.viewport.startsWith('mobile')));
  assert.match(f.explanation, /Matching references: 390px/);
  assert.equal(newRules([desktop], validateConfig({ disabledRules: ['shared-panel-width'] })).length, 0);
});
test('equal widths with an outlier axis are detected without duplicate width findings', () => {
  const findings = newRules([snapshot(panels([688, 688, 688], [456, 456, 476]))]);
  assert.equal(findings.length, 1); assert.equal(findings[0]?.rule, 'shared-panel-axis');
  assert.ok(findings[0]?.evidence.some(e => e.actual.includes('center=820.0px')));
});
test('aligned outer edges can still have an inconsistent content inset', () => {
  const es = panels([688, 688, 688]);
  es.at(-1)!.styles.paddingLeft = '16px';
  const findings = newRules([snapshot(es)]);
  assert.equal(findings.length, 1); assert.equal(findings[0]?.rule, 'shared-panel-content-inset');
  assert.ok(findings[0]?.evidence.some(e => e.actual.includes('content-left=472.0px')));
});
test('combined width and horizontal offset still reports width drift', () => {
  assert.ok(newRules([snapshot(panels([688, 688, 768], [456, 456, 466]))]).some(f => f.rule === 'shared-panel-width'));
});
test('intentional columns, nested surfaces and centered prose do not become width peers', () => {
  assert.equal(newRules([snapshot(panels([320, 320, 360], [20, 420, 820]))]).length, 0);
  const nested = panels(); nested.at(-1)!.parent = '#panel1';
  assert.equal(newRules([snapshot(nested)]).length, 0);
  const prose = panels(); prose.at(-1)!.tag = 'p';
  assert.equal(newRules([snapshot(prose)]).length, 0);
  const positioned = panels(); positioned.at(-1)!.positioned = true;
  assert.equal(newRules([snapshot(positioned)]).length, 0);
  const transformed = panels(); transformed.at(-1)!.styles.transform = 'matrix(1,0,0,1,10,0)';
  assert.equal(newRules([snapshot(transformed)]).length, 0);
  const sidebar = panels(); sidebar.at(-1)!.region = 'aside';
  assert.equal(newRules([snapshot(sidebar)]).length, 0);
});
test('small measurement differences and deliberate large width variants are not flagged', () => {
  assert.equal(newRules([snapshot(panels([688, 689.5, 691]))]).length, 0);
  assert.equal(newRules([snapshot(panels([688, 688, 350]))]).length, 0);
  assert.equal(newRules([snapshot(panels([688, 688, 692]))]).length, 0);
});
test('black/red surfaces are opaque but alpha-zero surfaces are not', () => {
  for (const color of ['rgb(0, 0, 0)', 'rgb(255, 0, 0)', 'rgba(0, 0, 0, 1)']) {
    const es = panels(); for (const e of es.filter(e => e.selector.startsWith('#panel'))) e.styles.backgroundColor = color;
    assert.ok(newRules([snapshot(es)]).some(f => f.rule === 'shared-panel-width'), color);
  }
  for (const color of ['rgba(255, 0, 0, 0)', 'rgb(255 0 0 / 0)', 'transparent']) {
    const es = panels(); for (const e of es.filter(e => e.selector.startsWith('#panel'))) e.styles.backgroundColor = color;
    assert.equal(newRules([snapshot(es)]).length, 0, color);
  }
});
test('different URLs are not evidence for a matching breakpoint; missing panels are not called fixed', () => {
  const a = snapshot(panels());
  const b = snapshot(panels([358, 358, 358], [16, 16, 16]), 'mobile', 390);
  b.requestedUrl = b.url = 'https://fixture.test/other';
  const f = newRules([a, b]).find(f => f.rule === 'shared-panel-width')!;
  assert.equal(f.evidence.length, 3); assert.doesNotMatch(f.explanation, /Matching references/);
  b.requestedUrl = b.url = a.url; b.elements.pop();
  assert.equal(newRules([a, b]).find(f => f.rule === 'shared-panel-width')?.evidence.length, 3);
});

function formControls(widths = [400, 400, 360]) {
  const form = element('#form', 20, 0, 500, { tag: 'form', parent: 'body', styles: { display: 'block' } });
  const wrappers = widths.map((_, i) => element(`#field${i}`, 20, i * 100, 500, { parent: '#form', family: 'div.field', styles: { display: 'block' } }));
  const inputs = widths.map((w, i) => element(`#input${i}`, 20, i * 100, w, { tag: i === 2 ? 'select' : 'input', inputType: i === 2 ? undefined : 'text', interactive: true, parent: `#field${i}`, box: { x: 20, y: i * 100, width: w, height: 48 } }));
  return [form, ...wrappers, ...inputs];
}
test('stacked input/select widths are compared across equivalent field wrappers', () => {
  const findings = newRules([snapshot(formControls())]);
  assert.equal(findings.length, 1); assert.equal(findings[0]?.rule, 'form-field-width');
  assert.equal(newRules([snapshot(formControls([400, 400, 400]))]).length, 0);
  const compact = formControls(); compact.at(-1)!.inputType = 'radio';
  assert.equal(newRules([snapshot(compact)]).length, 0);
  const composite = formControls(); composite[3]!.family = 'div.price-row';
  assert.equal(newRules([snapshot(composite)]).length, 0);
});
test('same-row controls with centered boxes and different heights are reported', () => {
  const row = element('#row', 0, 0, 800, { parent: 'body', styles: { display: 'flex', flexDirection: 'row' } });
  const a = element('#a', 0, 0, 400, { parent: '#row', tag: 'input', interactive: true, box: { x: 0, y: 0, width: 400, height: 56 } });
  const b = element('#b', 420, 4, 100, { parent: '#row', tag: 'button', interactive: true, box: { x: 420, y: 4, width: 100, height: 48 } });
  assert.ok(newRules([snapshot([row, a, b])]).some(f => f.rule === 'control-height-consistency'));
  b.box.y = 100; assert.equal(newRules([snapshot([row, a, b])]).length, 0, 'wrapped controls are different rows');
  b.box.y = 4; b.text = ''; assert.equal(newRules([snapshot([row, a, b])]).length, 0, 'icon-only variant');
});

test('real browser finds cross-container panel widths/insets with no site-specific selectors', { timeout: 60000 }, async () => {
  const server = createServer((_, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><html lang="en"><title>Panel fixture</title><style>
      *{box-sizing:border-box}body{margin:0;background:#eee;color:#111;font:16px Arial}
      #shell{max-width:800px;margin:auto;padding:16px}section{padding:24px;border-radius:16px;background:white;min-height:100px;margin-bottom:24px;width:100%}
      #one,#two{max-width:688px}#three{padding-left:16px} @media(max-width:500px){#one,#two{max-width:none}}
    </style><div id="shell"><main><div><section id="one"><h1>Intro</h1></section></div><section id="two"><p>Instructions</p></section></main><div><form><section id="three"><label for="message">Message</label><input id="message"></section></form></div></div></html>`);
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const root = await mkdtemp(path.join(tmpdir(), 'design-layout-'));
  try {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const report = await audit(url, validateConfig({ maxPages: 1, sitemap: false, axe: false, settleMs: 0, viewports: [{ name: 'desktop', width: 1440, height: 1000 }, { name: 'mobile', width: 390, height: 844 }] }), path.join(root, 'run'), () => {});
    assert.equal(report.failures.length, 0);
    const width = report.findings.find(f => f.rule === 'shared-panel-width');
    assert.ok(width); assert.equal(width.evidence.length, 6);
    assert.match(width.explanation, /Matching references: 390px/);
    assert.ok(report.findings.some(f => f.rule === 'shared-panel-content-inset'));
    assert.ok(report.snapshots[0]!.elements.find(e => e.selector === '#one')?.styles.maxWidth);
    assert.equal(report.snapshots[0]!.elements.find(e => e.selector === '#message')?.inputType, 'text');
  } finally { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); await rm(root, { recursive: true, force: true }); }
});
