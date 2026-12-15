import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { audit } from '../dist/audit.js';
import { validateConfig } from '../dist/config.js';

const src = (w: number, h: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#ccc"/></svg>`)}`;
const LONG = 'A long label that wraps onto a second line because it carries far too many words for the column';
const image = (h = 240) => `<img src="${src(400, h)}" width="400" height="${h}" alt="">`;
const frame = (label: string, media = image(), cap = '<p class="cap">Caption</p>') => `<figure class="frame"><div class="label">${label}</div>${media}${cap}</figure>`;
const card = (lines: number, footer: string) => `<article class="card"><h3>Card</h3><p>${'Line of copy. '.repeat(lines * 4)}</p>${footer}</article>`;

test('peer-column-alignment catches offset media (also wrapped) and footers across columns; equal, unequal or free-flowing content does not fire', { timeout: 90000 }, async () => {
  const sections: [string, string][] = [
    ['frames-bad', `<div class="row">${frame(LONG)}${frame('Short label')}</div>`],
    ['frames-ok', `<div class="row">${frame('Before')}${frame('After')}</div>`],
    ['picture', `<div class="row">${frame(LONG, `<picture>${image()}</picture>`, '')}${frame('Short', `<picture>${image()}</picture>`, '')}</div>`],
    ['linked', `<div class="row">${frame(LONG, `<a href="#x">${image()}</a>`, '')}${frame('Short', `<a href="#y">${image()}</a>`, '')}</div>`],
    ['unequal-media', `<div class="row">${frame(LONG, image(240), '')}${frame('Short', image(300), '')}</div>`],
    ['unequal-columns', `<div class="row start">${frame(LONG, image(), '<p class="cap">Caption</p><p>Extra text under one frame only.</p>')}${frame('Short')}</div>`],
    ['cards-bad', `<div class="row">${card(4, '<a class="buy" href="#a">Buy</a>')}${card(1, '<a class="buy" href="#b">Buy</a>')}</div>`],
    ['pushed', `<div class="row">${card(4, '<a class="buy" href="#c">Buy</a>')}${card(1, '<a class="buy" href="#d">Buy</a>')}</div>`],
    ['prose', `<div class="row">${card(4, '<p>Plain closing sentence.</p>')}${card(1, '<p>Plain closing sentence.</p>')}</div>`],
  ];
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><html lang="en"><head><title>Peers</title><style>
      body{margin:0;font:16px/1.5 Arial} main{padding:24px;max-width:1000px}
      .row{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin:40px 0} .row.start{align-items:start} figure{margin:0}
      .frame > img, a > img{display:block;width:100%;height:auto} picture img{width:100%;height:auto}
      .label{padding:8px} .cap{border-top:1px solid #ccc;padding:8px;margin:0} .card{border:1px solid #ccc;padding:16px}
      .buy{display:inline-block;padding:10px 16px;background:#c00;color:#fff}
      #pushed .card{display:flex;flex-direction:column} #pushed .buy{margin-top:auto;align-self:start}
      @media (max-width:700px){.row{grid-template-columns:1fr}}
    </style></head><body><main><h1>Peers</h1>${sections.map(([id, html]) => `<section id="${id}">${html}</section>`).join('')}</main></body></html>`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = await mkdtemp(path.join(tmpdir(), 'design-verifier-peers-'));
  try {
    const target = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const config = validateConfig({ maxPages: 1, settleMs: 0, axe: false, sitemap: false, viewports: [{ name: 'desktop', width: 1100, height: 900 }, { name: 'mobile', width: 390, height: 844 }] });
    const report = await audit(target, config, path.join(root, 'run'), () => {});
    assert.equal(report.failures.length, 0, JSON.stringify(report.failures));
    const fs = report.findings.filter(f => f.rule === 'peer-column-alignment');
    const summary = JSON.stringify(fs.map(f => [f.severity, f.evidence.map(e => `${e.viewport.split(' ')[0]} ${e.selector} ${e.actual.slice(0, 50)}`)]), null, 1);
    const at = (id: string) => fs.filter(f => f.evidence.every(e => e.selector.startsWith(`#${id} `)));
    assert.equal(fs.length, 4, summary);
    for (const id of ['frames-bad', 'picture', 'linked']) {
      const found = at(id);
      assert.equal(found.length, 1, `${id}: one finding, captions deduplicated: ${summary}`);
      assert.equal(found[0]!.severity, 'P2', `${id}: ${summary}`);
      assert.ok(found[0]!.evidence.every(e => e.viewport.startsWith('desktop')), summary);
      assert.ok(Number(found[0]!.evidence[0]!.actual.match(/pair-delta=([\d.]+)/)![1]) >= 20, summary);
    }
    assert.ok(at('picture')[0]!.evidence.every(e => e.selector.endsWith('> img')), 'measured on the image, not the short <picture> box');
    const footer = at('cards-bad');
    assert.equal(footer.length, 1, summary); assert.equal(footer[0]!.severity, 'P3');
    for (const id of ['frames-ok', 'unequal-media', 'unequal-columns', 'pushed', 'prose']) assert.equal(at(id).length, 0, `${id}: ${summary}`);
  } finally { server.close(); await rm(root, { recursive: true, force: true }); }
});
