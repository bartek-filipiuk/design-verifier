import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { analyze } from '../dist/rules.js';
import { validateConfig } from '../dist/config.js';
import { buildReview } from '../dist/review.js';
import { renderGuide, referenceBox } from '../dist/guides.js';
import { audit } from '../dist/audit.js';
import type { Snapshot } from '../src/types.js';

const captures = JSON.parse(await readFile(new URL('./fixtures/section-columns-wow.json', import.meta.url), 'utf8')) as Snapshot[];
const config = validateConfig({ axe: false });
const findings = (ss: Snapshot[]) => analyze(ss, config).filter(f => f.rule === 'section-column-alignment');
const pairOnly = () => {
  const s = structuredClone(captures[0]!);
  s.elements = s.elements.filter(e => ['#main', '#services', '#workshop'].some(id => e.selector === id || e.selector.startsWith(id + ' > ')));
  return s;
};

test('real WOW captures detect both user-marked column shifts, independently of outer rails; stacked mobile has none', () => {
  const fs = findings(captures);
  const service = fs.find(f => f.evidence.some(e => e.actual.includes('section=#services')) && f.evidence.some(e => e.actual.includes('section=#workshop')))!;
  const faq = fs.find(f => f.evidence.some(e => e.actual.includes('section=#faq')))!;
  assert.ok(service); assert.ok(faq);
  assert.match(service.evidence[0]!.actual, /column-left=740.3px; pair-delta=52.5px/);
  assert.match(service.evidence[1]!.actual, /column-left=792.8px/);
  assert.match(faq.evidence[0]!.actual, /column-left=793.1px; pair-delta=-180.1px/);
  assert.match(faq.evidence[1]!.actual, /column-left=613.0px/);
  assert.equal(service.confidence, 'medium'); assert.equal(service.severity, 'P2');
  assert.equal(findings([captures[1]!]).length, 0);
  assert.equal(analyze(captures, validateConfig({ disabledRules: ['section-column-alignment'] })).some(f => f.rule === 'section-column-alignment'), false);
});

test('two sections suffice for a review candidate; aligned columns and configured tolerance are respected', () => {
  assert.equal(findings([pairOnly()]).length, 1);
  for (const delta of [0, 3.9, 4, 4.1]) {
    const s = pairOnly();
    const first = s.elements.find(e => e.classes === 'service-list')!;
    const second = s.elements.find(e => e.classes === 'workshop-copy')!;
    second.box.width += second.box.x - first.box.x - delta;
    second.box.x = first.box.x + delta;
    const image = s.elements.find(e => e.classes === 'workshop-image')!;
    image.box.width -= 60; // Preserve a non-overlapping media column while changing the grid.
    assert.equal(findings([s]).length, delta > 4 ? 1 : 0, String(delta));
  }
});

test('different outer containers, sidebar layouts, transformed/RTL/stacked columns, overlap and multiple grids are not comparable', () => {
  for (const variant of ['outer', 'aside', 'transform', 'rtl', 'stack', 'overlap', 'three', 'ambiguous', 'single', 'article', 'bordered', 'filled-card']) {
    const s = pairOnly();
    const frame = s.elements.find(e => e.classes === 'container workshop-grid')!;
    const right = s.elements.find(e => e.classes === 'workshop-copy')!;
    if (variant === 'outer') { frame.box.width -= 30; right.box.width -= 30; }
    if (variant === 'aside') right.tag = 'aside';
    if (variant === 'transform') frame.styles.transform = 'matrix(1,0,0,1,20,0)';
    if (variant === 'rtl') frame.styles.direction = 'rtl';
    if (variant === 'stack') {right.box.x = frame.box.x; right.box.y += 900;}
    if (variant === 'overlap') right.box.x -= 150;
    if (variant === 'three') s.elements.push({...structuredClone(right),selector:'#extra-column'});
    if (variant === 'ambiguous') {
      const duplicate = structuredClone(frame); duplicate.selector = '#other-grid';
      s.elements.push(duplicate, ...s.elements.filter(e => e.parent === frame.selector).map(e => ({...structuredClone(e),selector:e.selector+'-copy',parent:duplicate.selector})));
    }
    if (variant === 'single') s.elements = s.elements.filter(e => !e.selector.startsWith('#services'));
    // Media/body split inside a card is the card's own layout, not a column of the section. A card is an article,
    // or a bordered or rounded filled surface repeated beside a sibling of the same kind.
    if (variant === 'article') frame.tag = 'article';
    if (variant === 'bordered' || variant === 'filled-card') {
      if (variant === 'bordered') for (const side of ['Top', 'Right', 'Bottom', 'Left']) frame.styles[`border${side}Width`] = '1px';
      else Object.assign(frame.styles, { borderRadius: '12px', backgroundColor: 'rgb(255, 250, 240)' });
      s.elements.push({ ...structuredClone(frame), selector: '#second-card', box: { ...frame.box, y: frame.box.y + frame.box.height + 32 } });
    }
    assert.equal(findings([s]).length, 0, variant);
  }
});

