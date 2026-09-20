import type { Box, Config, ElementData, Evidence, Finding, Snapshot } from './types.js';

type Emit = (key: string, info: Omit<Finding, 'id' | 'evidence'>, evidence: Evidence[]) => void;
type Group = { snapshot: Snapshot; elements: ElementData[] };
const px = (value?: string) => Number.parseFloat(value ?? '') || 0;
const right = (b: Box) => b.x + b.width;
const center = (b: Box) => b.x + b.width / 2;
const range = (values: number[]) => Math.max(...values) - Math.min(...values);
const contentLeft = (e: ElementData) => e.box.x + px(e.styles.borderLeftWidth) + px(e.styles.paddingLeft);
const transformed = (e: ElementData) => !!e.styles.transform && e.styles.transform !== 'none';

function dominant(values: number[], tolerance: number) {
  // Match actual values rather than rounding across an arbitrary bucket boundary.
  return values.map(value => ({ value, count: values.filter(v => Math.abs(v - value) <= tolerance).length }))
    .sort((a, b) => b.count - a.count || a.value - b.value)[0]!;
}

function index(snapshot: Snapshot) {
  const bySelector = new Map(snapshot.elements.map(e => [e.selector, e]));
  const paths = new Map<string, string[]>();
  const ancestry = (e: ElementData) => {
    let cached = paths.get(e.selector);
    if (!cached) {
      cached = []; let current: ElementData | undefined = e;
      const seen = new Set<string>();
      while (current && cached.length < 40 && !seen.has(current.selector)) {
        seen.add(current.selector); cached.push(current.selector); current = bySelector.get(current.parent);
      }
      paths.set(e.selector, cached);
    }
    return cached;
  };
  return { bySelector, ancestry };
}

function opaque(value?: string) {
  if (!value || value === 'transparent') return false;
  const alpha = value.match(/^rgba\((?:[^,]+,){3}\s*([\d.]+)\s*\)$/)?.[1] ?? value.match(/\/\s*([\d.]+)%?\s*\)$/)?.[1];
  return alpha === undefined || Number(alpha) > 0;
}

function surfaceGroups(s: Snapshot): ElementData[][] {
  const { bySelector, ancestry } = index(s);
  const minWidth = Math.min(320, s.viewport.width * 0.45);
  const interactiveParents = new Set(s.elements.filter(e => e.interactive).map(e => e.parent));
  const eligible = s.elements.filter(e => {
    if (!['div', 'section', 'article', 'form'].includes(e.tag) || e.inline || e.positioned || e.scrollContainer || transformed(e)) return false;
    if (e.box.width < minWidth || e.box.height < 60 || e.box.x < 0 || right(e.box) > s.viewport.width + 4) return false;
    if (!e.text && !interactiveParents.has(e.selector)) return false;
    if (['nav', 'aside', 'footer'].includes(e.region)) return false;
    const parent = bySelector.get(e.parent);
    const ownBackground = opaque(e.styles.backgroundColor) && e.styles.backgroundColor !== parent?.styles.backgroundColor;
    const border = ['borderTopWidth', 'borderLeftWidth', 'borderRightWidth', 'borderBottomWidth'].some(p => px(e.styles[p]) > 0);
    const padding = px(e.styles.paddingLeft) + px(e.styles.paddingRight);
    // Visible panel surfaces, not every nested layout wrapper, heading or input.
    return (ownBackground || border) && padding >= 16 && (px(e.styles.borderRadius) > 0 || border);
  });
  const surfaces: ElementData[] = [];
  for (const e of eligible) {
    if (ancestry(e).slice(1).some(a => surfaces.some(p => p.selector === a))) continue;
    surfaces.push(e);
  }
  const comparable = (a: ElementData, b: ElementData) => {
    const min = Math.min(a.box.width, b.box.width), max = Math.max(a.box.width, b.box.width);
    if (min / max < 0.72 || Math.abs(center(a.box) - center(b.box)) > Math.min(96, max * 0.15)) return false;
    if (Math.abs(a.box.y - b.box.y) < Math.min(a.box.height, b.box.height) * 0.6) return false;
    // Same visual column, not two side-by-side cards or a full-width banner and sidebar.
    if ((Math.min(right(a.box), right(b.box)) - Math.max(a.box.x, b.box.x)) / min < 0.85) return false;
    const pa = ancestry(a), pb = new Set(ancestry(b));
    const common = pa.find(p => pb.has(p));
    return !!common && common !== 'body' && common !== 'html' && common !== a.selector && common !== b.selector;
  };
  // Bounded neighbor search; no all-DOM pairwise comparison. Sorted groups also
  // prevent transitive drift from joining unrelated distant columns.
  const groups: ElementData[][] = [];
  for (const e of surfaces.sort((a, b) => a.box.y - b.box.y || a.selector.localeCompare(b.selector))) {
    const group = groups.slice(-32).find(g => g.length < 24 && g.every(p => comparable(p, e)));
    if (group) group.push(e); else groups.push([e]);
  }
  return groups.filter(g => g.length >= 3);
}

