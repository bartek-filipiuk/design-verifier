import type { Config, ElementData, Evidence, Finding, Snapshot } from './types.js';

type Emit = (key: string, finding: Omit<Finding, 'id' | 'evidence'>, evidence: Evidence[]) => void;
const MEDIA = new Set(['img', 'video', 'picture', 'iframe', 'canvas']);
/** The media an item shows: itself, or the single media child of a picture/a/figure wrapper (an inline <img> in <picture> leaves the picture box short). */
function mediaOf(e: ElementData, kids: Map<string, ElementData[]>, depth = 0): ElementData | undefined {
  if (MEDIA.has(e.tag) && e.tag !== 'picture' && e.box.height >= 64) return e;
  const children = (kids.get(e.selector) ?? []).filter(c => !c.positioned);
  if (depth >= 3 || !['picture', 'a', 'figure', 'div', 'span'].includes(e.tag)) return undefined;
  const media = children.filter(c => MEDIA.has(c.tag) || ['picture', 'a', 'figure'].includes(c.tag));
  if (media.length !== 1 || children.filter(c => c.textRects.length > 0).length > 0 && e.tag !== 'figure') return undefined;
  return mediaOf(media[0]!, kids, depth + 1);
}
const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
const px = (v?: string) => Number.parseFloat(v ?? '') || 0;
/** A last child that reads as a card footer: an action, a <footer>, or a block set off by a rule or background. */
const footerLike = (e: ElementData, kids: Map<string, ElementData[]>) => e.interactive || e.tag === 'footer' ||
  (kids.get(e.selector) ?? []).some(c => c.interactive) || px(e.styles.borderTopWidth) > 0 ||
  (!!e.styles.backgroundColor && e.styles.backgroundColor !== 'rgba(0, 0, 0, 0)');

/**
 * Compares items across sibling columns of one row (cards, before/after frames), which
 * repeated-row-alignment cannot see because it only compares siblings of one parent.
 * Columns qualify only when they share top and height, so content of different length does not fire.
 */
export function analyzePeerColumns(snapshots: Snapshot[], config: Config, emit: Emit) {
  const tolerance = config.alignmentTolerance;
  for (const s of snapshots) {
    const bySelector = new Map(s.elements.map(e => [e.selector, e]));
    const kids = new Map<string, ElementData[]>();
    for (const e of s.elements) { const list = kids.get(e.parent) ?? []; list.push(e); kids.set(e.parent, list); }
    const evidence = (e: ElementData, actual: string, expected: string): Evidence => ({
      url: s.url, viewport: `${s.viewport.name} (${s.viewport.width}×${s.viewport.height})`, selector: e.selector, box: e.box,
      screenshot: s.screenshot, snapshot: `snapshots/${s.id}.json`, actual, expected,
    });
    for (const [parent, siblings] of kids) {
      const p = bySelector.get(parent);
      if (!p || p.positioned || !['grid', 'flex'].includes(p.styles.display ?? '') || (p.styles.flexDirection ?? '').startsWith('column')) continue;
      const families = new Map<string, ElementData[]>();
      for (const e of siblings) {
        if (e.positioned || e.box.width < 120 || e.box.height < 120) continue;
        const group = families.get(e.family) ?? []; group.push(e); families.set(e.family, group);
      }
      for (const group of families.values()) {
        const rows: ElementData[][] = [];
        for (const e of group) {
          let row = rows.find(r => Math.abs(r[0]!.box.y - e.box.y) <= tolerance && Math.abs(r[0]!.box.height - e.box.height) <= tolerance);
          if (!row) { row = []; rows.push(row); } row.push(e);
        }
        for (const row of rows.filter(r => r.length >= 2).map(r => r.sort((a, b) => a.box.x - b.box.x))) {
          const columns = row.map(c => (kids.get(c.selector) ?? []).filter(e => !e.positioned).sort((a, b) => a.box.y - b.box.y));
          if (columns.some(c => c.length < 2)) continue;
          const depth = Math.min(...columns.map(c => c.length));
          let mediaOffset = false;
          for (let i = 0; i < depth; i++) {
            const resolved = columns.map(c => mediaOf(c[i]!, kids));
            if (resolved.some(e => !e)) continue;
            const items = resolved as ElementData[];
            if (spread(items.map(e => e.box.height)) > tolerance) continue;
            const delta = spread(items.map(e => e.box.y));
            if (delta <= tolerance) continue;
            mediaOffset = true;
            emit(`${s.requestedUrl}:${p.selector}:media:${i}`, {
              rule: 'peer-column-alignment', title: 'Matching media in side-by-side columns start at different heights', severity: 'P2', confidence: 'medium', category: 'Alignment',
              explanation: 'Sibling columns share their top edge and height, and hold media of equal height at the same position, but the media start at different heights. Usually a label or text above one of them wraps to more lines. Before/after comparisons and card grids read as misaligned.',
              recommendation: 'Make the content above the media take the same height in every column: a shared grid row (grid-template-rows: subgrid), a min-height on the label, or shorter text that does not wrap. Do not nudge one image with a margin.',
              acceptance: `Equivalent media tops match within ${tolerance}px at every side-by-side viewport.`,
            }, items.map((e, k) => evidence(e, `media-top=${e.box.y}px; height=${e.box.height}px; column=${row[k]!.selector}; pair-delta=${delta.toFixed(1)}px`, `Media tops match within ${tolerance}px`)));
          }
          // A media offset already explains everything below it; one cause, one finding.
          const lasts = columns.map(c => c[c.length - 1]!);
          if (mediaOffset || new Set(lasts.map(e => e.family)).size !== 1 || spread(lasts.map(e => e.box.height)) > tolerance || !lasts.every(e => footerLike(e, kids))) continue;
          const bottoms = lasts.map(e => e.box.y + e.box.height), delta = spread(bottoms);
          if (delta <= tolerance) continue;
          emit(`${s.requestedUrl}:${p.selector}:footer`, {
            rule: 'peer-column-alignment', title: 'Card footers in one row end at different heights', severity: 'P3', confidence: 'medium', category: 'Alignment',
            explanation: 'Equal-height sibling columns end with the same kind of footer (an action, a ruled or filled block), but the footers sit at different heights because the content above them differs in length.',
            recommendation: 'Push the footer to the bottom of each column (display: flex; flex-direction: column on the column and margin-top: auto on the footer), or use a shared grid row.',
            acceptance: `Footer bottoms in the row match within ${tolerance}px.`,
          }, lasts.map((e, k) => evidence(e, `footer-bottom=${bottoms[k]!.toFixed(1)}px; column=${row[k]!.selector}; pair-delta=${delta.toFixed(1)}px`, `Footer bottoms match within ${tolerance}px`)));
        }
      }
    }
  }
}
