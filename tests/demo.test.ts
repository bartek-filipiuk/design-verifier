import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validateConfig } from '../dist/config.js';
import type { AuditReport } from '../src/types.js';

test('documented demo command completes with seeded layout evidence and shareable reports', { timeout: 60000 }, async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'design-verifier-demo-'));
  try {
    const output = path.join(temp, 'run');
    await promisify(execFile)(process.execPath, ['scripts/demo.mjs', '--output', output], { timeout: 45000 });
    const report = JSON.parse(await readFile(path.join(output, 'report.json'), 'utf8')) as AuditReport;
    assert.equal(report.snapshots.length, 6);
    assert.equal(report.failures.length, 0);
    for (const rule of ['shared-panel-width', 'shared-panel-content-inset', 'control-height-consistency', 'form-field-width']) {
      assert.ok(report.findings.some(f => f.rule === rule), `Missing demo finding: ${rule}`);
    }
    assert.ok((await readFile(path.join(output, 'REPORT.html'), 'utf8')).includes('Fieldwork'));
    assert.ok((await readFile(path.join(output, 'AGENT-REPORT.md'), 'utf8')).includes('Acceptance:'));
    for (const config of ['quick', 'targeted', 'ci', 'demo']) {
      const input = JSON.parse(await readFile(`examples/${config}.json`, 'utf8'));
      assert.doesNotThrow(() => validateConfig(input));
    }
  } finally { await rm(temp, { recursive: true, force: true }); }
});
