import { createHash } from 'node:crypto';
import type { Config, ElementData, Evidence, Finding, Snapshot } from './types.js';
import { analyzeLayout } from './layout-rules.js';
import { analyzeSectionContent } from './section-rules.js';
import { analyzeHeadingOnlyColumns, analyzeSectionColumns } from './column-rules.js';
import { analyzeHeadingLineHeight, analyzeSqueezedText, analyzeTextMeasure } from './text-rules.js';
import { analyzePeerColumns } from './peer-rules.js';

const px = (v: string | undefined) => Number.parseFloat(v ?? '0') || 0;
const near = (a: number, b: number, tolerance = 2) => Math.abs(a - b) <= tolerance;
function mode(values: string[]) {
  const counts = new Map<string, number>(); for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0];
}
function evidence(s: Snapshot, e: Pick<ElementData, 'selector' | 'box'> | undefined, actual: string, expected: string): Evidence {
  return { url: s.url, viewport: `${s.viewport.name} (${s.viewport.width}×${s.viewport.height})`, selector: e?.selector ?? 'html', box: e?.box, screenshot: s.screenshot, snapshot: `snapshots/${s.id}.json`, actual, expected };
}
type RuleInfo = Omit<Finding, 'id' | 'evidence'>;
export function analyze(snapshots: Snapshot[], config: Config): Finding[] {
  const findings = new Map<string, Finding>();
  const add = (key: string, info: RuleInfo, ev: Evidence[]) => {
    if (config.disabledRules.includes(info.rule)) return;
    const group = `${info.rule}:${key}`, existing = findings.get(group);
    if (existing) existing.evidence.push(...ev);
    else findings.set(group, { ...info, id: `DV-${createHash('sha1').update(group).digest('hex').slice(0, 8)}`, evidence: ev });
  };
  for (const s of snapshots) {
    const elements = s.elements, bySelector = new Map(elements.map(e => [e.selector, e]));
    const children = new Map<string, ElementData[]>();
    for (const e of elements) { const group = children.get(e.parent) ?? []; group.push(e); children.set(e.parent, group); }
    const offscreen = s.offscreen ?? [], cut = offscreen.filter(o => o.cause !== 'scroll' && o.content !== 'none').slice(0, 8);
    // overflow-x hidden/clip on html or body leaves scrollWidth wide although nothing scrolls: the cut-off finding names it.
    if (s.documentWidth > s.viewport.width + config.alignmentTolerance && s.viewportScrollsX !== false) {
      const offenders = elements.filter(e => !e.scrollContainer && !e.positioned && (e.box.x + e.box.width > s.viewport.width + config.alignmentTolerance || e.box.x < -config.alignmentTolerance));
      // Favor outer causes instead of reporting every overflowing descendant.
      let roots: Pick<ElementData, 'selector' | 'box'>[] = offenders.filter(e => !offenders.some(p => p.selector === e.parent)).slice(0, 8);
      // Positioned culprits (a decorative blob, a fixed-width overlay) are named instead of `html`.
      if (!roots.length) roots = offscreen.filter(o => o.cause === 'scroll').slice(0, 8);
      add('document', { rule: 'horizontal-overflow', title: 'Content makes the page wider than the viewport', severity: 'P1', confidence: 'high', category: 'Responsive layout', explanation: 'The document has measurable horizontal overflow, which can hide content or cause sideways scrolling.', recommendation: 'Inspect the listed container widths, min-width, grid tracks and flex children. Prefer min-width: 0, max-width: 100%, wrapping and responsive tracks where appropriate. Preserve intentional local scrollers.', acceptance: 'At each affected width, document.scrollWidth <= innerWidth + 4 and all content remains reachable.' }, (roots.length ? roots : [undefined]).map(e => evidence(s, e, `document=${s.documentWidth}px, viewport=${s.viewport.width}px${e ? `; right edge=${Math.round(e.box.x + e.box.width)}px` : ''}`, 'No document-level horizontal overflow')));
    }
    // Same id on purpose: content cut off by overflow hidden/clip (html/body included) or by the edge of a
    // fixed bar is as broken as a sideways scroll, but document.scrollWidth no longer shows it.
    if (cut.length) add('cut-off', { rule: 'horizontal-overflow', title: 'Content is cut off at the edge of the screen', severity: 'P1', confidence: 'high', category: 'Responsive layout', explanation: 'Text, controls or images reach past the edge of the viewport and are hidden there: an overflow hidden/clip ancestor (often overflow-x: hidden on html, body or a page wrapper) cuts them off, or they sit in a position: fixed bar wider than the screen. The page does not scroll sideways, so the content cannot be reached at all. Moving tracks (marquees, transformed carousels, off-canvas menus), overflow auto/scroll areas, aria-hidden and purely decorative boxes are not reported.', recommendation: 'Fix the listed element, not the clipping: let it wrap or shrink (flex-wrap, min-width: 0, max-width: 100%), give long code or tables their own overflow-x: auto, or collapse the bar into a menu at this width. Do not rely on overflow-x: hidden to hide the overflow.', acceptance: 'At each affected width, every listed element fits between 0 and the viewport width, or sits in an overflow auto/scroll area; no content is hidden past the edge.' }, cut.map(o => evidence(s, o, `Cut off: ${o.box.x < 0 ? `left edge=${Math.round(o.box.x)}px` : `right edge=${Math.round(o.box.x + o.box.width)}px`}, viewport=${s.viewport.width}px; ${o.cause === 'fixed' ? 'position: fixed, cut by the viewport' : `clipped by ${o.clippedBy} (overflow-x: hidden or clip)`}; content=${o.content}; text=${JSON.stringify(o.text)}`, 'Content fits the viewport or scrolls in its own overflow auto/scroll area')));
    for (const e of elements) {
      if ((e.clippedX || e.clippedY) && e.textRects.length > 0 && !e.positioned && !['input', 'textarea', 'select'].includes(e.tag)) {
        add(e.family, { rule: 'clipped-text', title: 'Text may be cut off by an overflow boundary', severity: 'P2', confidence: 'medium', category: 'Content fit', explanation: 'Text-bearing content exceeds a hidden/clip boundary without a detected ellipsis or line clamp. Verify against the screenshot before changing intentional cropping.', recommendation: 'Remove unnecessary fixed height, allow wrapping, or adjust the container padding/line-height. Retain truncation only when it is intentional and the full content is available.', acceptance: 'Full text is readable at all sampled widths and at increased text size; any intentional truncation is documented.' }, [evidence(s, e, `clipped axes: ${e.clippedX ? 'horizontal ' : ''}${e.clippedY ? 'vertical' : ''}`, 'Text fits its content boundary or has intentional, accessible truncation')]);
      }
      if (e.brokenImage) add(e.family, { rule: 'broken-image', title: 'An image failed to render', severity: 'P2', confidence: 'high', category: 'Asset integrity', explanation: 'The browser completed the image request but reports zero intrinsic width.', recommendation: 'Check the source URL, response and fallback. Preserve the intended image aspect ratio when a fallback appears.', acceptance: 'The image has naturalWidth > 0 or a deliberate accessible fallback.' }, [evidence(s, e, 'complete=true; naturalWidth=0', 'Successfully decoded image')]);
      const target = e.targetBox ?? e.box;
      if (s.viewport.width <= 800 && e.interactive && !e.inline && !e.scrollContainer && (target.width < config.minTouchTarget - 1 || target.height < config.minTouchTarget - 1) && e.box.x >= 0 && e.box.x < s.viewport.width) {
        add(`${e.region}:${e.family}`, { rule: 'touch-target-comfort', title: 'Compact controls need a touch-size review', severity: 'P3', confidence: 'medium', category: 'Interaction geometry', explanation: `A non-inline control is smaller than the configured ${config.minTouchTarget}px comfort target. Associated checkbox/radio labels are considered. This is a design recommendation, not an automatic WCAG failure; minimum-target exceptions are evaluated separately by axe.`, recommendation: 'Increase the clickable padding or minimum size where space permits; preserve inline text flow and avoid overlapping hit areas.', acceptance: `Affected standalone controls reach ${config.minTouchTarget}×${config.minTouchTarget}px, or a documented intentional exception is verified.` }, [evidence(s, e, `Clickable box=${target.width}×${target.height}px; text=${JSON.stringify(e.text)}`, `Comfort target ${config.minTouchTarget}×${config.minTouchTarget}px`)]);
      }
      if (e.tag === 'button' && e.styles.textAlign === 'center' && e.textRects.length === 1 && !children.has(e.selector) && !e.positioned) {
        const text = e.textRects[0]!;
        const left = e.box.x + px(e.styles.paddingLeft) + px(e.styles.borderLeftWidth), right = e.box.x + e.box.width - px(e.styles.paddingRight) - px(e.styles.borderRightWidth);
        const delta = Math.abs(text.x + text.width / 2 - (left + right) / 2);
        if (delta > config.alignmentTolerance && text.width < right - left) add(e.family, { rule: 'control-text-centering', title: 'Centered button text is offset inside the content box', severity: 'P2', confidence: 'medium', category: 'Alignment', explanation: 'The button declares centered text, but its direct text bounding box is offset. Icon-bearing controls are excluded.', recommendation: 'Inspect text-indent, transforms, flex distribution and pseudo-elements. Center the visible label within the intended content area.', acceptance: `Direct label midpoint is within ${config.alignmentTolerance}px of the intended content midpoint.` }, [evidence(s, e, `Horizontal center delta ${delta.toFixed(1)}px`, `Delta <= ${config.alignmentTolerance}px`)]);
      }
    }
    for (const [parent, siblings] of children) {
      const p = bySelector.get(parent);
      if (!p) continue;
      if (p.styles.display === 'flex' && p.styles.alignItems === 'center' && p.styles.flexDirection === 'row') {
        const controls = siblings.map(e => e.interactive ? e : e.tag === 'details' ? children.get(e.selector)?.find(c => c.tag === 'summary') : undefined)
          .filter((e): e is ElementData => !!e && !e.positioned);
        const labels = controls.map(e => {
          const text = [...e.textRects, ...(children.get(e.selector) ?? []).flatMap(c => c.textRects)];
          return { e, text };
        }).filter(g => g.text.length === 1);
        if (labels.length >= 2 && labels.length <= 12) {
          const centers = labels.map(g => g.e.box.y + g.e.box.height / 2);
          const textCenters = labels.map(g => g.text[0]!.y + g.text[0]!.height / 2);
          const delta = Math.max(...textCenters) - Math.min(...textCenters);
          if (Math.max(...centers) - Math.min(...centers) <= config.alignmentTolerance && delta > config.alignmentTolerance) add(p.family, {
            rule: 'control-label-alignment', title: 'Centered toolbar controls have uneven label positions', severity: 'P2', confidence: 'medium', category: 'Alignment',
            explanation: 'Control boxes share a vertical midpoint in a centered flex row, but their single-line text labels do not. Review font metrics and inner alignment; native summary controls often keep text at the top of a taller hit area.',
            recommendation: 'Align each control’s visible label within its hit area. For summary, inspect display, line-height and block padding; preserve the native disclosure marker and keyboard behavior.',
            acceptance: `Visible label midpoints in the same toolbar row differ by at most ${config.alignmentTolerance}px, preserving at least the existing clickable area.`,
          }, labels.map((g, i) => evidence(s, g.e, `Control center y=${centers[i]!.toFixed(1)}px; label center y=${textCenters[i]!.toFixed(1)}px; row label delta=${delta.toFixed(1)}px`, `Label midpoint delta <= ${config.alignmentTolerance}px`)));
        }
      }
      const textSiblings = siblings.filter(e => !e.positioned && (!e.styles.transform || e.styles.transform === 'none') && e.textRects.length > 0);
      if (textSiblings.length <= 80) for (let i = 0; i < textSiblings.length; i++) for (let j = i + 1; j < textSiblings.length; j++) {
        const a = textSiblings[i]!, b = textSiblings[j]!;
        const intersects = a.textRects.some(ar => b.textRects.some(br => Math.min(ar.x + ar.width, br.x + br.width) - Math.max(ar.x, br.x) > 3 && Math.min(ar.y + ar.height, br.y + br.height) - Math.max(ar.y, br.y) > 3));
        if (intersects) add(`${p.family}:${a.family}:${b.family}`, { rule: 'text-overlap', title: 'Sibling text boxes overlap', severity: 'P2', confidence: 'medium', category: 'Content fit', explanation: 'Direct text rectangles in separate non-positioned, untransformed sibling elements intersect by more than 3px on both axes.', recommendation: 'Inspect negative margins, grid placement and constrained line-height/height. Separate text without hiding content; verify any deliberate typographic overlap.', acceptance: 'Distinct readable labels do not intersect at the affected viewport or adjacent breakpoint widths.' }, [evidence(s, a, `Text intersects sibling ${b.selector}`, 'No unintended text overlap'), evidence(s, b, `Text intersects sibling ${a.selector}`, 'No unintended text overlap')]);
      }
      const groups = new Map<string, ElementData[]>();
      for (const e of siblings) {
        if (e.positioned || e.inline || e.scrollContainer || e.box.width < 30 || e.box.height < 20) continue;
        const key = e.family; const group = groups.get(key) ?? []; group.push(e); groups.set(key, group);
      }
      for (const [family, group] of groups) {
        if (group.length < 3) continue;
        for (const property of ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontSize', 'borderRadius', 'rowGap'] as const) {
          // Heading separators commonly omit padding on the first section.
          if (/^h[1-6]$/.test(group[0]!.tag) && property !== 'fontSize') continue;
          const dominant = mode(group.map(e => e.styles[property] ?? ''))!;
          if (dominant[1] < Math.ceil(group.length * 0.66)) continue;
          const outliers = group.filter(e => e.styles[property] !== dominant[0] && Math.abs(px(e.styles[property]) - px(dominant[0])) > (property === 'fontSize' ? 1 : config.alignmentTolerance));
          if (!outliers.length) continue;
          const baseline = group.find(e => e.styles[property] === dominant[0])!;
          add(`${p.family}:${family}:${property}`, { rule: 'repeated-style-drift', title: `Repeated siblings use inconsistent ${property}`, severity: 'P2', confidence: 'medium', category: 'Component consistency', explanation: 'At least two thirds of siblings with identical tag/classes share one value, while a minority deviates. Active, promoted or selected variants can be intentional.', recommendation: `Compare the outlier with the included baseline. If both have the same role and state, use the same component token for ${property}; otherwise define and document the variant.`, acceptance: `Equivalent siblings share ${property}; intentional state/variant differences are explicitly preserved.` }, [evidence(s, baseline, `Baseline: ${property}=${dominant[0]} (${dominant[1]}/${group.length} siblings)`, 'Reference sibling'), ...outliers.map(e => evidence(s, e, `${property}=${e.styles[property]}`, `Dominant peer value: ${dominant[0]}`))]);
        }
        if (['grid', 'flex'].includes(p.styles.display ?? '') && !['center', 'end', 'flex-end', 'baseline'].includes(p.styles.alignItems ?? '') && p.styles.flexDirection !== 'column') {
          const ordered = [...group].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
          const rows: ElementData[][] = [];
          for (const e of ordered) { let row = rows.find(row => Math.abs(row[0]!.box.y - e.box.y) < Math.min(e.box.height / 2, 40)); if (!row) { row = []; rows.push(row); } row.push(e); }
          for (const row of rows.filter(r => r.length >= 3)) {
            const top = mode(row.map(e => String(Math.round(e.box.y / 2) * 2)))!;
            if (top[1] < 2) continue;
            const outliers = row.filter(e => Math.abs(e.box.y - Number(top[0])) > config.alignmentTolerance);
            if (outliers.length) add(`${p.family}:${family}`, { rule: 'repeated-row-alignment', title: 'Repeated items in one row have uneven top edges', severity: 'P2', confidence: 'medium', category: 'Alignment', explanation: 'Similar siblings occupy the same row, but some top edges differ from the repeated baseline; centered/baseline layouts and positioned content are excluded.', recommendation: 'Inspect per-item margins, align-self and transforms. Align equivalent card/control wrappers using the parent grid/flex container.', acceptance: `Equivalent row items align within ${config.alignmentTolerance}px, unless a deliberate variant is documented.` }, row.map(e => evidence(s, e, `top=${e.box.y}px`, `Dominant top=${top[0]}px`)));
          }
        }
        // Equal-size repeated stacks: a local outlier among >=3 gaps is meaningful; no imposed 4/8px scale.
        const vertical = [...group].sort((a, b) => a.box.y - b.box.y);
        if (vertical.length >= 4 && vertical.every(e => near(e.box.x, vertical[0]!.box.x, config.alignmentTolerance) && near(e.box.width, vertical[0]!.box.width, 4))) {
          const gaps = vertical.slice(1).map((e, i) => ({ e, previous: vertical[i]!, gap: Math.round(e.box.y - (vertical[i]!.box.y + vertical[i]!.box.height)) }))
            .filter(g => siblings.indexOf(g.e) === siblings.indexOf(g.previous) + 1);
          if (gaps.length < 3) continue;
          const dominant = mode(gaps.map(g => String(g.gap)))!;
          if (Number(dominant[0]) >= 0 && dominant[1] >= 2 && dominant[1] >= gaps.length * 0.6) {
            const outliers = gaps.filter(g => g.gap >= 0 && Math.abs(g.gap - Number(dominant[0])) > config.alignmentTolerance);
            if (outliers.length) add(`${s.requestedUrl}:${p.family}:${family}`, { rule: 'spacing-rhythm', title: 'A repeated vertical stack has an outlier gap', severity: 'P2', confidence: 'medium', category: 'Spacing', explanation: 'Identically styled siblings with aligned edges mostly repeat one gap, with a larger or smaller exception. Section grouping can explain intentional differences.', recommendation: 'Inspect sibling margins and parent gap. Use a shared spacing token for equivalent items; keep meaningful group boundaries.', acceptance: `Equivalent stack gaps match within ${config.alignmentTolerance}px, or the group boundary is documented.` }, gaps.map(g => evidence(s, g.e, `Gap before element=${g.gap}px`, `Dominant gap=${dominant[0]}px`)));
          }
        }
      }
      if (p.tag === 'main' || p.role === 'main') {
        const sections = siblings.filter(e => !e.positioned && !e.inline && e.box.width > p.box.width * 0.5 && e.box.height > 30);
        if (sections.length >= 3) {
          const edge = mode(sections.map(e => String(Math.round(e.box.x / 2) * 2)))!;
          const outliers = sections.filter(e => Math.abs(e.box.x - Number(edge[0])) > config.alignmentTolerance && Math.abs(e.box.x - Number(edge[0])) < 64 && e.box.width <= p.box.width);
          if (edge[1] >= 2 && edge[1] >= sections.length * 0.6 && outliers.length) add(p.family, { rule: 'section-edge-alignment', title: 'A main section deviates from the shared left edge', severity: 'P2', confidence: 'medium', category: 'Alignment', explanation: 'Most large direct children of main share an edge; one or more sections are inset differently. This is a review candidate, not proof that asymmetric layouts are incorrect.', recommendation: 'Compare section container padding and max-width. Align equivalent sections to the shared content rail while retaining intentionally inset callouts.', acceptance: `Equivalent section edges match within ${config.alignmentTolerance}px; intentional inset sections remain distinct.` }, sections.map(e => evidence(s, e, `left=${e.box.x}px; width=${e.box.width}px`, `Dominant left edge=${edge[0]}px`)));
        }
      }
    }
    for (const violation of s.axe) {
      add(violation.id, { rule: `a11y-${violation.id}`, title: violation.help, severity: ['critical', 'serious'].includes(violation.impact ?? '') ? 'P1' : 'P2', confidence: 'high', category: 'Accessibility', explanation: `axe-core reported this failure on rendered content. Rule reference: ${violation.helpUrl}. Evaluate context before implementation; automated checks are not a full accessibility audit.`, recommendation: violation.id === 'color-contrast' ? 'Adjust the foreground/background token pair while preserving brand hierarchy; inspect the measured pair in the evidence.' : 'Apply the rule-specific fix described in each evidence item. Preserve visible labels, semantic roles and existing behavior.', acceptance: `The axe ${violation.id} check passes at affected widths and the fix is checked visually and with keyboard navigation.` }, violation.nodes.map(n => ({ ...evidence(s, bySelector.get(n.selector), n.summary, `Pass axe rule ${violation.id}`), selector: n.selector, box: n.box })));
    }
  }
  // Same label + classes + region is a conservative identity for shared site chrome.
  const shared = new Map<string, { s: Snapshot; e: ElementData }[]>();
  for (const s of snapshots) for (const e of s.elements) {
    if (!['header', 'nav', 'footer', 'aside'].includes(e.region) || !e.interactive || e.text.length > 60 || !e.text || !e.classes) continue;
    const key = `${s.viewport.name}:${e.region}:${e.family}:${e.text}`;
    const group = shared.get(key) ?? []; if (!group.some(g => g.s.url === s.url)) group.push({ s, e }); shared.set(key, group);
  }
  for (const [key, group] of shared) {
    if (group.length < 3) continue;
    for (const prop of ['fontSize', 'fontFamily', 'fontWeight', 'paddingTop', 'paddingBottom', 'borderRadius']) {
      const dominant = mode(group.map(g => g.e.styles[prop] ?? ''))!;
      if (dominant[1] < 2 || dominant[1] < group.length * 0.6) continue;
      const outliers = group.filter(g => g.e.styles[prop] !== dominant[0]);
      if (!outliers.length) continue;
      add(`${key}:${prop}`, { rule: 'cross-page-style-drift', title: `A shared navigation element changes ${prop} between pages`, severity: 'P2', confidence: 'medium', category: 'Cross-page consistency', explanation: 'The same visible label, tag, classes and landmark region has inconsistent computed styling at the same viewport. Current-page states may explain intentional differences.', recommendation: `Locate the shared component for ${JSON.stringify(group[0]!.e.text)} and compare page-specific style overrides. Consolidate ${prop} when the variation is unintentional.`, acceptance: `Equivalent shared navigation states use the same ${prop} across pages, with documented active-state exceptions.` }, group.map(g => evidence(g.s, g.e, `${prop}=${g.e.styles[prop]}`, `Dominant value=${dominant[0]}`)));
    }
  }
  analyzeLayout(snapshots, config, add);
  analyzeSectionContent(snapshots, config, add);
  analyzeSectionColumns(snapshots, config, add);
  analyzeTextMeasure(snapshots, config, add);
  analyzeSqueezedText(snapshots, config, add);
  analyzeHeadingLineHeight(snapshots, config, add);
  analyzePeerColumns(snapshots, config, add);
  analyzeHeadingOnlyColumns(snapshots, config, add);
  return [...findings.values()].sort((a, b) => a.severity.localeCompare(b.severity) || a.rule.localeCompare(b.rule) || a.id.localeCompare(b.id));
}

export function inventory(snapshots: Snapshot[]) {
  const result: Record<string, { value: string; count: number }[]> = {};
  for (const property of ['fontFamily', 'fontSize', 'lineHeight', 'borderRadius', 'paddingTop', 'paddingLeft', 'rowGap', 'color', 'backgroundColor']) {
    const counts = new Map<string, number>();
    for (const s of snapshots) for (const e of s.elements) {
      if (['fontFamily', 'fontSize', 'lineHeight', 'color'].includes(property) && !e.textRects.length) continue;
      const value = e.styles[property]; if (!value || ['0px', 'normal', 'rgba(0, 0, 0, 0)'].includes(value)) continue;
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    result[property] = [...counts].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count }));
  }
  return result;
}
