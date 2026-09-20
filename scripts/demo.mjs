import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { audit } from '../dist/audit.js';
import { validateConfig } from '../dist/config.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const { values } = parseArgs({ options: { output: { type: 'string', short: 'o' }, help: { type: 'boolean', short: 'h' } } });
if (values.help) {
  console.log('Usage: npm run demo -- [--output <new-directory>]\nAudits a fictional two-page site served on 127.0.0.1. Stops the server when done.');
} else {
  const files = new Map(await Promise.all([['/', 'index.html'], ['/join', 'join.html'], ['/style.css', 'style.css']].map(async ([route, file]) => [route, { body: await readFile(path.join(root, 'examples/site', file)), type: file.endsWith('.css') ? 'text/css' : 'text/html' }])));
  const server = createServer((req, res) => {
    const file = files.get(new URL(req.url ?? '/', 'http://localhost').pathname);
    if (!file) { res.writeHead(404); res.end('Not found'); return; }
    res.setHeader('Content-Type', `${file.type}; charset=utf-8`);
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'none'; style-src 'self'; img-src 'self' data:");
    res.end(file.body);
  });
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const target = `http://127.0.0.1:${server.address().port}/`;
    const output = path.resolve(values.output ?? path.join('reports', `demo-${new Date().toISOString().replace(/[:.]/g, '-')}`));
    const config = validateConfig(JSON.parse(await readFile(path.join(root, 'examples/demo.json'), 'utf8')));
    console.log('Local demo: intentional layout inconsistencies on a fictional site.');
    const report = await audit(target, config, output);
    console.log(`\nVisual report: ${path.join(output, 'REPORT.html')}\nAgent report: ${path.join(output, 'AGENT-REPORT.md')}\n${report.snapshots.length} captures; ${report.findings.length} finding groups.`);
    if (report.failures.length || !report.snapshots.length) process.exitCode = 3;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 2;
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