function panelEvidence(s: Snapshot, elements: ElementData[], metric: (e: ElementData) => number, tolerance: number, expected: string): Evidence[] {
  const spread = range(elements.map(metric));
  return elements.map(e => ({
    url: s.url, viewport: `${s.viewport.name} (${s.viewport.width}×${s.viewport.height})`,
    selector: e.selector, box: e.box, screenshot: s.screenshot, snapshot: `snapshots/${s.id}.json`,
    actual: `${spread > tolerance ? 'Mismatch' : 'Matching reference'}: width=${e.box.width}px; left=${e.box.x}px; right=${right(e.box).toFixed(1)}px; center=${center(e.box).toFixed(1)}px; content-left=${contentLeft(e).toFixed(1)}px; group spread=${spread.toFixed(1)}px${e.styles.maxWidth ? `; CSS max-width=${e.styles.maxWidth}` : ''}`,
    expected,
  }));
}

export function analyzeLayout(snapshots: Snapshot[], config: Config, emit: Emit) {
  const tolerance = config.alignmentTolerance;
  const observations = new Map<string, Group[]>();
  for (const snapshot of snapshots) for (const elements of surfaceGroups(snapshot)) {
    const key = `${snapshot.requestedUrl}:${elements.map(e => e.selector).sort().join('|')}`;
    const group = observations.get(key) ?? [];
    group.push({ snapshot, elements }); observations.set(key, group);
  }
  for (const [key, groups] of observations) {
    const checks = [
      {
        rule: 'shared-panel-width', title: 'Related panels use different widths', category: 'Layout consistency',
        metric: (e: ElementData) => e.box.width,
        eligible: (elements: ElementData[]) => {
          const edges = [elements.map(e => e.box.x), elements.map(e => right(e.box)), elements.map(e => center(e.box))];
          return edges.some(values => dominant(values, tolerance).count >= Math.max(2, Math.ceil(elements.length * 0.6)));
        },
        explanation: 'At least three separate visual panels occupy the same column with a repeated edge or center, but their widths differ. They can have different classes and different parents. The report includes matching sampled widths as references; content-specific variants can still be intentional.',
        recommendation: 'Check the listed widths and CSS max-width constraints. Give equivalent panels a shared responsive container/token. Choose the intended width from the product layout; the majority is evidence, not an instruction to shrink the wider panel. Preserve deliberately narrower conversation bubbles.',
        acceptance: `Equivalent panel widths and their intended edges match within ${tolerance}px at every affected viewport. Preserve any documented intentional variants.`,
      },
      {
        rule: 'shared-panel-axis', title: 'Equal-width panels drift from the shared horizontal axis', category: 'Alignment',
        metric: (e: ElementData) => center(e.box),
        eligible: (elements: ElementData[]) => range(elements.map(e => e.box.width)) <= tolerance,
        explanation: 'At least three similar-width panel surfaces occupy the same column; a minority is shifted horizontally relative to the repeated center. Sidebar columns, transformed and positioned surfaces are excluded.',
        recommendation: 'Compare parent gutters, margins and container centering. Align equivalent panels to the intended local content column, not blindly to the entire viewport.',
        acceptance: `Equivalent panel centers differ by at most ${tolerance}px without changing deliberate layout asymmetry.`,
      },
      {
        rule: 'shared-panel-content-inset', title: 'Aligned panels use inconsistent left content insets', category: 'Spacing',
        metric: contentLeft,
        eligible: (elements: ElementData[]) => range(elements.map(e => e.box.x)) <= tolerance && elements.every(e => !['center', 'right', 'end'].includes(e.styles.textAlign ?? '') && e.styles.direction !== 'rtl'),
        explanation: 'Panels share an outer left edge but padding/borders place their inner content edges differently. This measures the content box, not the first visible glyph; icons, nested grids and deliberately different content roles need visual review.',
        recommendation: 'Compare padding-inline-start and border widths for equivalent panel roles. Use a shared inset token when text should share a rail; preserve intentional role-specific padding and never align the textarea alone to the outer panel.',
        acceptance: `Equivalent panel content-box left edges differ by at most ${tolerance}px, or their intentional inset variants are documented.`,
      },
    ];
    for (const check of checks) {
      const affected = groups.filter(g => {
        if (!check.eligible(g.elements)) return false;
        const values = g.elements.map(check.metric), baseline = dominant(values, tolerance);
        return baseline.count >= 2 && baseline.count >= Math.ceil(values.length * 0.6) && values.some(v => Math.abs(v - baseline.value) > tolerance);
      });
      if (!affected.length) continue;
      // Preserve both failing and matching widths without creating redundant
      // breakpoint findings. Never call a hidden/missing panel "fixed".
      const affectedNames = affected.map(g => `${g.snapshot.viewport.width}px`).join(', ');
      const matching = groups.filter(g => check.eligible(g.elements) && range(g.elements.map(check.metric)) <= tolerance);
      const referenceNames = matching.map(g => `${g.snapshot.viewport.width}px`).join(', ');
      const evidenceGroups = [...affected, ...matching];
      emit(key, {
        rule: check.rule, title: check.title, severity: check.rule === 'shared-panel-content-inset' ? 'P3' : 'P2', confidence: 'medium', category: check.category,
        explanation: `${check.explanation} Affected widths: ${affectedNames}.${referenceNames ? ` Matching references: ${referenceNames}.` : ''}`,
        recommendation: check.recommendation, acceptance: check.acceptance,
      }, evidenceGroups.flatMap(g => panelEvidence(g.snapshot, g.elements, check.metric, tolerance, check.acceptance)));
    }
  }

  for (const snapshot of snapshots) {
    const { bySelector, ancestry } = index(snapshot);
    const evidence = (e: ElementData, actual: string, expected: string): Evidence => ({ url: snapshot.url, viewport: `${snapshot.viewport.name} (${snapshot.viewport.width}×${snapshot.viewport.height})`, selector: e.selector, box: e.box, screenshot: snapshot.screenshot, snapshot: `snapshots/${snapshot.id}.json`, actual, expected });
    const controls = snapshot.elements.filter(e => ['button', 'input', 'select'].includes(e.tag) && e.interactive && !e.positioned && !e.scrollContainer && !transformed(e) && e.box.height >= 24 && e.box.width >= 60 && (e.tag !== 'button' || !!e.text) && !['checkbox', 'radio', 'range', 'color', 'file', 'image'].includes(e.inputType ?? ''));
    const rows = new Map<string, ElementData[]>(), fields = new Map<string, ElementData[]>();
    for (const e of controls) {
      const ancestors = ancestry(e).slice(1).map(p => bySelector.get(p)!).filter(Boolean);
      // Only a local row (at most two wrappers), not every control in the form.
      const row = ancestors.slice(0, 3).find(p => p.styles.display === 'flex' && p.styles.flexDirection === 'row' || p.styles.display === 'grid');
      if (row) { const group = rows.get(row.selector) ?? []; group.push(e); rows.set(row.selector, group); }
      if (!['input', 'select'].includes(e.tag)) continue;
      const form = ancestors.find(p => p.tag === 'form');
      if (!form) continue;
      const parent = bySelector.get(e.parent);
      // Equivalent field wrappers only; price/time groups and differently nested
      // composite inputs must not be forced to the width of a name/address field.
      const fieldKey = `${form.selector}:${parent?.family ?? e.parent}`;
      const group = fields.get(fieldKey) ?? []; group.push(e); fields.set(fieldKey, group);
    }
    for (const [key, group] of rows) {
      const visualRows: ElementData[][] = [];
      for (const e of group.slice(0, 120)) {
        const row = visualRows.find(r => r.every(p => Math.abs(p.box.y + p.box.height / 2 - e.box.y - e.box.height / 2) <= tolerance && Math.abs(px(p.styles.fontSize) - px(e.styles.fontSize)) <= 2));
        if (row) row.push(e); else visualRows.push([e]);
      }
      for (const row of visualRows) {
        if (row.length < 2 || range(row.map(e => e.box.height)) <= tolerance || row.some(e => e.textRects.length > 1)) continue;
        emit(`${snapshot.requestedUrl}:${key}`, { rule: 'control-height-consistency', title: 'Neighboring single-line controls have different heights', severity: 'P2', confidence: 'medium', category: 'Interaction geometry', explanation: 'Input/select/button controls in the same centered visual row have similar font sizes but different heights. Textareas, compact choice inputs and icon-only buttons are excluded.', recommendation: 'Align the intended control heights using shared min-height, line-height, padding and box-sizing tokens. Keep deliberate primary/secondary size variants when justified.', acceptance: `Equivalent controls in the row have height differences <=${tolerance}px and preserve legible text and target size.` }, row.map(e => evidence(e, `Height=${e.box.height}px; top=${e.box.y}px; font-size=${e.styles.fontSize}`, 'Consistent height for equivalent controls in this row')));
      }
    }
    for (const [key, group] of fields) {
      if (group.length < 3) continue;
      // Only vertical peers; horizontally divided controls are not width peers.
      const stacks: ElementData[][] = [];
      for (const e of group.slice(0, 120)) {
        const stack = stacks.find(g => g.every(p => Math.abs(p.box.x - e.box.x) <= tolerance && Math.abs(p.box.y - e.box.y) >= Math.min(p.box.height, e.box.height)));
        if (stack) stack.push(e); else stacks.push([e]);
      }
      for (const stack of stacks) {
        if (stack.length < 3) continue;
        const widths = stack.map(e => e.box.width), baseline = dominant(widths, tolerance);
        if (baseline.count < 2 || baseline.count < Math.ceil(stack.length * 0.6) || range(widths) <= tolerance || Math.min(...widths) / Math.max(...widths) < 0.72) continue;
        emit(`${snapshot.requestedUrl}:${key}`, { rule: 'form-field-width', title: 'Equivalent stacked form controls end at different right edges', severity: 'P2', confidence: 'medium', category: 'Form layout', explanation: 'Inputs/selects in the same form and matching wrapper family share a left edge; most have one width, while a minority differs. Compound rows and inherently compact input types are excluded.', recommendation: 'Inspect width, max-width, box-sizing and the wrapper padding. Use the same responsive width for equivalent fields; preserve intentionally short numeric or code inputs.', acceptance: `Equivalent stacked fields have left/right edges matching within ${tolerance}px, or the compact-field variant is documented.` }, stack.map(e => evidence(e, `Width=${e.box.width}px; left=${e.box.x}px; right=${right(e.box).toFixed(1)}px`, `Observed peer width=${baseline.value}px; review intended field variants`)));
      }
    }
  }
}