test('a single bordered or rounded panel around a section\'s columns is not a card: the shift is still reported', () => {
  for (const variant of ['bordered', 'filled']) {
    const s = pairOnly();
    const frame = s.elements.find(e => e.classes === 'container workshop-grid')!;
    if (variant === 'bordered') for (const side of ['Top', 'Right', 'Bottom', 'Left']) frame.styles[`border${side}Width`] = '1px';
    else Object.assign(frame.styles, { borderRadius: '24px', backgroundColor: 'rgb(245, 243, 255)' });
    assert.equal(findings([s]).length, 1, variant);
  }
});

test('plain-English review gives both coordinates; SVG projects both measured column lines through the section pair', () => {
  const s = pairOnly(), f = findings([s])[0]!;
  const review = buildReview(f, s, config);
  assert.match(review.observation, /x=740.3 px/); assert.match(review.observation, /x=792.8 px/);
  assert.match(review.observation, /52.5 px shift/); assert.match(review.action, /neither section/i);
  assert.match(review.items[0]!.measurement, /gutter 72 px/);
  const svg = renderGuide(s, [f], new Uint8Array(), [], referenceBox(s, [f]));
  assert.equal((svg.match(/data-column-finding=/g) ?? []).length, 2);
  assert.match(svg, /x1="740.3"/); assert.match(svg, /x1="792.8"/);
  assert.match(svg, /neither is a baseline/);
});

test('browser capture detects a grid/flex column pair through display:contents without project-specific selectors', { timeout: 60000 }, async () => {
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><html lang="en"><title>Column rails</title><style>
      *{box-sizing:border-box}body{margin:0;font:18px Arial}section{padding:60px 0}
      .frame{width:1000px;max-width:calc(100% - 48px);margin:auto;gap:40px;min-height:300px}
      .first{display:grid;grid-template-columns:1fr 1fr}.second{display:flex}
      .second>div:first-child{width:580px}.second>div:last-child{flex:1}
      .frame>div{min-height:260px}h1,h2{font-size:36px}
      @media(max-width:600px){.first{grid-template-columns:1fr}.second{flex-direction:column}.second>div:first-child{width:100%}}
      </style><main><div style="display:contents"><section><div class="frame first"><div><h1>Repairs</h1></div><div><h2>Services</h2><p>Choose a service</p></div></div></section></div>
      <section><div class="frame second"><div><h2>Workshop image area</h2></div><div><h2>Careful repair</h2><p>Meet the workshop</p></div></div></section></main></html>`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const dir = await mkdtemp(path.join(tmpdir(), 'column-rails-'));
  try {
    const target = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const report = await audit(target, validateConfig({ axe:false,sitemap:false,maxPages:1,settleMs:0,viewports:[{name:'desktop',width:1440,height:900},{name:'mobile',width:390,height:844}] }), path.join(dir,'report'), () => {});
    assert.equal(report.failures.length,0);
    const f=report.findings.find(f=>f.rule==='section-column-alignment')!;
    assert.ok(f); assert.equal(f.evidence.length,2);
    assert.match(f.evidence[0]!.actual,/column-left=740.0px; pair-delta=100.0px/);
    assert.match(f.evidence[1]!.actual,/column-left=840.0px/);
    assert.match(await readFile(path.join(dir,'report/AGENT-REPORT.md'),'utf8'),/100 px shift/);
    assert.match(await readFile(path.join(dir,'report/REPORT.html'),'utf8'),/data-column-finding/);
  } finally {server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await rm(dir,{recursive:true,force:true});}
});

test('stolarnia "po": the media/body split inside a project card is not compared with section columns; rounded section panels still are', { timeout: 60000 }, async () => {
  const html = await readFile(new URL('./fixtures/stolarnia-po.html', import.meta.url), 'utf8');
  const panel = await readFile(new URL('./fixtures/columns-panel.html', import.meta.url), 'utf8');
  const server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(req.url === '/panel' ? panel : html); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const dir = await mkdtemp(path.join(tmpdir(), 'column-card-'));
  try {
    const target = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const report = await audit(target, validateConfig({ axe: false, sitemap: false, maxPages: 2, settleMs: 0, include: ['/panel'], viewports: [{ name: 'desktop', width: 1440, height: 1000 }] }), path.join(dir, 'report'), () => {});
    assert.equal(report.failures.length, 0);
    const po = report.snapshots.find(s => !s.url.endsWith('/panel'))!;
    const card = po.elements.find(e => e.tag === 'article' && e.styles.display === 'grid');
    assert.ok(card, 'fixture still renders the two-column project card');
    const column = report.findings.filter(f => f.rule === 'section-column-alignment');
    assert.deepEqual(column.filter(f => f.evidence.some(e => e.url === po.url)).map(f => f.evidence.map(e => e.selector)), []);
    // Two sections, each wrapping its 1fr 1fr / 2fr 3fr columns in one rounded panel: a real 92 px shift.
    const shift = column.find(f => f.evidence.some(e => e.url.endsWith('/panel')));
    assert.ok(shift && /pair-delta=-92.4px/.test(shift.evidence[0]!.actual), JSON.stringify(column.map(f => f.evidence.map(e => e.actual.slice(0, 60)))));
  } finally { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); await rm(dir, { recursive: true, force: true }); }
});
