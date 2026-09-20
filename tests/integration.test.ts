import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm, copyFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { audit } from '../dist/audit.js';
import { validateConfig } from '../dist/config.js';
import { renderAgentReport, renderBundle, writeBundle } from '../dist/bundle.js';

test('real browser captures seeded faults, ignores intentional layouts and saves agent artifacts', { timeout: 60000 }, async () => {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.url!);
    if (req.url === '/sitemap.xml') { res.setHeader('content-type', 'application/xml'); res.end('<urlset><url><loc>/</loc></url><url><loc>/dolacz</loc></url><url><loc>/broken</loc></url></urlset>'); return; }
    if (req.url === '/broken') { res.writeHead(503); res.end('Unavailable'); return; }
    res.setHeader('content-type', 'text/html');
    res.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'unsafe-inline'");
    res.end(`<!doctype html><html lang="en"><head><title>Fixture</title><style>
      * {box-sizing:border-box} body{margin:0;font:16px Arial;color:#111;background:#fff} main{padding:16px}
      .wide{width:650px;height:40px;background:#eee} .stack{display:flex;flex-direction:column;gap:16px}
      .card{padding:16px;background:#eee}.card:last-child{padding-top:32px;margin-top:17px}
      .clip{width:150px;height:20px;overflow:hidden} .comfort{height:30px;padding:4px}
      .carousel{width:100%;overflow-x:auto;display:flex}.slide{min-width:500px;height:50px}
      .ellipsized{width:100px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
      .dim{color:#aaa;background:white}.ignore{height:12px;width:12px} main{min-height:1500px}
    </style></head><body><nav><a href="/">Home</a><a href="/dolacz">Join</a><a href="/logout">Logout</a></nav><main><h1>Test</h1>
    ${req.url === '/dolacz' ? '<div class="wide">Overflow</div>' : ''}
    <div class="stack"><article class="card">First</article><article class="card">Second</article><article class="card">Third</article><article class="card">Fourth</article></div>
    <p class="clip">This text is long enough to wrap on multiple lines but gets clipped by a fixed height.</p>
    <p class="dim">Insufficient contrast text</p><button class="comfort">Small target</button><button class="ignore">Ignored</button>
    <div class="carousel"><div class="slide">Intentional scroller</div><div class="slide">Slide 2</div></div>
    <p class="ellipsized">Intentional ellipsis truncation is not a clipping defect</p></main></body></html>`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = await mkdtemp(path.join(tmpdir(), 'design-verifier-test-'));
  try {
    const address = server.address() as { port: number }, target = `http://127.0.0.1:${address.port}/`;
    const config = validateConfig({ maxPages: 3, concurrency: 2, settleMs: 0, viewports: [{ name: 'mobile', width: 390, height: 844 }], ignoreSelectors: ['.ignore'] });
    const report = await audit(target, config, path.join(root, 'run'), () => {});
    assert.equal(report.snapshots.length, 2, JSON.stringify(report.failures));
    assert.equal(report.failures.length, 1);
    assert.equal(report.failures[0]?.error, 'HTTP 503');
    assert.ok(report.findings.some(f => f.rule === 'horizontal-overflow'));
    assert.ok(report.findings.some(f => f.rule === 'repeated-style-drift'));
    assert.ok(report.findings.some(f => f.rule === 'spacing-rhythm'));
    assert.ok(report.findings.some(f => f.rule === 'clipped-text'));
    assert.ok(report.findings.some(f => f.rule === 'a11y-color-contrast'), JSON.stringify(report.snapshots.map(s => s.warnings)));
    assert.ok(!report.snapshots.some(s => s.warnings.some(w => w.startsWith('Accessibility scan unavailable'))));
    assert.ok(!report.findings.some(f => f.evidence.some(e => e.actual.includes('Intentional ellipsis'))));
    assert.ok(!requests.includes('/logout'));
    assert.equal((await readdir(path.join(root, 'run/screenshots'))).length, 2);
    // JPEG SOF dimensions must agree with reported full-page evidence (not just viewport height).
    const jpeg = await readFile(path.join(root, 'run', report.snapshots[0]!.screenshot));
    let imageHeight = 0;
    for (let i = 2; i < jpeg.length - 8;) {
      if (jpeg[i] !== 0xff) break;
      const marker = jpeg[i + 1]!;
      if ([0xc0, 0xc1, 0xc2].includes(marker)) { imageHeight = jpeg.readUInt16BE(i + 5); break; }
      i += 2 + jpeg.readUInt16BE(i + 2);
    }
    assert.equal(imageHeight, report.snapshots[0]!.screenshotHeight);
    assert.ok(imageHeight > 844, `Full-page evidence only has ${imageHeight}px`);
    assert.ok((await readFile(path.join(root, 'run/REPORT.md'), 'utf8')).includes('Acceptance:'));
    assert.equal(JSON.parse(await readFile(path.join(root, 'run/report.json'), 'utf8')).failures.length, 1);
    // Copy only the HTML out of its artifact folder and verify real offline use.
    const standalone = path.join(root, 'standalone.html');
    await copyFile(path.join(root, 'run/REPORT.html'), standalone);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ offline: true, viewport: { width: 1400, height: 900 } });
      const errors: string[] = [], network: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('request', r => { if (/^https?:/.test(r.url())) network.push(r.url()); });
      const second = report.snapshots[1]!;
      await page.goto(`${pathToFileURL(standalone).href}#capture=${second.id}`);
      assert.equal(await page.locator('#viewport').inputValue(), second.id);
      assert.ok(await page.locator('.review-preview svg').count() > 0);
      assert.match(await page.locator('.finding').first().innerText(), /What we found/);
      assert.match(await page.locator('.finding').first().innerText(), /What to change/);
      assert.ok(await page.locator('.preview-measurements li').count() > 0);
      for (const mode of ['alignment', 'original', 'columns']) {
        await page.selectOption('#overlay', mode);
        await page.waitForFunction(() => { const img = document.querySelector<HTMLImageElement>('#shot')!; return img.complete && img.naturalWidth > 0; });
        assert.equal(await page.locator('#shot').evaluate(img => (img as HTMLImageElement).naturalHeight), second.screenshotHeight + (mode === 'original' ? 0 : 140));
      }
      await page.selectOption('#page', report.snapshots[0]!.url);
      await page.selectOption('#scope', 'all');
      assert.equal(await page.locator('.finding').count(), report.findings.length);
      await page.selectOption('#severity', 'P2');
      assert.equal(await page.locator('.finding').count(), report.findings.filter(f => f.severity === 'P2').length);
      await page.selectOption('#severity', 'all');
      await page.locator('.finding details summary').first().click();
      await page.getByRole('button', { name: 'Show this evidence' }).first().click();
      const screenshotSelect = page.locator('.review-preview select').first();
      if (await screenshotSelect.count()) {
        const options = await screenshotSelect.locator('option').count();
        await screenshotSelect.selectOption({ index: options - 1 });
      }
      await page.getByRole('button', { name: 'Open full screenshot' }).first().click();
      const downloadPromise = page.waitForEvent('download');
      await page.locator('#download').click();
      const download = await downloadPromise;
      assert.equal(download.suggestedFilename(), 'AGENT-REPORT.md');
      assert.equal(await readFile((await download.path())!, 'utf8'), await readFile(path.join(root, 'run/AGENT-REPORT.md'), 'utf8'));
      await page.setViewportSize({ width: 390, height: 844 });
      await page.selectOption('#scale', 'actual');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(network, []); assert.deepEqual(errors, []);

      // Captured text cannot escape the embedded JSON or create executable markup.
      const data = await page.locator('#report-data').textContent();
      const injected = JSON.parse(data!);
      injected.target = '</script><script>globalThis.pwned=true</script>';
      injected.findings[0].title = '<img src=x onerror="globalThis.pwned=true">';
      const hostile = path.join(root, 'hostile.html');
      await writeFile(hostile, renderBundle(injected));
      await page.goto(pathToFileURL(hostile).href);
      assert.equal(await page.locator('#target').textContent(), injected.target);
      assert.equal(await page.evaluate(() => (globalThis as any).pwned), undefined);
      assert.equal(await page.locator('#finding-list img').count(), 0);

      injected.captures = []; injected.findings = [];
      await writeFile(hostile, renderBundle(injected));
      await page.reload();
      assert.equal(await page.locator('#no-captures').isVisible(), true);
      assert.equal(await page.locator('#page').isDisabled(), true);
    } finally { await browser.close(); }
    const many = structuredClone(report), first = many.findings[0]!;
    first.evidence = Array.from({ length: 20 }, (_, i) => ({ ...first.evidence[0]!, actual: `Unique measurement ${i}` }));
    const markdown = renderAgentReport(many);
    assert.ok(markdown.includes('Unique measurement 19'));
    assert.ok(!markdown.includes('Showing 16 of'));
    await assert.rejects(writeBundle(report, path.join(root, 'run')), /already exists/);
    await assert.rejects(audit(target, config, path.join(root, 'run'), () => {}), /EEXIST/);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true }); }
});
