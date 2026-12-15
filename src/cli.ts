#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { targetUrl, validateConfig } from './config.js';
import { audit } from './audit.js';

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    help: { type: 'boolean', short: 'h' }, config: { type: 'string', short: 'c' },
    output: { type: 'string', short: 'o' }, pages: { type: 'string' }, concurrency: { type: 'string' },
    'no-axe': { type: 'boolean' }, 'no-sitemap': { type: 'boolean' },
    'fail-on': { type: 'string' },
  } });
  if (values.help) { console.log(`Design Verifier — local design consistency audit\n\nUsage: npm run scan -- <url> [options]\n\n  --output, -o <dir>       New output directory (must not exist)\n  --config, -c <file>      JSON configuration; see design-verifier.example.json\n  --pages <1..30>          Representative pages, including homepage (default 6)\n  --concurrency <1..4>     Parallel browser captures (default 2)\n  --no-axe                Skip selected accessibility rules\n  --no-sitemap            Discover pages through rendered links only\n  --fail-on <P1|P2|P3>     Exit 1 when findings meet this priority or higher\n  --help, -h              Show help\n\nExit codes: 0 complete, 1 priority gate, 2 invalid input/runtime failure,\n3 partial/incomplete capture. Reports are still saved after capture failures.\nNo API key, credentials or server required.`); return; }
  if (positionals.length !== 1) throw new Error('Provide exactly one URL. Use --help for usage.');
  if (values['fail-on'] && !['P1', 'P2', 'P3'].includes(values['fail-on'])) throw new Error('--fail-on must be P1, P2 or P3');
  const target = targetUrl(positionals[0]!);
  const input: unknown = values.config ? JSON.parse(await readFile(values.config, 'utf8')) : {};
  const base = validateConfig(input);
  const config = validateConfig({ ...base,
    ...(values.pages !== undefined ? { maxPages: Number(values.pages) } : {}),
    ...(values.concurrency !== undefined ? { concurrency: Number(values.concurrency) } : {}),
    ...(values['no-axe'] ? { axe: false } : {}), ...(values['no-sitemap'] ? { sitemap: false } : {}),
  });
  const output = path.resolve(values.output ?? `reports/${new URL(target).hostname}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  const report = await audit(target, config, output);
  const expected = report.discovery.selected.length * report.config.viewports.length;
  console.log(`\nVisual report: ${path.join(output, 'REPORT.html')}\nAgent report: ${path.join(output, 'AGENT-REPORT.md')}\n${report.snapshots.length}/${expected} captures; ${report.findings.length} grouped findings; ${(report.durationMs / 1000).toFixed(1)}s capture/analysis`);
  if (report.failures.length) console.log(`\nINCOMPLETE: ${report.failures.length} of ${expected} captures failed. The findings above do not cover:\n${report.failures.map(f => `  - ${f.url} (${f.viewport}): ${f.error.split('\n')[0]}`).join('\n')}`);
  if (report.failures.length || !report.snapshots.length || report.snapshots.some(s => s.warnings.some(w => w.startsWith('Accessibility scan unavailable')))) process.exitCode = 3;
  else if (values['fail-on'] && report.findings.some(f => f.severity <= values['fail-on']!)) process.exitCode = 1;
}
main().catch(e => { console.error(`Design Verifier: ${e instanceof Error ? e.message : String(e)}`); process.exitCode = 2; });
