import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { audit, isCrash, runWithRetry } from '../dist/audit.js';
import { excuseLocalImageFailures, isLocalNetError } from '../dist/capture.js';
import { validateConfig } from '../dist/config.js';

const serve = async (handler: (url: string) => string) => {
  const server = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(handler(req.url!)); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, target: `http://127.0.0.1:${(server.address() as { port: number }).port}/` };
};

test('a local network failure is not reported as a broken image; site-side failures and other query variants still are', () => {
  const failures = new Map([['https://site.test/_next/image?url=a.webp&w=640', 'net::ERR_INSUFFICIENT_RESOURCES']]);
  const local = { brokenImage: true, imageSrc: 'https://site.test/_next/image?url=a.webp&w=640' };
  const sameRouteOtherImage = { brokenImage: true, imageSrc: 'https://site.test/_next/image?url=b.webp&w=640' };
  const prefix = { brokenImage: true, imageSrc: 'https://site.test/_next/image?url=a.webp' };
  const loaded = { brokenImage: false, imageSrc: 'https://site.test/_next/image?url=a.webp&w=640' };
  const warnings = excuseLocalImageFailures([local, sameRouteOtherImage, prefix, loaded], failures);
  assert.equal(local.brokenImage, false);
  assert.equal(sameRouteOtherImage.brokenImage, true, 'one local failure must not excuse another image on the same route');
  assert.equal(prefix.brokenImage, true, 'a URL prefix must not match');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /ERR_INSUFFICIENT_RESOURCES.*a\.webp/);
  assert.ok(isLocalNetError('net::ERR_INSUFFICIENT_RESOURCES'));
  assert.equal(isLocalNetError('net::ERR_NAME_NOT_RESOLVED'), false, 'a dead image host is the site’s problem');
  assert.equal(isLocalNetError(undefined), false);
});

test('a burst of local image failures is matched completely, beyond the 20-entry display list', () => {
  const failures = new Map(Array.from({ length: 30 }, (_, i) => [`https://site.test/i${i}.webp`, 'net::ERR_INSUFFICIENT_RESOURCES'] as [string, string]));
  const images = Array.from({ length: 30 }, (_, i) => ({ brokenImage: true, imageSrc: `https://site.test/i${i}.webp` }));
  const warnings = excuseLocalImageFailures(images, failures);
  assert.equal(images.filter(e => e.brokenImage).length, 0);
  assert.equal(warnings.length, 20, 'warnings stay bounded');
});

test('crash classification', () => {
  for (const m of ['page.waitForTimeout: Page crashed', 'page.evaluate: Target crashed ', 'page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot', 'browser.newContext: Target page, context or browser has been closed']) assert.ok(isCrash(m), m);
  for (const m of ['HTTP 503', 'Redirected off origin to https://x.test', 'page.goto: Timeout 20000ms exceeded.']) assert.equal(isCrash(m), false, m);
});

test('runWithRetry: one retry in a fresh context after a crash, none after other errors, never throws', async () => {
  const make = () => {
    const calls = { open: 0, close: 0, run: 0 };
    return { calls, open: async () => ({ id: ++calls.open }), close: async () => { calls.close++; } };
  };
  {
    const h = make(); let first = true;
    const r = await runWithRetry({ id: 0 }, h.open, h.close, async () => { h.calls.run++; if (first) { first = false; throw new Error('page.waitForTimeout: Page crashed'); } }, () => {});
    assert.deepEqual([r.error, r.ctx, h.calls], [undefined, { id: 1 }, { open: 1, close: 1, run: 2 }]);
  }
  {
    const h = make();
    const r = await runWithRetry({ id: 0 }, h.open, h.close, async () => { h.calls.run++; throw new Error('Target crashed'); }, () => {});
    assert.equal(h.calls.run, 2, 'at most two attempts'); assert.match(r.error!, /Target crashed/);
  }
  {
    const h = make();
    const r = await runWithRetry({ id: 0 }, h.open, h.close, async () => { h.calls.run++; throw new Error('HTTP 503'); }, () => {});
    assert.deepEqual([r.error, h.calls.run, h.calls.open], ['HTTP 503', 1, 0]);
  }
  {
    const r = await runWithRetry({ id: 0 }, async () => { throw new Error('browser.newContext: Target page, context or browser has been closed'); }, async () => {}, async () => { throw new Error('Page crashed'); }, () => {});
    assert.equal(r.ctx, undefined); assert.match(r.error!, /has been closed/);
  }
});

