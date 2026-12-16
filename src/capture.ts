import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Browser, BrowserContext } from 'playwright';
import { collectDOM } from './collect.js';
import type { Config, ElementData, Snapshot, Viewport } from './types.js';

const require = createRequire(import.meta.url);
// Network errors raised by the local browser or machine, not by the audited site.
const LOCAL_NET_ERROR = /net::ERR_(INSUFFICIENT_RESOURCES|NETWORK_IO_SUSPENDED|NETWORK_CHANGED|INTERNET_DISCONNECTED|OUT_OF_MEMORY)\b/;

export const isLocalNetError = (errorText: string | undefined) => LOCAL_NET_ERROR.test(errorText ?? '');

/**
 * Clears broken-image flags whose exact image URL failed on this machine, and returns capture warnings.
 * `localFailures` maps full request URL to the local network error; it is separate from the capped,
 * display-only failedRequests list, so a burst of local failures is still matched completely.
 */
export function excuseLocalImageFailures(elements: Pick<ElementData, 'brokenImage' | 'imageSrc'>[], localFailures: Map<string, string>): string[] {
  const warnings: string[] = [];
  for (const e of elements) {
    const error = e.brokenImage && e.imageSrc ? localFailures.get(e.imageSrc) : undefined;
    if (!error) continue;
    e.brokenImage = false;
    if (warnings.length < 20) warnings.push(`Image request failed on this machine, not on the site (${error.match(LOCAL_NET_ERROR)?.[0] ?? error}); broken-image not reported for ${e.imageSrc}`);
  }
  return warnings;
}
const axeSource = readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
export async function makeContext(browser: Browser, viewport: Viewport) {
  return browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 1, locale: 'pl-PL', timezoneId: 'Europe/Warsaw', colorScheme: 'light', reducedMotion: 'reduce', acceptDownloads: false, serviceWorkers: 'block' });
}

