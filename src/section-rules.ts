import type { Config, ElementData, Evidence, Finding, Snapshot } from './types.js';

type Emit = (key: string, finding: Omit<Finding, 'id' | 'evidence'>, evidence: Evidence[]) => void;
interface Anchor { heading: ElementData; section: ElementData; main: ElementData; frame: ElementData; path: ElementData[]; left: number }
const px = (value?: string) => Number.parseFloat(value ?? '') || 0;
const edge = (e: ElementData) => e.box.x + px(e.styles.paddingLeft) + px(e.styles.borderLeftWidth);
const right = (e: ElementData) => e.box.x + e.box.width;
const transformed = (e: ElementData) => !!e.styles.transform && e.styles.transform !== 'none';

/** One leading heading per independent section, not one vote per nested wrapper/card. */
function anchors(snapshot: Snapshot, tolerance: number): Anchor[] {
  const bySelector = new Map(snapshot.elements.map(e => [e.selector, e]));
  const sections = new Map<string, { heading: ElementData; section: ElementData; main: ElementData; path: ElementData[] }[]>();
  for (const heading of snapshot.elements) {
    if (!['h1', 'h2'].includes(heading.tag) || !heading.text.trim() || heading.box.width < 80) continue;
    const path: ElementData[] = []; const seen = new Set<string>();
    let current: ElementData | undefined = heading;
    while (current && !seen.has(current.selector) && path.length < 32) {
      seen.add(current.selector); path.push(current);
      if (current.tag === 'main' || current.role === 'main') break;
      current = bySelector.get(current.parent);
    }
    const main = path.at(-1)!;
    if (main.tag !== 'main' && main.role !== 'main') continue;
    // The outermost semantic section belongs to the page. Nested articles/regions do not vote again.
    const section = path.slice(1, -1).reverse().find(e => e.tag === 'section' || e.role === 'region');
    if (!section || section.box.width < main.box.width * 0.6 || section.box.height < 60) continue;
    const local = path.slice(0, path.indexOf(section));
    const group = sections.get(section.selector) ?? [];
    group.push({ heading, section, main, path: local }); sections.set(section.selector, group);
  }
  const result: Anchor[] = [];
  for (const group of sections.values()) {
    // A grid of card headings with no section heading has no unambiguous leading anchor.
    const depth = Math.min(...group.map(a => a.path.length));
    const leaders = group.filter(a => a.path.length === depth);
    if (leaders.length !== 1) continue;
    const a = leaders[0]!, h = a.heading;
    if ([...a.path, a.section, a.main].some(e => e.positioned || e.scrollContainer || transformed(e))) continue;
    if (h.styles.direction === 'rtl' || ['center', 'right', 'end'].includes(h.styles.textAlign ?? '')) continue;
    // A centred narrow prose wrapper or a boxed callout has a different content role.
    if (a.path.slice(1).some(e => e.tag === 'article' || e.tag === 'aside' || e.role === 'dialog' ||
      e.box.width < a.section.box.width * 0.9 && (
        px(e.styles.marginLeft) > tolerance && px(e.styles.marginRight) > tolerance ||
        ['borderLeftWidth', 'borderRightWidth', 'borderTopWidth', 'borderBottomWidth'].some(p => px(e.styles[p]) > 0)
      ))) continue;
    // Choose the outer content container, preserving deliberate normal/wide container roles.
    const frame = [...a.path.slice(1)].reverse().find(e => e.box.width >= a.section.box.width * 0.6) ?? a.section;
    const left = edge(h);
    // Exclude headings in a right-hand/media column, not legitimate left-column headings.
    if (left < frame.box.x - tolerance || left - frame.box.x > frame.box.width * 0.2 || right(h) > right(frame) + tolerance) continue;
    result.push({ ...a, frame, left });
  }
  return result.sort((a, b) => a.section.box.y - b.section.box.y).slice(0, 128);
}

/** Compares text starts inside full-width sections, even when every outer section edge is equal. */
export function analyzeSectionContent(snapshots: Snapshot[], config: Config, emit: Emit) {
  const tolerance = config.alignmentTolerance;
  for (const s of snapshots) {
    const groups: Anchor[][] = [];
    for (const anchor of anchors(s, tolerance)) {
      const group = groups.slice(-32).find(g => g.length < 32 && g.every(peer =>
        peer.main.selector === anchor.main.selector &&
        Math.abs(peer.frame.box.x - anchor.frame.box.x) <= tolerance &&
        Math.abs(right(peer.frame) - right(anchor.frame)) <= tolerance &&
        Math.min(peer.section.box.y + peer.section.box.height, anchor.section.box.y + anchor.section.box.height) - Math.max(peer.section.box.y, anchor.section.box.y) <= tolerance
      ));
      if (group) group.push(anchor); else groups.push([anchor]);
    }
    for (const group of groups) {
      if (group.length < 3) continue;
      // A bounded-span majority cluster; a chain of small offsets cannot manufacture a rail.
      const sorted = [...group].sort((a, b) => a.left - b.left);
      const clusters = sorted.map(a => sorted.filter(b => b.left >= a.left && b.left - a.left <= tolerance)).sort((a, b) => b.length - a.length);
      const peers = clusters[0]!;
      if (peers.length < 2 || peers.length < Math.ceil(group.length * 0.6)) continue;
      const rail = peers.reduce((sum, a) => sum + a.left, 0) / peers.length;
      const outliers = group.filter(a => Math.abs(a.left - rail) > tolerance);
      if (!outliers.length) continue;
      emit(`${s.requestedUrl}:${group.map(a => a.heading.selector).sort().join('|')}`, {
        rule: 'section-content-alignment', title: 'Section headings do not share the same content edge', severity: 'P2', confidence: 'medium', category: 'Alignment',
        explanation: 'At least three independent sections use equivalent outer content containers. Most leading, left-aligned headings share one text-start edge, while a minority is inset differently inside nested wrappers. Equal section backgrounds or outer boxes do not prove that their text aligns. Intentional callouts still require review.',
        recommendation: 'Compare the heading and copy wrappers with the reference sections. Inspect cumulative container padding, nested wrapper padding and margins; correct the shared content container if these roles should align. Do not patch the heading alone, flatten a split layout or force normal/wide variants to match.',
        acceptance: `Leading text edges in equivalent sections differ by at most ${tolerance}px; preserve documented intentional insets and confirm adjacent responsive widths.`,
      }, [...outliers, ...peers].map(a => ({
        url: s.url, viewport: `${s.viewport.name} (${s.viewport.width}×${s.viewport.height})`, selector: a.heading.selector,
        box: a.heading.box, screenshot: s.screenshot, snapshot: `snapshots/${s.id}.json`,
        actual: `${Math.abs(a.left - rail) > tolerance ? 'Mismatch' : 'Reference'}: heading-left=${a.left.toFixed(1)}px; reference-left=${rail.toFixed(1)}px; delta=${(a.left - rail).toFixed(1)}px; heading=${JSON.stringify(a.heading.text)}; outer-container-left=${a.frame.box.x}px; padding chain: ${a.path.filter(e => px(e.styles.paddingLeft) > 0).map(e => `${e.selector} padding-left=${e.styles.paddingLeft}`).join(' | ') || 'no positive inner padding'}`,
        expected: `Shared leading text edge x=${rail.toFixed(1)}px ±${tolerance}px, unless this section has a documented intentional inset`,
      })));
    }
  }
}
