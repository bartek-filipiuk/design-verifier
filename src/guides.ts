import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AuditReport, Box, ElementData, Finding, Snapshot } from './types.js';

export interface Rail { kind: 'edge' | 'center' | 'content'; x: number; selectors: string[] }
export interface GuideArtifact { snapshotId: string; overlay: string; columns?: string; rails: Rail[]; reference: Box }
export interface GuideOptions { columns: number; gutter: number }
const px = (s?: string) => Number.parseFloat(s ?? '') || 0;
const xml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
const colors = { edge: '#007b65', center: '#2557c6', content: '#8447b0' };

export function inferRails(s: Snapshot, tolerance = 4): Rail[] {
  const bySelector = new Map(s.elements.map(e => [e.selector, e]));
  const ancestors = new Map<string, Set<string>>();
  const parents = (e: ElementData) => {
    let result = ancestors.get(e.selector);
    if (!result) {
      result = new Set<string>(); let p = bySelector.get(e.parent);
      while (p && !result.has(p.selector) && result.size < 40) { result.add(p.selector); p = bySelector.get(p.parent); }
      ancestors.set(e.selector, result);
    }
    return result;
  };
  const anchors = s.elements.filter(e => !e.positioned && !e.inline && !e.scrollContainer && (!e.styles.transform || e.styles.transform === 'none') &&
    !['nav', 'aside', 'footer'].includes(e.region) && e.box.width >= Math.min(160, s.viewport.width * 0.4) && e.box.height >= 24 &&
    e.box.x >= 0 && e.box.x + e.box.width <= s.viewport.width + tolerance && e.box.y < s.screenshotHeight &&
    ['main', 'section', 'article', 'form', 'h1', 'h2', 'h3', 'div'].includes(e.tag) &&
    (e.tag !== 'div' || px(e.styles.paddingLeft) + px(e.styles.paddingRight) > 0 || ['grid', 'flex'].includes(e.styles.display ?? '')));
  const result: Rail[] = [];
  for (const kind of ['edge', 'center', 'content'] as const) {
    const points = anchors.flatMap(e => {
      const xs = kind === 'edge' ? [e.box.x, e.box.x + e.box.width] : kind === 'center' ? [e.box.x + e.box.width / 2] :
        px(e.styles.paddingLeft) + px(e.styles.paddingRight) > 0 ? [e.box.x + px(e.styles.paddingLeft) + px(e.styles.borderLeftWidth), e.box.x + e.box.width - px(e.styles.paddingRight) - px(e.styles.borderRightWidth)] : [];
      return xs.map(x => ({ x, e }));
    }).sort((a, b) => a.x - b.x || a.e.box.width - b.e.box.width || a.e.selector.localeCompare(b.e.selector));
    const clusters: typeof points[] = [];
    for (const point of points) {
      const last = clusters.at(-1);
      // Bound the entire cluster span: no chaining many small deviations into one rail.
      if (last && point.x - last[0]!.x <= tolerance) last.push(point); else clusters.push([point]);
    }
    for (const cluster of clusters) {
      const independent: typeof points = [];
      // Descendants are more specific than an enclosing full-width wrapper.
      for (const p of [...cluster].sort((a, b) => parents(b.e).size - parents(a.e).size || a.e.selector.localeCompare(b.e.selector))) {
        if (independent.some(q => q.e.selector === p.e.selector || parents(p.e).has(q.e.selector) || parents(q.e).has(p.e.selector) || Math.abs(q.e.box.y - p.e.box.y) < 8)) continue;
        independent.push(p);
      }
      if (independent.length < 3) continue;
      const xs = independent.map(p => p.x).sort((a, b) => a - b);
      result.push({ kind, x: Math.round(xs[Math.floor(xs.length / 2)]! * 10) / 10, selectors: independent.map(p => p.e.selector) });
    }
  }
  // Avoid an unreadable forest of lines on long directory pages.
  return result.sort((a, b) => b.selectors.length - a.selectors.length || a.x - b.x || a.kind.localeCompare(b.kind)).slice(0, 18).sort((a, b) => a.x - b.x || a.kind.localeCompare(b.kind));
}

