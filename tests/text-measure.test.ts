import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { audit } from '../dist/audit.js';
import { validateConfig } from '../dist/config.js';

const prose = 'Pracujesz z agentem AI, briefem i dwoma narzędziami uruchamianymi z terminala. Każdy krok jest pokazany tak, żebyś mógł go powtórzyć na swoim projekcie i u klienta.';

test('text-line-length flags long prose (also in closed <details>), groups it per container and ignores narrow, overlay and nav text', { timeout: 60000 }, async () => {
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><html lang="pl"><head><title>Measure</title><style>
      body{margin:0;font:18px/1.5 Arial} main{padding:0 40px} section{max-width:1200px}
      .narrow p{max-width:36em} .consent{position:fixed;bottom:0;left:0;right:0;font-size:13px}
      nav p{font-size:13px}
    </style></head><body>
      <nav><p>${prose} ${prose}</p></nav>
      <main>
        <section class="wide"><h2>Wide</h2><p>${prose} ${prose}</p><p>${prose} ${prose} ${prose}</p></section>
        <section class="faq"><h2>FAQ</h2>
          <details><summary>Pytanie 1</summary><p>${prose} ${prose}</p></details>
          <details><summary>Pytanie 2</summary><p>${prose} ${prose}</p></details>
        </section>
        <section class="narrow"><h2>Narrow</h2><p>${prose} ${prose} ${prose}</p></section>
      </main>
      <div class="consent"><p>${prose} ${prose} ${prose}</p></div>
    </body></html>`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = await mkdtemp(path.join(tmpdir(), 'design-verifier-measure-'));
  try {
    const target = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const config = validateConfig({ maxPages: 1, settleMs: 0, axe: false, sitemap: false, viewports: [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 390, height: 844 }] });
    const report = await audit(target, config, path.join(root, 'run'), () => {});
    assert.equal(report.failures.length, 0, JSON.stringify(report.failures));
    const fs = report.findings.filter(f => f.rule === 'text-line-length');
    const containers = fs.flatMap(f => f.evidence.map(e => e.selector));
    assert.equal(fs.length, 2, JSON.stringify(fs.map(f => f.evidence.map(e => e.actual)), null, 1));
    assert.ok(fs.every(f => f.severity === 'P2' && f.confidence === 'medium'));
    const wide = fs.find(f => f.evidence.length === 2 && f.evidence.every(e => !e.actual.includes('closed')))!;
    const faq = fs.find(f => f.evidence.every(e => e.actual.includes('inside a closed <details>')))!;
    assert.ok(wide, 'both wide paragraphs in one finding'); assert.ok(faq, 'closed FAQ answers measured');
    assert.equal(faq.evidence.length, 2);
    for (const e of [...wide.evidence, ...faq.evidence]) {
      const cpl = Number(e.actual.match(/cpl=(\d+)/)![1]);
      assert.ok(cpl > 110 && cpl < 160, e.actual);
      assert.match(e.viewport, /^desktop/);
    }
    assert.ok(!containers.some(s => s.includes('nav')), 'nav text ignored');
    const narrow = report.snapshots.find(s => s.viewport.name === 'desktop')!.textBlocks!.find(b => b.container.includes('nth-of-type(3)'))!;
    assert.ok(narrow && narrow.cpl <= 90, JSON.stringify(narrow));
    assert.ok(!report.snapshots.some(s => s.textBlocks!.some(b => b.text.startsWith(prose.slice(0, 20)) && b.fontSize === '13px')), 'overlay and nav text are not collected');
  } finally { server.close(); await rm(root, { recursive: true, force: true }); }
});
