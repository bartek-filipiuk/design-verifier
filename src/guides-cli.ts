#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeGuides } from './guides.js';
import type { AuditReport } from './types.js';

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { columns: { type: 'string' }, gutter: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
  if (values.help) { console.log('Usage: npm run guides -- <existing-report-directory> [--columns 12] [--gutter 24]\nWrites GUIDES.md and a new guides/ directory. Uses saved evidence; no website requests.'); return; }
  if (positionals.length !== 1) throw new Error('Provide one existing report directory. See --help.');
  const output = path.resolve(positionals[0]!);
  const report = JSON.parse(await readFile(path.join(output, 'report.json'), 'utf8')) as AuditReport;
  if (!Array.isArray(report.snapshots) || !Array.isArray(report.findings) || !report.config) throw new Error('Invalid report format');
  const guides = await writeGuides(report, output, { columns: Number(values.columns ?? 0), gutter: Number(values.gutter ?? 24) });
  console.log(`${guides.length} capture overlays saved: ${path.join(output, 'GUIDES.md')}\nSource captures were not modified. No live scan performed.`);
}
main().catch(e => { console.error(`Design Verifier guides: ${e instanceof Error ? e.message : String(e)}`); process.exitCode = 2; });
