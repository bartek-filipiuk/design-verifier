import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { analyze } from '../dist/rules.js';
import { audit } from '../dist/audit.js';
import { validateConfig } from '../dist/config.js';
import { buildReview, previewGeometry } from '../dist/review.js';
import type { Snapshot } from '../src/types.js';

const config = validateConfig({ axe: false });
const captured = JSON.parse(await readFile(new URL('./fixtures/section-content-contact.json', import.meta.url), 'utf8')) as Snapshot[];
const findings = (snapshots: Snapshot[]) => analyze(snapshots, config).filter(f => f.rule === 'section-content-alignment');

test('real contact capture detects 64px nested inset despite equal section edges; mobile independently measures 32px', () => {
  const result = findings(captured);
  assert.equal(result.length, 1);
  const desktop = result[0]!.evidence.filter(e => e.viewport.startsWith('desktop'));
  const mobile = result[0]!.evidence.filter(e => e.viewport.startsWith('mobile'));
  assert.equal(desktop.length, 3); assert.equal(mobile.length, 3);
  assert.match(desktop[0]!.actual, /Mismatch: heading-left=128.0px; reference-left=64.0px; delta=64.0px/);
  assert.match(desktop[0]!.actual, /padding-left=64px/);
  assert.match(mobile[0]!.actual, /heading-left=48.0px; reference-left=16.0px; delta=32.0px/);
  assert.equal(result[0]!.severity, 'P2');
  assert.equal(analyze(captured, validateConfig({ disabledRules: ['section-content-alignment'] })).some(f => f.rule === 'section-content-alignment'), false);
});

test('review names the offending heading, gives the shared rail and opens its numbered crop first', () => {
  const f = findings(captured)[0]!, s = captured[0]!;
  const review = buildReview(f, s, config);
  assert.match(review.observation, /Skontaktuj się z serwisem/);
  assert.match(review.observation, /x=128 px/); assert.match(review.observation, /x=64 px/); assert.match(review.observation, /64 px difference/);
  assert.equal(review.items[0]!.measurement, 'text starts at x=128 px; offset 64 px from the shared edge');
  assert.match(review.action, /heading and its accompanying copy/);
  const crop = previewGeometry(review.items, s.viewport.width, s.screenshotHeight)!;
  assert.ok(crop.markers.includes(1)); assert.ok(crop.crop.y <= f.evidence[0]!.box!.y);
});

test('aligned contents and differences within tolerance do not become findings', () => {
  for (const delta of [0, 3, 4]) {
    const s = structuredClone(captured[0]!);
    const h = s.elements.find(e => e.classes.includes('contact-headline'))!;
    h.box.x = 64 + delta;
    assert.equal(findings([s]).length, 0);
  }
});

test('centred or RTL headings, right-hand columns, and transformed/boxed/centred prose are not left-rail peers', () => {
  for (const variant of ['center', 'rtl', 'right-column', 'transform', 'border', 'centred-prose']) {
    const s = structuredClone(captured[0]!);
    const h = s.elements.find(e => e.classes.includes('contact-headline'))!;
    const parent = s.elements.find(e => e.selector === h.parent)!;
    if (variant === 'center') h.styles.textAlign = 'center';
    if (variant === 'rtl') h.styles.direction = 'rtl';
    if (variant === 'right-column') h.box.x = 744;
    if (variant === 'transform') parent.styles.transform = 'matrix(1,0,0,1,64,0)';
    if (variant === 'border') parent.styles.borderLeftWidth = '1px';
    if (variant === 'centred-prose') parent.styles.marginLeft = parent.styles.marginRight = '64px';
    assert.equal(findings([s]).length, 0, variant);
  }
});

test('wide containers, ambiguous card headings and only two independent sections do not manufacture consensus', () => {
  for (const variant of ['wide', 'cards', 'two-sections']) {
    const s = structuredClone(captured[0]!);
    const h = s.elements.find(e => e.classes.includes('contact-headline'))!;
    if (variant === 'wide') {
      let p = s.elements.find(e => e.selector === h.parent)!;
      while (!p.classes.split(' ').includes('container')) p = s.elements.find(e => e.selector === p.parent)!;
      p.box.x = 0; p.box.width = 1440;
    }
    if (variant === 'cards') s.elements.push({ ...structuredClone(h), selector: '#another-card-heading', box: { ...h.box, x: 744 } });
    if (variant === 'two-sections') s.elements = s.elements.filter(e => !e.classes.includes('process-title'));
    assert.equal(findings([s]).length, 0, variant);
  }
});

test('browser fixture works through transparent contents wrappers without project selectors or metadata', { timeout: 60000 }, async () => {
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><html lang="en"><title>Section rails</title><style>
      *{box-sizing:border-box}body{margin:0;font:18px Arial;color:#111;background:white}
      section{padding:48px 0;min-height:280px}.container{max-width:1376px;padding:0 32px;margin:auto}
      .copy{padding:64px}.columns{display:grid;grid-template-columns:1fr 1fr;gap:32px}h1,h2{margin:0;text-align:left}h1 span{font-weight:600}
      @media(max-width:600px){.container{padding:0 16px}.copy{padding:32px}.columns{display:block}}
    </style><main><div style="display:contents"><section><div class="container"><h1><span>Repair</span> your laptop</h1></div></section></div>
    <div style="display:contents"><section><div class="container"><h2>Prepare your device</h2></div></section></div>
    <div style="display:contents"><section><div class="container"><div class="copy"><div class="columns"><div><h2>Contact our team</h2><p>We explain the next step.</p></div><div>Phone and email</div></div></div></div></section></div></main></html>`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const dir = await mkdtemp(path.join(tmpdir(), 'section-rails-'));
  try {
    const target = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const result = await audit(target, validateConfig({ maxPages: 1, sitemap: false, axe: false, settleMs: 0, viewports: [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 390, height: 844 }] }), path.join(dir, 'report'), () => {});
    assert.equal(result.failures.length, 0);
    const f = result.findings.find(f => f.rule === 'section-content-alignment');
    assert.ok(f); assert.equal(f.evidence.length, 6);
    assert.ok(f.evidence.some(e => e.actual.includes('reference-left=64.0px; delta=64.0px')));
    assert.ok(f.evidence.some(e => e.actual.includes('reference-left=16.0px; delta=32.0px')));
    assert.match(await readFile(path.join(dir, 'report/AGENT-REPORT.md'), 'utf8'), /Contact our team/);
  } finally { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); await rm(dir, { recursive: true, force: true }); }
});