export function gridTracks(x: number, width: number, columns: number, gutter: number) {
  if (!Number.isInteger(columns) || columns < 1 || columns > 24 || !Number.isFinite(gutter) || gutter < 0 || gutter > 80) throw new Error('Columns must be 1..24; gutter must be 0..80px');
  const trackWidth = (width - (columns - 1) * gutter) / columns;
  if (trackWidth <= 0) throw new Error('The chosen gutters leave no room for columns');
  return Array.from({ length: columns }, (_, i) => ({ x: x + i * (trackWidth + gutter), width: trackWidth }));
}

export function referenceBox(s: Snapshot, findings: Finding[]): Box {
  const selectors = new Set(findings.filter(f => f.rule === 'shared-panel-width' || f.rule === 'shared-panel-axis').flatMap(f => f.evidence.filter(e => e.snapshot === `snapshots/${s.id}.json`).map(e => e.selector)));
  const panels = s.elements.filter(e => selectors.has(e.selector));
  const widest = panels.sort((a, b) => b.box.width - a.box.width)[0];
  if (widest) return { x: widest.box.x, y: 0, width: widest.box.width, height: s.screenshotHeight };
  const main = s.elements.filter(e => e.tag === 'main' || e.role === 'main').sort((a, b) => b.box.width - a.box.width)[0];
  if (main) {
    const left = px(main.styles.paddingLeft) + px(main.styles.borderLeftWidth), right = px(main.styles.paddingRight) + px(main.styles.borderRightWidth);
    if (main.box.width > left + right) return { x: main.box.x + left, y: 0, width: main.box.width - left - right, height: s.screenshotHeight };
  }
  return { x: 0, y: 0, width: s.viewport.width, height: s.screenshotHeight };
}

export function visibleEvidenceBox(s: Snapshot, selector: string, box: Box): Box | undefined {
  const bySelector = new Map(s.elements.map(e => [e.selector, e]));
  let left = Math.max(0, box.x), top = Math.max(0, box.y), right = Math.min(s.viewport.width, box.x + box.width), bottom = Math.min(s.screenshotHeight, box.y + box.height);
  let current = bySelector.get(selector); const seen = new Set<string>();
  while (current && !seen.has(current.selector) && seen.size < 40) {
    seen.add(current.selector); current = bySelector.get(current.parent);
    if (!current) break;
    if (['auto', 'scroll', 'hidden', 'clip'].includes(current.styles.overflowX ?? '')) { left = Math.max(left, current.box.x); right = Math.min(right, current.box.x + current.box.width); }
    if (['auto', 'scroll', 'hidden', 'clip'].includes(current.styles.overflowY ?? '')) { top = Math.max(top, current.box.y); bottom = Math.min(bottom, current.box.y + current.box.height); }
  }
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : undefined;
}

