import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const source = process.argv[2];
if (!source || process.argv.length !== 3) throw new Error('Usage: npm run docs:assets -- <local-demo-report-directory>');
const report = JSON.parse(await readFile(path.join(source, 'report.json'), 'utf8'));
if (report.snapshots.length !== 6 || report.snapshots.some(s => new URL(s.url).hostname !== '127.0.0.1' || !s.title.includes('Fieldwork'))) throw new Error('Documentation assets must use the six-capture fictional local demo');
const root = fileURLToPath(new URL('../', import.meta.url));
const images = path.join(root, 'docs/images'), demo = path.join(root, 'docs/demo');
await mkdir(images, { recursive: true }); await mkdir(demo, { recursive: true });
for (const name of ['REPORT.html', 'AGENT-REPORT.md']) await copyFile(path.join(source, name), path.join(demo, name));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1080 }, deviceScaleFactor: 1, offline: true });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(pathToFileURL(path.join(demo, 'REPORT.html')).href);
  async function shot(name) {
    await page.locator('#shot').evaluate(img => img.decode());
    await page.screenshot({ path: path.join(images, name) });
  }
  await shot('report-desktop.png');
  await page.selectOption('#overlay', 'columns');
  await shot('report-columns.png');
  await page.selectOption('#page', report.snapshots.find(s => new URL(s.url).pathname === '/join').url);
  await page.selectOption('#overlay', 'alignment');
  await page.locator('.finding details summary').first().click();
  await shot('report-evidence.png');
  await page.setViewportSize({ width: 390, height: 1100 });
  await page.selectOption('#page', report.snapshots[0].url);
  await page.selectOption('#viewport', '01-mobile');
  await shot('report-mobile.png');
  if (errors.length) throw new Error(errors.join('\n'));
  await writeFile(path.join(demo, 'summary.json'), JSON.stringify({ generatedFrom: 'examples/site (fictional local fixture)', pages: report.discovery.selected.length, captures: report.snapshots.length, findings: report.findings.map(f => ({ rule: f.rule, severity: f.severity, occurrences: f.evidence.length })) }, null, 2) + '\n');
  console.log('Updated docs/images and docs/demo from local demo evidence.');
} finally { await browser.close(); }
