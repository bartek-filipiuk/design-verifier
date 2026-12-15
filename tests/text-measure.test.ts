import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { audit } from '../dist/audit.js';
import { validateConfig } from '../dist/config.js';

const prose = 'Pracujesz z agentem AI, briefem i dwoma narzędziami uruchamianymi z terminala. Każdy krok jest pokazany tak, żebyś mógł go powtórzyć na swoim projekcie i u klienta.';

test('text-line-length: one finding per page and container with the worst severity; rendered prose only', { timeout: 90000 }, async () => {
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><html lang="pl"><head><title>Measure</title><style>
      body{margin:0;font:18px/1.5 Arial} main{padding:0 40px} section{max-width:1200px;margin:32px 0}
      #narrow p{max-width:36em} #mid{max-width:820px} #cols{column-count:2;column-gap:40px} #flexlist li{display:flex;gap:24px}
      .abs{position:absolute;left:0;right:0;top:2600px} .sticky{position:sticky;top:0}
      .consent{position:fixed;bottom:0;left:0;right:0;font-size:13px} nav p{font-size:13px}
    </style></head><body>
      <nav><p>${prose} ${prose}</p></nav>
      <main>
        <section id="wide"><h2>Wide</h2><p>${prose} ${prose}</p><p>${prose} ${prose} ${prose}</p></section>
        <section id="faq"><h2>FAQ</h2>
          <details><summary>Pytanie 1</summary><p>${prose} ${prose}</p></details>
          <details><summary>Pytanie 2</summary><p>${prose} ${prose}</p></details>
        </section>
        <section id="mid"><h2>Mid</h2><p>${prose} ${prose}</p></section>
        <section id="narrow"><h2>Narrow</h2><p>${prose} ${prose} ${prose}</p></section>
        <section id="hidden"><h2>Hidden variant</h2><p style="max-width:620px">${prose}<span style="display:none"> ${prose} ${prose} ${prose} ${prose}</span></p></section>
        <section id="cols"><h2>Columns</h2><p>${prose} ${prose} ${prose} ${prose}</p></section>
        <section id="flexlist"><h2>Flex list</h2><ul><li><span>${prose}</span><span>${prose}</span></li></ul></section>
        <section id="overlays"><p class="sticky">${prose} ${prose} ${prose}</p><p class="abs">${prose} ${prose} ${prose}</p></section>
      </main>
      <div class="consent"><p>${prose} ${prose} ${prose}</p></div>
    </body></html>`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = await mkdtemp(path.join(tmpdir(), 'design-verifier-measure-'));
  try {
    const target = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const config = validateConfig({ maxPages: 1, settleMs: 0, axe: false, sitemap: false, viewports: [
      { name: 'desktop', width: 1440, height: 900 }, { name: 'tablet', width: 900, height: 900 }, { name: 'mobile', width: 390, height: 844 }] });
    const report = await audit(target, config, path.join(root, 'run'), () => {});
    assert.equal(report.failures.length, 0, JSON.stringify(report.failures));
    const fs = report.findings.filter(f => f.rule === 'text-line-length');
    const summary = JSON.stringify(fs.map(f => [f.severity, f.evidence.map(e => `${e.viewport.split(' ')[0]} ${e.selector} ${e.actual.slice(0, 40)}`)]), null, 1);
    const byId = (id: string) => fs.filter(f => f.evidence.every(e => e.selector.startsWith(`#${id} `)));
    assert.equal(fs.length, 3, summary);
    // Wide: P2 at desktop (~139) and a P3 band at tablet (~95) merge into one P2 finding.
    const [wide] = byId('wide');
    assert.ok(wide && wide.severity === 'P2', summary);
    assert.deepEqual([...new Set(wide.evidence.map(e => e.viewport.split(' ')[0]))].sort(), ['desktop', 'tablet'], summary);
    const [faq] = byId('faq');
    assert.ok(faq && faq.evidence.every(e => e.actual.includes('inside a closed <details>')), summary);
    const [mid] = byId('mid');
    assert.ok(mid && mid.severity === 'P3', summary);
    const midCpl = Number(mid.evidence[0]!.actual.match(/cpl=(\d+)/)![1]);
    assert.ok(midCpl > 90 && midCpl <= 110, String(midCpl));
    for (const id of ['narrow', 'hidden', 'cols', 'flexlist', 'overlays']) assert.equal(byId(id).length, 0, `${id}: ${summary}`);
    const desktop = report.snapshots.find(s => s.viewport.name === 'desktop')!.textBlocks!;
    const hidden = desktop.find(b => b.selector.startsWith('#hidden'))!;
    assert.ok(hidden && hidden.cpl <= 90 && !hidden.text.includes(prose.slice(0, 30) + ' ' + prose.slice(0, 10)), JSON.stringify(hidden));
    assert.ok(!desktop.some(b => /^#(cols|flexlist|overlays)/.test(b.selector)), 'multicol, flex items and overlays are not measured');
    assert.ok(!desktop.some(b => b.fontSize === '13px'), 'fixed banner and nav text are not measured');
  } finally { server.close(); await rm(root, { recursive: true, force: true }); }
});