export async function capture(context: BrowserContext, url: string, viewport: Viewport, id: string, output: string, config: Config): Promise<Snapshot> {
  const started = Date.now(), page = await context.newPage();
  const warnings: string[] = [], consoleErrors: string[] = [], failedRequests: string[] = [];
  page.on('pageerror', e => { if (consoleErrors.length < 20) consoleErrors.push(e.message.slice(0, 400)); });
  const localFailures = new Map<string, string>();
  page.on('requestfailed', r => {
    const errorText = r.failure()?.errorText;
    if (failedRequests.length < 20) failedRequests.push(`${r.method()} ${r.url().split('?')[0]}: ${errorText}`);
    if (isLocalNetError(errorText) && localFailures.size < 5000) localFailures.set(r.url(), errorText!);
  });
  page.on('dialog', dialog => { void dialog.dismiss(); });
  try {
    await page.addInitScript(() => {
      (window as any).__dvShifts = 0;
      try { new PerformanceObserver(list => { for (const entry of list.getEntries() as any[]) if (!entry.hadRecentInput) (window as any).__dvShifts += entry.value; }).observe({ type: 'layout-shift', buffered: true }); } catch { /* browser unsupported */ }
    });
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: config.timeoutMs });
    if (!response || response.status() >= 400) throw new Error(`HTTP ${response?.status() ?? 'no response'}`);
    if (new URL(page.url()).origin !== new URL(url).origin) throw new Error(`Redirected off origin to ${new URL(page.url()).origin}`);
    // Avoid networkidle: analytics/streams may never finish. Wait for layout resources with a hard bound.
    try { await page.waitForLoadState('load', { timeout: Math.min(config.timeoutMs, 8000) }); } catch { warnings.push('Load event exceeded 8s budget; late resources may affect layout'); }
    const fontsReady = await page.evaluate(async () => Promise.race([document.fonts.ready.then(() => true), new Promise<boolean>(r => setTimeout(() => r(false), 3000))]));
    if (!fontsReady) warnings.push('Fonts did not settle within 3s');
    await page.waitForTimeout(config.settleMs);
    // Bounded scroll warms lazy images/sections without clicking controls or submitting forms.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    const limit = Math.min(height, config.maxScrollHeight);
    for (let y = viewport.height; y < limit; y += Math.max(viewport.height, Math.ceil(limit / 8))) { await page.evaluate(y => window.scrollTo(0, y), y); await page.waitForTimeout(90); }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(config.settleMs);
    // Validate user selectors before measurement instead of silently ignoring a bad config.
    await page.evaluate(selectors => { for (const s of selectors) document.querySelector(s); }, config.ignoreSelectors);
    // Captures run with reduced motion, under which many marquees stop and would look like a static row cut off at
    // the edge. Mark endless animations that other visitors see, then, in the reduced-motion state that is measured,
    // any animation still in flight (an element sliding in). A finite animation that runs only without reduced
    // motion has ended in its real place by then and is not marked.
    const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const markMoving = (endlessOnly: boolean) => page.evaluate(endlessOnly => {
      for (const a of document.getAnimations()) {
        // Only animations that move the element itself: a pulsing badge, an animated background or a ::before glow
        // says nothing about where the content of the element sits.
        const effect = a.effect as KeyframeEffect | null, target = effect?.target;
        if (!target || effect.pseudoElement || a.playState !== 'running') continue;
        if (endlessOnly && effect.getComputedTiming().iterations !== Infinity) continue;
        const moves = effect.getKeyframes().some(k => Object.keys(k).some(p => /^(transform|translate|left|right|insetInline(Start|End)|margin(Left|Right|InlineStart|InlineEnd))$/.test(p)));
        if (moves) target.setAttribute('data-dv-moving', '');
      }
    }, endlessOnly);
    await page.emulateMedia({ reducedMotion: 'no-preference' }); await frames();
    await markMoving(true);
    await page.emulateMedia({ reducedMotion: 'reduce' }); await frames();
    await markMoving(false);
    const dom = await page.evaluate(collectDOM, { maxElements: config.maxElements, ignoreSelectors: config.ignoreSelectors });
    await page.evaluate(() => { for (const e of document.querySelectorAll('[data-dv-moving]')) e.removeAttribute('data-dv-moving'); });
    warnings.push(...excuseLocalImageFailures(dom.elements, localFailures));
    if (dom.truncated) warnings.push(`DOM truncated: ${dom.totalElements} visible elements, measured ${dom.elements.length}`);
    if (dom.documentHeight > config.maxScrollHeight) warnings.push(`Screenshot/scroll capped at ${config.maxScrollHeight}px; geometry still covers the measured DOM`);
    const screenshot = `screenshots/${id}.jpg`, screenshotHeight = Math.min(dom.documentHeight, config.maxScrollHeight);
    await page.screenshot({ path: path.join(output, screenshot), type: 'jpeg', quality: 78, animations: 'disabled', fullPage: true, clip: { x: 0, y: 0, width: viewport.width, height: screenshotHeight }, timeout: config.timeoutMs });
    let axe: Snapshot['axe'] = [], axeIncomplete = 0, axePasses = 0;
    if (config.axe) {
      try {
        // DevTools evaluation avoids injecting a CSP-blocked inline <script> while
        // leaving the website's CSP enforced for its own resources.
        await page.evaluate(await axeSource);
        const result = await page.evaluate(async ({ ignoreSelectors, timeoutMs }) => {
          const run = (window as any).axe.run({ exclude: ignoreSelectors.map((s: string) => [s]) }, {
            runOnly: { type: 'rule', values: ['color-contrast', 'button-name', 'link-name', 'label', 'image-alt', 'heading-order', 'landmark-one-main', 'target-size'] }, resultTypes: ['violations', 'incomplete', 'passes'],
          });
          const result: any = await Promise.race([run, new Promise((_, reject) => setTimeout(() => reject(new Error('axe exceeded time budget')), Math.min(timeoutMs, 12000)))]);
          return {
            violations: result.violations.map((v: any) => ({ id: v.id, impact: v.impact, help: v.help, helpUrl: v.helpUrl, nodes: v.nodes.map((n: any) => {
              const sel = n.target.join(' '); let box;
              try { const el = document.querySelector(sel), r = el?.getBoundingClientRect(); if (r) box = { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; } catch { /* frame/shadow selector */ }
              return { selector: sel, summary: n.failureSummary ?? '', box };
            }) })), incomplete: result.incomplete.length, passes: result.passes.length,
          };
        }, { ignoreSelectors: config.ignoreSelectors, timeoutMs: config.timeoutMs });
        axe = result.violations; axeIncomplete = result.incomplete; axePasses = result.passes;
      } catch (e) { warnings.push(`Accessibility scan unavailable: ${String(e).slice(0, 200)}`); }
    }
    return { id, url: page.url(), requestedUrl: url, title: await page.title(), viewport, status: response.status(), durationMs: Date.now() - started, screenshot, screenshotHeight, ...dom, warnings, consoleErrors, failedRequests, axe, axeIncomplete, axePasses, layoutShift: await page.evaluate(() => (window as any).__dvShifts ?? 0) };
  } finally { await page.close(); }
}