test('a browser killed mid-run still produces a complete report with the failures listed', { timeout: 90000, skip: process.platform !== 'linux' }, async () => {
  const { server, target } = await serve(url => `<!doctype html><title>t</title><main><h1>Page ${url}</h1><a href="/b">b</a> <a href="/c">c</a></main>`);
  const root = await mkdtemp(path.join(tmpdir(), 'design-verifier-kill-'));
  try {
    const config = validateConfig({ maxPages: 3, concurrency: 1, settleMs: 1500, axe: false, sitemap: false, viewports: [{ name: 'desktop', width: 1000, height: 800 }, { name: 'mobile', width: 390, height: 800 }] });
    let killed = false;
    const log = (m: string) => {
      if (killed || !m.startsWith('Capture 01-mobile')) return;
      killed = true;
      setTimeout(() => {
        const run = (file: string, args: string[]) => { try { return execFileSync(file, args).toString(); } catch { return ''; } };
        for (const pid of run('pgrep', ['-P', String(process.pid)]).trim().split('\n').filter(Boolean)) {
          const cmd = run('ps', ['-o', 'args=', '-p', pid]);
          if (/chrom|headless/i.test(cmd)) process.kill(Number(pid), 'SIGKILL');
        }
      }, 300);
    };
    const report = await audit(target, config, path.join(root, 'run'), log);
    assert.ok(killed);
    assert.ok(report.failures.length >= 1, JSON.stringify(report));
    assert.equal(report.snapshots.length + report.failures.length, report.discovery.selected.length * 2);
    assert.ok((await readdir(path.join(root, 'run'))).includes('report.json'));
  } finally { server.close(); await rm(root, { recursive: true, force: true }); }
});

test('open and closed <details> do not form one spacing stack', { timeout: 60000 }, async () => {
  // Closed answers touch (0px); the open one carries a 32px margin. Mixing both states used to report a false outlier gap.
  const item = (open: boolean, n: number) => `<details${open ? ' open' : ''}><summary>Question ${n}</summary><p>Answer ${n} with enough text to have some height.</p></details>`;
  const { server, target } = await serve(() => `<!doctype html><html lang="en"><head><title>FAQ</title><style>
      body{margin:0;font:16px Arial} main{padding:24px;width:600px} details{border-top:1px solid #ccc} details[open]{margin-bottom:32px}
      summary{padding:14px 0}
    </style></head><body><main><h1>FAQ</h1><section class="faq">${[false, false, true, false, false, false].map(item).join('')}</section></main></body></html>`);
  const root = await mkdtemp(path.join(tmpdir(), 'design-verifier-reliability-'));
  try {
    const config = validateConfig({ maxPages: 1, settleMs: 0, axe: false, sitemap: false, viewports: [{ name: 'desktop', width: 1000, height: 800 }] });
    const report = await audit(target, config, path.join(root, 'run'), () => {});
    assert.equal(report.failures.length, 0, JSON.stringify(report.failures));
    assert.equal(report.findings.filter(f => f.rule === 'spacing-rhythm').length, 0, JSON.stringify(report.findings.map(f => f.rule)));
    const families = report.snapshots[0]!.elements.filter(e => e.tag === 'details').map(e => e.family);
    assert.deepEqual([...new Set(families)].sort(), ['details.', 'details.[open]']);
  } finally { server.close(); await rm(root, { recursive: true, force: true }); }
});

test('spacing-rhythm reports each page separately', { timeout: 60000 }, async () => {
  // Same component on two pages with different dominant gaps: one merged finding would show contradictory "dominant" values.
  const stack = (gap: number, outlier: number) => `<div class="stack">${[0, 1, 2, 3, 4].map(i => `<article class="card" style="margin-top:${i === 0 ? 0 : i === 4 ? outlier : gap}px">Card ${i}</article>`).join('')}</div>`;
  const { server, target } = await serve(url => `<!doctype html><html lang="en"><head><title>Stack</title><style>
      body{margin:0;font:16px Arial} main{padding:24px;width:500px} .card{padding:16px;background:#eee}
    </style></head><body><main><h1>Stack</h1><a href="/b">b</a>${url === '/b' ? stack(24, 70) : stack(16, 50)}</main></body></html>`);
  const root = await mkdtemp(path.join(tmpdir(), 'design-verifier-rhythm-'));
  try {
    const config = validateConfig({ maxPages: 2, settleMs: 0, axe: false, sitemap: false, viewports: [{ name: 'desktop', width: 1000, height: 800 }] });
    const report = await audit(target, config, path.join(root, 'run'), () => {});
    assert.equal(report.snapshots.length, 2, JSON.stringify(report.failures));
    const fs = report.findings.filter(f => f.rule === 'spacing-rhythm');
    assert.equal(fs.length, 2, JSON.stringify(fs.map(f => f.evidence.map(e => `${e.url} ${e.expected}`))));
    assert.ok(fs.every(f => new Set(f.evidence.map(e => e.url)).size === 1));
  } finally { server.close(); await rm(root, { recursive: true, force: true }); }
});
