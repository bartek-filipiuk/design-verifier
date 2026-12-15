import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { audit } from '../dist/audit.js';
import { validateConfig } from '../dist/config.js';

const img = (w: number, h: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#ccc"/></svg>`)}`;
const frame = (label: string) => `<figure class="frame"><div class="label">${label}</div><img src="${img(400, 240)}" width="400" height="240" alt=""></figure>`;
const card = (lines: number, footer: string) => `<article class="card"><h3>Card</h3><p>${'Line of copy. '.repeat(lines * 4)}</p>${footer}</article>`;

test('peer-column-alignment catches offset media and footers across columns; equal or free-flowing content does not fire', { timeout: 60000 }, async () => {
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><html lang="en"><head><title>Peers</title><style>
      body{margin:0;font:16px/1.5 Arial} main{padding:24px;max-width:1000px}
      .row{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin:40px 0} figure{margin:0} img{display:block;width:100%;height:auto}
      .label{padding:8px} .card{border:1px solid #ccc;padding:16px} .card a{display:inline-block;padding:10px 16px;background:#c00;color:#fff}
      .pushed .card{display:flex;flex-direction:column} .pushed .card a{margin-top:auto;align-self:start}
      @media (max-width:700px){.row{grid-template-columns:1fr}}
    </style></head><body><main><h1>Peers</h1>
      <section><div class="row frames-bad">${frame('A long label that wraps onto a second line because it carries far too many words for the column')}${frame('Short label')}</div></section>
      <section><div class="row frames-ok">${frame('Before')}${frame('After')}</div></section>
      <section><div class="row cards-bad">${card(4, '<a href="#a">Buy</a>')}${card(1, '<a href="#b">Buy</a>')}</div></section>
      <section><div class="row pushed">${card(4, '<a href="#c">Buy</a>')}${card(1, '<a href="#d">Buy</a>')}</div></section>
      <section><div class="row prose">${card(4, '<p>Plain closing sentence.</p>')}${card(1, '<p>Plain closing sentence.</p>')}</div></section>
    </main></body></html>`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = await mkdtemp(path.join(tmpdir(), 'design-verifier-peers-'));
  try {
    const target = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const config = validateConfig({ maxPages: 1, settleMs: 0, axe: false, sitemap: false, viewports: [{ name: 'desktop', width: 1100, height: 900 }, { name: 'mobile', width: 390, height: 844 }] });
    const report = await audit(target, config, path.join(root, 'run'), () => {});
    assert.equal(report.failures.length, 0, JSON.stringify(report.failures));
    const fs = report.findings.filter(f => f.rule === 'peer-column-alignment');
    const summary = JSON.stringify(fs.map(f => [f.severity, f.evidence.map(e => e.actual)]));
    assert.equal(fs.length, 2, summary);
    const media = fs.find(f => f.severity === 'P2')!, footer = fs.find(f => f.severity === 'P3')!;
    assert.ok(media.evidence.every(e => e.selector.includes('section:nth-of-type(1)') && e.viewport.startsWith('desktop')), summary);
    assert.ok(Number(media.evidence[0]!.actual.match(/pair-delta=([\d.]+)/)![1]) >= 20, summary);
    assert.ok(footer.evidence.every(e => e.selector.includes('section:nth-of-type(3)') && e.viewport.startsWith('desktop')), summary);
  } finally { server.close(); await rm(root, { recursive: true, force: true }); }
});
