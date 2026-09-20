import type { BrowserContext } from 'playwright';
import type { Candidate, Config } from './types.js';

const unsafe = /(?:^|\/)(?:api|admin|logout|log-out|signout|delete|remove|checkout|cart|wp-admin|wyloguj|usun|auth)(?:\/|$)/i;
const asset = /\.(?:pdf|zip|xml|json|jpg|jpeg|png|webp|svg|gif|mp4|css|js|txt|ico|woff2?)(?:$)/i;
export function normalizeLink(value: string, base: string): string | null {
  try {
    const u = new URL(value, base), root = new URL(base);
    if (u.origin !== root.origin || !['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
    if (unsafe.test(decodeURIComponent(u.pathname)) || asset.test(u.pathname)) return null;
    if ([...u.searchParams.keys()].some(k => /^(?:action|token|code|session|delete|logout|redirect|download)$/i.test(k))) return null;
    u.search = ''; u.hash = ''; u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    return u.href;
  } catch { return null; }
}
export function classify(url: string): string {
  const path = new URL(url).pathname;
  if (path === '/') return 'home';
  if (/regulamin|prywatnosc|privacy|terms|cookies/i.test(path)) return 'legal';
  if (/^\/(?:dolacz|kontakt|contact|register|signup|join|rejestracja)(?:\/|$)/i.test(path)) return 'form';
  if (/^\/(?:dla-[^/]+|about|o-nas|pricing|cennik|how-it-works)(?:\/|$)/i.test(path)) return 'information';
  if (/^\/(firmy|businesses|products|oferty|services|kategorie|listings)\/?$/.test(path)) return 'listing';
  if (path.split('/').filter(Boolean).length >= 2) return 'detail';
  if (/wroclaw|warszawa|krakow|poznan|gdansk|miasta|cities/i.test(path)) return 'location';
  return 'other';
}
export function choosePages(candidates: Candidate[], count: number, pinned: string[] = []): Candidate[] {
  const selected: Candidate[] = [], seenKinds = new Map<string, number>();
  const add = (c: Candidate) => { selected.push(c); seenKinds.set(c.kind, (seenKinds.get(c.kind) ?? 0) + 1); };
  for (const url of pinned) { const c = candidates.find(c => c.url === url); if (c && !selected.includes(c) && selected.length < count) add(c); }
  while (selected.length < count) {
    const next = candidates.filter(c => !selected.includes(c)).sort((a, b) => (b.score - (seenKinds.get(b.kind) ?? 0) * 35) - (a.score - (seenKinds.get(a.kind) ?? 0) * 35) || a.url.localeCompare(b.url))[0];
    if (!next) break;
    add(next);
  }
  return selected;
}

export async function discover(context: BrowserContext, target: string, config: Config) {
  const map = new Map<string, Candidate>(), warnings: string[] = [];
  const normalizedTarget = normalizeLink(target, target);
  if (!normalizedTarget) throw new Error('Target points to an excluded action or non-page URL');
  const root = new URL('/', target).href;
  const pinned = [...new Set([root, normalizedTarget, ...config.include.map(x => normalizeLink(x, target))].filter((x): x is string => !!x))];
  if (config.include.some(x => !normalizeLink(x, target))) throw new Error('include URLs must be safe same-origin pages');
  if (pinned.length > config.maxPages) throw new Error('maxPages is smaller than the number of required homepage, target and include URLs');
  function add(href: string, source: string) {
    const url = normalizeLink(href, target);
    if (!url || config.exclude.some(x => new URL(url).pathname.startsWith(x))) return;
    const existing = map.get(url);
    if (existing) {
      if (source.startsWith('links') && existing.source === 'sitemap') { existing.score += 8; existing.source = source; existing.reason = `${existing.kind} template; linked from ${source.slice(11)} and listed in sitemap`; }
      return;
    }
    if (map.size >= config.maxCandidates) return;
    const kind = classify(url);
    const score = ({ home: 100, listing: 90, detail: 85, form: 75, information: 70, location: 80, other: 50, legal: 10 } as Record<string, number>)[kind]!;
    map.set(url, { url, kind, source, score: score + (source.startsWith('links') ? 8 : 0), reason: `${kind} template; discovered via ${source}; selection favors different page types` });
  }
  for (const url of pinned) add(url, 'requested');
  if (config.sitemap) {
    const sitemapQueue = [new URL('/sitemap.xml', target).href];
    const visited = new Set<string>();
    while (sitemapQueue.length && visited.size < 3 && map.size < config.maxCandidates) {
      const url = sitemapQueue.shift()!;
      if (visited.has(url)) continue;
      visited.add(url);
      try {
        const r = await context.request.get(url, { timeout: Math.min(config.timeoutMs, 5000), maxRedirects: 0 });
        if (!r.ok()) { warnings.push(`Sitemap unavailable: ${url} (${r.status()})`); continue; }
        const body = await r.text();
        if (body.length > 2_000_000) { warnings.push(`Sitemap exceeds 2 MB: ${url}`); continue; }
        for (const match of body.matchAll(/<loc>\s*(.*?)\s*<\/loc>/gs)) {
          const href = match[1]!.replaceAll('&amp;', '&').replace(/^<!\[CDATA\[|\]\]>$/g, '');
          try {
            const u = new URL(href, target);
            if (u.origin !== new URL(target).origin) continue;
            if (u.pathname.endsWith('.xml')) { if (sitemapQueue.length < 10) sitemapQueue.push(u.href); }
            else add(u.href, 'sitemap');
          } catch { /* malformed sitemap entry */ }
        }
      } catch (e) { warnings.push(`Sitemap: ${String(e).slice(0, 250)}`); }
    }
  }
  const page = await context.newPage();
  const visited = new Set<string>();
  try {
    for (let i = 0; i < Math.min(3, config.maxPages); i++) {
      const url = i === 0 ? normalizedTarget : choosePages([...map.values()].filter(c => !visited.has(c.url) && c.kind !== 'legal'), 1)[0]?.url;
      if (!url) break;
      visited.add(url);
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: config.timeoutMs });
        if (new URL(page.url()).origin !== new URL(target).origin) { warnings.push(`Discovery redirected off origin: ${url}`); continue; }
        await page.waitForTimeout(config.settleMs);
        const links = await page.locator('a[href]').evaluateAll(nodes => nodes.map(n => (n as HTMLAnchorElement).href));
        for (const href of links) add(href, `links from ${new URL(url).pathname}`);
      } catch (e) { warnings.push(`Discovery ${url}: ${String(e).slice(0, 250)}`); }
    }
  } finally { await page.close(); }
  return { candidates: [...map.values()], selected: choosePages([...map.values()], config.maxPages, pinned), warnings };
}
