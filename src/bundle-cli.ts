#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeBundle } from './bundle.js';
import type { AuditReport } from './types.js';

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { columns: { type: 'string' }, gutter: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
  if (values.help) { console.log('Usage: npm run report -- <existing-report-directory> [--columns 12] [--gutter 24]\nWrites standalone REPORT.html and complete AGENT-REPORT.md from saved evidence. No website requests. Existing bundles are never overwritten.'); return; }
  if (positionals.length !== 1) throw new Error('Provide one existing report directory. See --help.');
  const output = path.resolve(positionals[0]!);
  const report = JSON.parse(await readFile(path.join(output, 'report.json'), 'utf8')) as AuditReport;
  if (!Array.isArray(report.snapshots) || !Array.isArray(report.findings) || !report.config || !report.discovery) throw new Error('Invalid report format');
  await writeBundle(report, output, { columns: Number(values.columns ?? 12), gutter: Number(values.gutter ?? 24) });
  console.log(`Visual report: ${path.join(output, 'REPORT.html')}\nAgent report: ${path.join(output, 'AGENT-REPORT.md')}`);
}
main().catch(e => { console.error(`Design Verifier report: ${e instanceof Error ? e.message : String(e)}`); process.exitCode = 2; });
