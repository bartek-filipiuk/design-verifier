import type { Config, ElementData, Evidence, Finding, Snapshot } from './types.js';

type Emit = (key: string, finding: Omit<Finding, 'id' | 'evidence'>, evidence: Evidence[]) => void;
type Split = { frame: ElementData; left: ElementData; right: ElementData; section: ElementData; main: ElementData };
const px = (v?: string) => Number.parseFloat(v ?? '') || 0;
const end = (e: ElementData) => e.box.x + e.box.width;
const unsafe = (e: ElementData) => e.positioned || e.scrollContainer ||
  (!!e.styles.transform && e.styles.transform !== 'none') || e.styles.direction === 'rtl';

/** Compare structural columns, not individual cards, glyphs or hypothetical grid tracks. */
export function analyzeSectionColumns(snapshots: Snapshot[], config: Config, emit: Emit) {
  const tolerance = config.alignmentTolerance;
  for (const s of snapshots) {
    const bySelector = new Map(s.elements.map(e => [e.selector, e]));
    const children = new Map<string, ElementData[]>();
    const paths = new Map<string, ElementData[]>();
    for (const e of s.elements) {
      const list = children.get(e.parent) ?? []; list.push(e); children.set(e.parent, list);
    }
    const ancestors = (e: ElementData) => {
      let path = paths.get(e.selector);
      if (!path) {
        path = []; const seen = new Set<string>(); let current: ElementData | undefined = e;
        while (current && path.length < 40 && !seen.has(current.selector)) {
          path.push(current); seen.add(current.selector); current = bySelector.get(current.parent);
        }
        paths.set(e.selector, path);
      }
      return path;
    };
    const candidates: Split[] = [];
    for (const frame of s.elements) {
      if (!['grid', 'flex'].includes(frame.styles.display ?? '') || frame.box.height < 160 || unsafe(frame)) continue;
      if (frame.styles.display === 'flex' && !['row', ''].includes(frame.styles.flexDirection ?? '')) continue;
      const path = ancestors(frame), main = path.find(e => e.tag === 'main' || e.role === 'main');
      if (!main || path.some(unsafe) || frame.box.width < main.box.width * 0.6) continue;
      const section = path.slice(0, path.indexOf(main)).reverse().find(e => e.tag === 'section' || e.role === 'region');
      if (!section || section.box.width < main.box.width * 0.6) continue;
      const columns = (children.get(frame.selector) ?? []).filter(e => !e.positioned).sort((a, b) => a.box.x - b.box.x);
      if (columns.length !== 2) continue;
      const [left, right] = columns as [ElementData, ElementData];
      if (columns.some(e => unsafe(e) || e.box.width < frame.box.width * 0.22 || e.box.height < 80 ||
        ['aside', 'nav'].includes(e.tag) || ['complementary', 'navigation'].includes(e.role))) continue;
      const innerLeft = frame.box.x + px(frame.styles.paddingLeft) + px(frame.styles.borderLeftWidth);
      const innerRight = end(frame) - px(frame.styles.paddingRight) - px(frame.styles.borderRightWidth);
      const gap = right.box.x - end(left);
      const overlap = Math.min(left.box.y + left.box.height, right.box.y + right.box.height) - Math.max(left.box.y, right.box.y);
      if (Math.abs(left.box.x - innerLeft) > tolerance || Math.abs(end(right) - innerRight) > tolerance ||
        gap < -tolerance || gap > frame.box.width * 0.18 || overlap < Math.min(left.box.height, right.box.height) * 0.5) continue;
      if (candidates.length < 128) candidates.push({ frame, left, right, section, main });
    }
    // One outermost split per independent section. Ambiguous multiple layouts do not vote.
    const splits = candidates.filter(a => !candidates.some(b => b !== a && b.section === a.section && ancestors(a.frame).includes(b.frame)))
      .filter((a, _, all) => all.filter(b => b.section === a.section).length === 1)
      .sort((a, b) => a.section.box.y - b.section.box.y);
    for (let i = 1; i < splits.length; i++) {
      const a = splits[i - 1]!, b = splits[i]!;
      // Adjacent eligible sections only: no quadratic all-page matching or transitive clustering.
      if (a.main !== b.main || a.section.box.y + a.section.box.height > b.section.box.y + tolerance ||
        Math.abs(a.left.box.x - b.left.box.x) > tolerance || Math.abs(end(a.right) - end(b.right)) > tolerance) continue;
      const delta = b.right.box.x - a.right.box.x;
      if (Math.abs(delta) <= tolerance) continue;
      const evidence = [a, b].map((split): Evidence => ({
        url: s.url, viewport: `${s.viewport.name} (${s.viewport.width}×${s.viewport.height})`,
        selector: split.right.selector, box: split.right.box, screenshot: s.screenshot, snapshot: `snapshots/${s.id}.json`,
        actual: `Review candidate: column-left=${split.right.box.x.toFixed(1)}px; pair-delta=${delta.toFixed(1)}px; left-column-width=${split.left.box.width.toFixed(1)}px; gutter=${(split.right.box.x - end(split.left)).toFixed(1)}px; outer-left=${split.left.box.x.toFixed(1)}px; outer-right=${end(split.right).toFixed(1)}px; section=${split.section.selector}; layout=${split.frame.selector}`,
        expected: `If these sections share a column system, right-column starts differ by at most ${tolerance}px. Neither section is an automatic baseline.`,
      }));
      emit(`${s.requestedUrl}:${a.frame.selector}|${b.frame.selector}`, {
        rule: 'section-column-alignment', title: 'Internal column edges shift between sections', severity: 'P2', confidence: 'medium', category: 'Alignment',
        explanation: 'Two independent two-column sections share their outer content edges, but the right columns start at different horizontal positions. Different column proportions or gutters can break vertical alignment even when every outer container is aligned. This is a review candidate, not proof of a defect or a detected 12-column framework.',
        recommendation: 'Compare both sections in the screenshot. If they should share a vertical rail, use a shared column template and gutter (or explicit spans on a common grid). Adjust both column wrappers together, including images and copy; do not nudge headings alone. Preserve and document intentional ratio variants. Neither section is automatically correct.',
        acceptance: `Equivalent internal column edges match within ${tolerance}px at each side-by-side breakpoint, or an intentional ratio variant is explicitly reviewed. Preserve single-column mobile flow.`,
      }, evidence);
    }
  }
}