export function renderGuide(s: Snapshot, findings: Finding[], jpeg: Uint8Array, rails: Rail[], reference: Box, grid?: GuideOptions): string {
  const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const validBox = (b: Box) => [b.x, b.y, b.width, b.height].every(finite) && b.width >= 0 && b.height >= 0;
  if (![s.viewport.width, s.screenshotHeight].every(v => finite(v) && v > 0 && v <= 30000) || !validBox(reference) || s.elements.some(e => !validBox(e.box)) || rails.some(r => !finite(r.x)) || findings.some(f => f.evidence.some(e => e.box && !validBox(e.box)))) throw new Error('Invalid numeric geometry in guide input');
  const header = 140, width = s.viewport.width, height = s.screenshotHeight;
  const font = width < 600 ? 11 : 14;
  const title = grid ? `${grid.columns}-column reference` : 'Measured alignment guides';
  const lines = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height + header}" viewBox="0 0 ${width} ${height + header}" role="img" aria-label="${xml(title)}">`,
    `<title>${xml(title)} — ${xml(s.url)} — ${width}px</title>`,
    `<rect width="100%" height="100%" fill="#fff"/>`,
    `<text x="12" y="23" font-family="sans-serif" font-size="${font + 3}" font-weight="700">${xml(title)} · ${width}px</text>`,
    `<text x="12" y="44" font-family="sans-serif" font-size="${font}">${grid ? 'Hypothetical grid — not detected Bootstrap.' : 'Repeated coordinates; not proof of design intent.'}</text>`];
  if (grid) {
    lines.push(`<text x="12" y="65" font-family="monospace" font-size="${font}">Container x=${reference.x}, w=${reference.width}; gutter=${grid.gutter}px</text>`,
      `<text x="12" y="86" font-family="sans-serif" font-size="${font}">Reference bounds are inferred; review the intended container.</text>`);
  } else {
    const labels = { edge: 'Outer edges', center: 'Centers', content: 'Content edges' };
    for (const [i, kind] of (['edge', 'center', 'content'] as const).entries()) {
      const xs = rails.filter(r => r.kind === kind).map(r => r.x).join(', ') || 'none with 3 independent matches';
      lines.push(`<text x="12" y="${65 + i * 19}" font-family="monospace" font-size="${font}" fill="${colors[kind]}">${labels[kind]}: ${xml(xs)}</text>`);
    }
    lines.push(`<text x="12" y="125" font-family="sans-serif" font-size="${font}" fill="#b42318">Red boxes / dashed column lines: review candidates.</text>`);
  }
  lines.push(`<image x="0" y="${header}" width="${width}" height="${height}" href="data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}"/>`, `<svg x="0" y="${header}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" overflow="hidden">`);
  if (grid) {
    for (const [i, t] of gridTracks(reference.x, reference.width, grid.columns, grid.gutter).entries()) {
      lines.push(`<rect x="${t.x}" y="0" width="${t.width}" height="${height}" fill="#d97706" fill-opacity="0.1" stroke="#9a5600" stroke-opacity="0.55" stroke-width="1"/>`, `<text x="${t.x + 3}" y="16" font-family="monospace" font-size="10" fill="#7c3900">${i + 1}</text>`);
    }
  } else {
    for (const r of rails) lines.push(`<line x1="${r.x}" y1="0" x2="${r.x}" y2="${height}" stroke="${colors[r.kind]}" stroke-width="1.5" ${r.kind === 'center' ? 'stroke-dasharray="8 5"' : r.kind === 'content' ? 'stroke-dasharray="3 4"' : ''}><title>${xml(`${r.kind} x=${r.x}px; ${r.selectors.length} independent elements`)}</title></line>`);
    // Pairwise column candidates need only two independent sections, so they are
    // distinct from the repeated (three-vote) inferred rails above.
    for (const f of findings.filter(f => f.rule === 'section-column-alignment')) {
      const pair = f.evidence.filter(e => e.snapshot === `snapshots/${s.id}.json` && e.box);
      if (pair.length !== 2) continue;
      const boxes = pair.map(e => visibleEvidenceBox(s, e.selector, e.box!));
      if (boxes.some(b => !b)) continue;
      const top = Math.max(0, Math.min(...boxes.map(b => b!.y)));
      const bottom = Math.min(height, Math.max(...boxes.map(b => b!.y + b!.height)));
      for (const e of pair) {
        const x = Number(e.actual.match(/column-left=(-?[\d.]+)/)?.[1]);
        if (!Number.isFinite(x) || x < 0 || x > width) continue;
        lines.push(`<line data-column-finding="${xml(f.id)}" x1="${x}" y1="${top}" x2="${x}" y2="${bottom}" stroke="#b42318" stroke-width="2" stroke-dasharray="10 5"><title>${xml(`${f.id}: measured right-column edge x=${x}px; review both sections, neither is a baseline`)}</title></line>`);
      }
    }
    const boxes = new Map<string, { box: Box; ids: Set<string> }>();
    for (const f of findings.filter(f => ['Alignment', 'Layout consistency', 'Spacing', 'Form layout'].includes(f.category) || f.rule === 'control-height-consistency')) for (const e of f.evidence) {
      if (e.snapshot !== `snapshots/${s.id}.json` || !e.box || e.actual.startsWith('Matching reference') || e.box.y >= height) continue;
      const visible = visibleEvidenceBox(s, e.selector, e.box);
      if (!visible) continue;
      const item = boxes.get(e.selector) ?? { box: visible, ids: new Set() }; item.ids.add(f.id); boxes.set(e.selector, item);
    }
    for (const [selector, { box: b, ids }] of boxes) lines.push(`<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" fill="none" stroke="#b42318" stroke-width="2" stroke-dasharray="6 4"><title>${xml(`${selector}: ${[...ids].join(', ')}`)}</title></rect>`);
  }
  lines.push('</svg></svg>'); return lines.join('\n');
}

