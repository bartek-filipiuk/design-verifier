import type { Config, ElementData, Evidence, Finding, Snapshot } from './types.js';

type Emit = (key: string, finding: Omit<Finding, 'id' | 'evidence'>, evidence: Evidence[]) => void;
type Split = { frame: ElementData; left: ElementData; right: ElementData; section: ElementData; main: ElementData };
const px = (v?: string) => Number.parseFloat(v ?? '') || 0;
const end = (e: ElementData) => e.box.x + e.box.width;
const unsafe = (e: ElementData) => e.positioned || e.scrollContainer ||
  (!!e.styles.transform && e.styles.transform !== 'none') || e.styles.direction === 'rtl';
const transparent = (color?: string) => !color || color === 'transparent' || /^rgba\(.*,\s*0\)$/.test(color);
const surface = (e: ElementData) => ['Top', 'Right', 'Bottom', 'Left'].every(side => px(e.styles[`border${side}Width`]) > 0) ||
  (px(e.styles.borderRadius) > 0 && !transparent(e.styles.backgroundColor));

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
      // A card (an article, or a surface repeated beside siblings of its kind) splits media from text inside itself;
      // that split is not a column of the section. A single panel wrapping a section's columns still counts.
      const card = (e: ElementData) => e.tag === 'article' || (surface(e) && (children.get(e.parent) ?? []).some(x => x !== e && x.family === e.family));
      if (!section || section.box.width < main.box.width * 0.6 || path.slice(0, path.indexOf(section)).some(card)) continue;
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

// Inline <svg> is not an HTMLElement and is never collected; it arrives as ElementData.graphic on its parent.
const MEDIA_OR_CONTROL = new Set(['img', 'picture', 'video', 'iframe', 'canvas', 'form', 'input', 'select', 'textarea', 'button']);

/**
 * A side-by-side split where one column holds only a heading and the other runs far longer leaves a
 * large empty block beside the content. Heading-left is a legitimate editorial pattern, so this is a
 * P3 review candidate that reports the empty area, not a verdict.
 */
export function analyzeHeadingOnlyColumns(snapshots: Snapshot[], config: Config, emit: Emit) {
  const tolerance = config.alignmentTolerance;
  for (const s of snapshots) {
    const bySelector = new Map(s.elements.map(e => [e.selector, e]));
    const kids = new Map<string, ElementData[]>();
    for (const e of s.elements) { const list = kids.get(e.parent) ?? []; list.push(e); kids.set(e.parent, list); }
    const descendants = (e: ElementData) => {
      const out: ElementData[] = [], stack = [...(kids.get(e.selector) ?? [])];
      while (stack.length && out.length < 2000) { const c = stack.pop()!; out.push(c); stack.push(...(kids.get(c.selector) ?? [])); }
      return out;
    };
    const ancestors = (e: ElementData) => {
      const path: ElementData[] = []; const seen = new Set<string>(); let current: ElementData | undefined = e;
      while (current && path.length < 40 && !seen.has(current.selector)) { path.push(current); seen.add(current.selector); current = bySelector.get(current.parent); }
      return path;
    };
    const contentBottom = (column: ElementData, inside: ElementData[]) => {
      let bottom = -1;
      for (const c of [column, ...inside]) {
        if (c.positioned) continue;
        for (const r of c.textRects) bottom = Math.max(bottom, r.y + r.height);
        if (c !== column && MEDIA_OR_CONTROL.has(c.tag)) bottom = Math.max(bottom, c.box.y + c.box.height);
      }
      return bottom < 0 ? column.box.y + column.box.height : bottom;
    };
    for (const frame of s.elements) {
      if (!['grid', 'flex'].includes(frame.styles.display ?? '') || frame.box.height < 240 || unsafe(frame)) continue;
      if (frame.styles.display === 'flex' && !['row', ''].includes(frame.styles.flexDirection ?? '')) continue;
      // A heading centred beside its sibling is a deliberate composition (feature, hero), not a leftover column.
      if (['center', 'safe center'].includes(frame.styles.alignItems ?? '')) continue;
      if (!ancestors(frame).some(e => e.tag === 'main' || e.role === 'main')) continue;
      const columns = (kids.get(frame.selector) ?? []).filter(e => !e.positioned).sort((a, b) => a.box.x - b.box.x);
      if (columns.length !== 2) continue;
      const [left, right] = columns as [ElementData, ElementData];
      if (end(left) > right.box.x + tolerance || columns.some(c => c.box.width < frame.box.width * 0.22 || c.styles.position === 'sticky')) continue;
      const inside = columns.map(descendants);
      const heights = columns.map((c, i) => contentBottom(c, inside[i]!) - c.box.y);
      const short = heights[0]! <= heights[1]! ? 0 : 1, tall = 1 - short;
      const column = columns[short]!, all = [column, ...inside[short]!];
      const text = all.filter(e => e.textRects.length > 0);
      const headingOnly = text.length > 0 && text.every(e => ancestors(e).some(a => /^h[1-4]$/.test(a.tag))) &&
        !all.some(e => e.graphic || (e !== column && (MEDIA_OR_CONTROL.has(e.tag) || e.interactive || e.styles.position === 'sticky')));
      // The sibling must be running copy, not one picture: count its text-bearing elements.
      const siblingText = [columns[tall]!, ...inside[tall]!].filter(e => e.textRects.length > 0).length;
      const empty = heights[tall]! - heights[short]!;
      if (!headingOnly || siblingText < 3 || heights[short]! > heights[tall]! * 0.4 || empty < 200) continue;
      const heading = text[0]!;
      emit(`${s.requestedUrl}:${frame.selector}`, {
        rule: 'heading-only-column', title: 'A heading sits alone in a column beside much longer content', severity: 'P3', confidence: 'medium', category: 'Layout balance',
        explanation: `One column of a side-by-side section holds only the heading, so ${Math.round(empty)} px of its height stays empty while the other column continues. Readers see a large blank block next to the content. Heading-left can be a deliberate editorial layout (often with a sticky heading); review before changing.`,
        recommendation: 'Put the heading above the content and let the content use one column (with a readable max-width), or make the heading column carry something (a sticky heading, an image, a summary). Keep the change consistent across similar sections.',
        acceptance: 'No column of the section is more than about 200 px of empty space beside its sibling, or the heading-left layout is a reviewed, deliberate choice.',
      }, [
        { url: s.url, viewport: `${s.viewport.name} (${s.viewport.width}×${s.viewport.height})`, selector: heading.selector, box: heading.box, screenshot: s.screenshot, snapshot: `snapshots/${s.id}.json`, actual: `heading-only column: content-height=${Math.round(heights[short]!)}px; sibling content-height=${Math.round(heights[tall]!)}px; empty=${Math.round(empty)}px; empty-width=${Math.round(column.box.width)}px; layout=${frame.selector}`, expected: 'Heading above the content, or a column that carries content beside the sibling' },
      ]);
    }
  }
}
