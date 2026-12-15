import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { discover } from './discovery.js';
import { capture, makeContext } from './capture.js';
import { analyze, inventory } from './rules.js';
import { renderReport } from './report.js';
import { writeBundle } from './bundle.js';
import type { AuditReport, Config, Failure, Snapshot } from './types.js';

/** Renderer crashes are environment failures (memory, GPU), not properties of the page; they deserve one retry. */
export const isCrash = (message: string) => /Page crashed|Target crashed|Target page, context or browser has been closed|Unable to capture screenshot/i.test(message);

export async function audit(target: string, config: Config, output: string, log: (message: string) => void = console.log): Promise<AuditReport> {
  const started = Date.now(), snapshots: Snapshot[] = [], failures: Failure[] = [];
  // Exclusive creation prevents accidentally mixing old screenshots/findings into a new run.
  await mkdir(path.dirname(output), { recursive: true });
  await mkdir(output);
  await Promise.all(['screenshots', 'snapshots'].map(dir => mkdir(path.join(output, dir))));
  await writeFile(path.join(output, 'run-config.json'), JSON.stringify({ target, config }, null, 2));
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await makeContext(browser, config.viewports[0]!);
    log('Discovering representative public pages…');
    let discovery;
    try { discovery = await discover(context, target, config); } finally { await context.close(); }
    if (!discovery.selected.length) throw new Error('No eligible pages selected; check exclusions');
    log(`Selected ${discovery.selected.length} of ${discovery.candidates.length} pages: ${discovery.selected.map(c => `${new URL(c.url).pathname} (${c.kind})`).join(', ')}`);
    const jobs = discovery.selected.flatMap((c, pageIndex) => config.viewports.map(viewport => ({ url: c.url, viewport, id: `${String(pageIndex + 1).padStart(2, '0')}-${viewport.name}` })));
    let index = 0;
    await Promise.all(Array.from({ length: Math.min(config.concurrency, jobs.length) }, async () => {
      // One isolated context per worker and viewport; retain resource cache within a worker.
      const contexts = new Map<string, Awaited<ReturnType<typeof makeContext>>>();
      try {
        while (index < jobs.length) {
          const job = jobs[index++]!;
          let ctx = contexts.get(job.viewport.name);
          if (!ctx) { ctx = await makeContext(browser, job.viewport); contexts.set(job.viewport.name, ctx); }
          log(`Capture ${job.id}: ${job.url}`);
          for (let attempt = 1; ; attempt++) {
            try {
              const snapshot = await capture(ctx, job.url, job.viewport, job.id, output, config);
              snapshots.push(snapshot);
              await writeFile(path.join(output, 'snapshots', `${snapshot.id}.json`), JSON.stringify(snapshot, null, 2));
              break;
            } catch (e) {
              const error = e instanceof Error ? e.message : String(e);
              if (attempt === 1 && isCrash(error)) {
                log(`Retry ${job.id} in a fresh context after: ${error.split('\n')[0]}`);
                await ctx.close().catch(() => {});
                ctx = await makeContext(browser, job.viewport); contexts.set(job.viewport.name, ctx);
                continue;
              }
              failures.push({ url: job.url, viewport: job.viewport.name, error });
              log(`Failed ${job.id}: ${error.split('\n')[0]}`);
              break;
            }
          }
        }
      } finally { await Promise.all([...contexts.values()].map(ctx => ctx.close())); }
    }));
    snapshots.sort((a, b) => a.id.localeCompare(b.id));
    const analysisStarted = performance.now();
    const findings = analyze(snapshots, config), vocabulary = inventory(snapshots);
    const analysisDurationMs = Math.round((performance.now() - analysisStarted) * 10) / 10;
    const report: AuditReport = { version: '0.5.0', target, startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, analysisDurationMs, config, environment: { node: process.version, browser: browser.version(), platform: process.platform }, discovery, snapshots, failures, findings, inventory: vocabulary };
    await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    await writeFile(path.join(output, 'REPORT.md'), renderReport(report));
    await writeBundle(report, output);
    return report;
  } finally { await browser.close(); }
}