export async function writeGuides(report: AuditReport, output: string, options: GuideOptions = { columns: 0, gutter: 24 }): Promise<GuideArtifact[]> {
  if (!Number.isInteger(options.columns) || options.columns < 0 || options.columns > 24 || !Number.isFinite(options.gutter) || options.gutter < 0 || options.gutter > 80) throw new Error('Columns must be 0..24; gutter must be 0..80px');
  const plans = report.snapshots.map(s => {
    if (!/^[a-z0-9-]+$/.test(s.id) || !/^screenshots\/[a-z0-9-]+\.jpg$/.test(s.screenshot)) throw new Error('Invalid snapshot artifact path');
    const reference = referenceBox(s, report.findings);
    if (options.columns) gridTracks(reference.x, reference.width, options.columns, options.gutter);
    return { s, reference, rails: inferRails(s, report.config.alignmentTolerance) };
  });
  await mkdir(path.join(output, 'guides'));
  const artifacts: GuideArtifact[] = [];
  for (const { s, reference, rails } of plans) {
    const jpeg = await readFile(path.join(output, s.screenshot));
    const overlay = `guides/${s.id}.svg`, columns = options.columns ? `guides/${s.id}-columns.svg` : undefined;
    await writeFile(path.join(output, overlay), renderGuide(s, report.findings, jpeg, rails, reference));
    if (columns) await writeFile(path.join(output, columns), renderGuide(s, report.findings, jpeg, rails, reference, options));
    artifacts.push({ snapshotId: s.id, overlay, columns, rails, reference });
  }
  await writeFile(path.join(output, 'guides', 'index.json'), JSON.stringify(artifacts, null, 2));
  await writeFile(path.join(output, 'GUIDES.md'), ['# Alignment guides', '',
    'Open an SVG in a browser to zoom without losing line precision. The original screenshot is embedded; no network access is needed. Green = repeated outer edges, blue dashed = centers, purple dotted = content edges. Red boxes refer to layout review candidates in REPORT.md; hover a box in the SVG to see selector/finding IDs.', '',
    'Lines require at least three independent elements at the same coordinate within the configured tolerance. Nested wrappers do not count as separate votes. They show observed alignment, not a detected framework or proof that every item must align. Up to 18 strongest guides are shown. Coordinates remain in original CSS pixels; the visual legend adds 140px above the image.', '',
    'Dashed red lines join the two measured right-column starts in a section-column-alignment finding. They span the compared sections and expose internal rail shifts; they do not prescribe either coordinate as correct. Hover for the coordinate and finding ID.', '',
    'Optional column overlays are hypothetical reference grids. Bounds use the widest panel in a width/axis finding, otherwise the main content box, otherwise the viewport. They do not establish that the page uses Bootstrap or a 12-column system. No off-grid finding is emitted from a hypothetical grid.', '',
    'Red boxes are clipped to observed scroll/overflow ancestor bounds and the screenshot extent. They mark evidence regions, not necessarily defective individual elements: a finding may include baseline peers. Existing overlays, sticky content and complex CSS clipping still need visual interpretation.', '',
    '| Capture | Measured guides | Optional column reference |', '| --- | --- | --- |',
    ...artifacts.map(a => `| ${a.snapshotId} | [Open overlay](${a.overlay}) | ${a.columns ? `[Open columns](${a.columns})` : 'Not requested'} |`), '',
    'Exact guide coordinates and supporting selectors: [guides/index.json](guides/index.json). Source measurements and findings: [report.json](report.json).', ''].join('\n'));
  return artifacts;
}
