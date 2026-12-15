import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { audit, isCrash } from '../dist/audit.js';
import { excuseLocalImageFailures } from '../dist/capture.js';
import { validateConfig } from '../dist/config.js';

test('a local network failure is not reported as a broken image; a site-side failure still is', () => {
  const failed = [
    'GET https://site.test/media/a.webp: net::ERR_INSUFFICIENT_RESOURCES',
    'GET https://site.test/media/b.webp: net::ERR_NAME_NOT_RESOLVED',
  ];
  const local = { brokenImage: true, imageSrc: 'https://site.test/media/a.webp' };
  const site = { brokenImage: true, imageSrc: 'https://site.test/media/b.webp' };
  const unrelated = { brokenImage: true, imageSrc: 'https://site.test/media/c.webp' };
  const prefix = { brokenImage: true, imageSrc: 'https://site.test/media/a.web' };
  const warnings = excuseLocalImageFailures([local, site, unrelated, prefix], failed);
  assert.equal(local.brokenImage, false);
  assert.equal(site.brokenImage, true);
  assert.equal(unrelated.brokenImage, true);
  assert.equal(prefix.brokenImage, true, 'a URL prefix must not match another image');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /ERR_INSUFFICIENT_RESOURCES.*a\.webp/);
});

test('renderer crashes are retried; page errors are not', () => {
  for (const m of ['page.waitForTimeout: Page crashed', 'page.evaluate: Target crashed ', 'page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot']) assert.ok(isCrash(m), m);
  for (const m of ['HTTP 503', 'Redirected off origin to https://x.test', 'page.goto: Timeout 20000ms exceeded.']) assert.equal(isCrash(m), false, m);
});

test('open and closed <details> do not form one spacing stack', { timeout: 60000 }, async () => {
  // Closed answers touch (0px); the open one carries a 32px margin. Mixing both states used to report a false outlier gap.
  const item = (open: boolean, n: number) => `<details${open ? ' open' : ''}><summary>Question ${n}</summary><p>Answer ${n} with enough text to have some height.</p></details>`;
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><html lang="en"><head><title>FAQ</title><style>
      body{margin:0;font:16px Arial} main{padding:24px;width:600px} details{border-top:1px solid #ccc} details[open]{margin-bottom:32px}
      summary{padding:14px 0}
    </style></head><body><main><h1>FAQ</h1><section class="faq">${[false, false, true, false, false, false].map(item).join('')}</section></main></body></html>`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = await mkdtemp(path.join(tmpdir(), 'design-verifier-reliability-'));
  try {
    const target = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const config = validateConfig({ maxPages: 1, settleMs: 0, axe: false, sitemap: false, viewports: [{ name: 'desktop', width: 1000, height: 800 }] });
    const report = await audit(target, config, path.join(root, 'run'), () => {});
    assert.equal(report.failures.length, 0, JSON.stringify(report.failures));
    assert.equal(report.findings.filter(f => f.rule === 'spacing-rhythm').length, 0, JSON.stringify(report.findings.map(f => f.rule)));
    const families = report.snapshots[0]!.elements.filter(e => e.tag === 'details').map(e => e.family);
    assert.deepEqual([...new Set(families)].sort(), ['details.', 'details.[open]']);
  } finally { server.close(); await rm(root, { recursive: true, force: true }); }
});
