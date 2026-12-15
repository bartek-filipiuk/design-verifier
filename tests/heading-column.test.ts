import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { audit } from '../dist/audit.js';
import { validateConfig } from '../dist/config.js';

const copy = (n: number) => Array.from({ length: n }, (_, i) => `<p>Paragraph ${i + 1}: enough words to fill a line or two of this column at desktop width.</p>`).join('');
const img = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#ccc"/></svg>')}`;

test('heading-only-column reports a heading alone beside long content; sticky, media, balanced and stacked layouts do not fire', { timeout: 60000 }, async () => {
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><html lang="en"><head><title>Heading columns</title><style>
      body{margin:0;font:18px/1.5 Arial} main{padding:24px;max-width:1100px} section{margin:48px 0}
      .two{display:grid;grid-template-columns:1fr 1fr;gap:48px;align-items:start} h2{margin:0;font-size:40px}
      .sticky h2{position:sticky;top:0} img{display:block;width:100%;height:auto}
      @media (max-width:700px){.two{grid-template-columns:1fr}}
    </style></head><body><main><h1>Page</h1>
      <section class="bad"><div class="two"><h2>Lonely heading</h2><div>${copy(9)}</div></div></section>
      <section class="sticky"><div class="two"><div><h2>Sticky heading</h2></div><div>${copy(9)}</div></div></section>
      <section class="media"><div class="two"><div><h2>Heading</h2><img src="${img}" width="300" height="200" alt=""></div><div>${copy(9)}</div></div></section>
      <section class="balanced"><div class="two"><div><h2>Heading</h2>${copy(4)}</div><div>${copy(5)}</div></div></section>
      <section class="short"><div class="two"><h2>Heading</h2><div>${copy(2)}</div></div></section>
    </main></body></html>`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = await mkdtemp(path.join(tmpdir(), 'design-verifier-heading-'));
  try {
    const target = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const config = validateConfig({ maxPages: 1, settleMs: 0, axe: false, sitemap: false, viewports: [{ name: 'desktop', width: 1200, height: 900 }, { name: 'mobile', width: 390, height: 844 }] });
    const report = await audit(target, config, path.join(root, 'run'), () => {});
    assert.equal(report.failures.length, 0, JSON.stringify(report.failures));
    const fs = report.findings.filter(f => f.rule === 'heading-only-column');
    const summary = JSON.stringify(fs.map(f => f.evidence.map(e => `${e.viewport} ${e.selector} ${e.actual}`)));
    assert.equal(fs.length, 1, summary);
    assert.equal(fs[0]!.severity, 'P3');
    assert.equal(fs[0]!.evidence.length, 1, summary);
    const e = fs[0]!.evidence[0]!;
    assert.match(e.viewport, /^desktop/);
    assert.match(e.selector, /section:nth-of-type\(1\)/);
    assert.ok(Number(e.actual.match(/empty=(\d+)px/)![1]) >= 200, e.actual);
  } finally { server.close(); await rm(root, { recursive: true, force: true }); }
});
