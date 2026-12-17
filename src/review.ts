import { visibleEvidenceBox } from './guides.js';
import type { Box, Config, Finding, Snapshot } from './types.js';

export interface ReviewItem { number: number; selector: string; label: string; measurement: string; box?: Box }
export interface FindingReview {
  title: string; observation: string; action: string; check: string; reference: boolean;
  items: ReviewItem[];
}
export interface PreviewGeometry { crop: Box; markers: number[]; clipped: boolean }

// Also serialized into the offline browser client. Keep this function self-contained.
export function previewGeometry(items: ReviewItem[], width: number, height: number, focus = 0): PreviewGeometry | null {
  const finite = (b: Box) => [b.x, b.y, b.width, b.height].every(Number.isFinite) && b.width > 0 && b.height > 0;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const eligible = items.filter(i => i.box && finite(i.box));
  const anchor = items[focus]?.box;
  if (!anchor || !finite(anchor) || !eligible.length) return null;
  // Nearby peers retain context; distant occurrences are selectable separately.
  const peers = eligible.filter(i => Math.abs(i.box!.y - anchor.y) <= 480)
    .sort((a, b) => Number(b.number === items[focus]!.number) - Number(a.number === items[focus]!.number) || Math.abs(a.box!.y - anchor.y) - Math.abs(b.box!.y - anchor.y)).slice(0, 6);
  const left = Math.min(...peers.map(i => i.box!.x)), right = Math.max(...peers.map(i => i.box!.x + i.box!.width));
  const top = Math.min(...peers.map(i => i.box!.y)), bottom = Math.max(...peers.map(i => i.box!.y + i.box!.height));
  const cropWidth = Math.min(width, Math.max(280, right - left + 64));
  const cropHeight = Math.min(height, Math.max(120, Math.min(560, bottom - top + 64)));
  const x = Math.max(0, Math.min(width - cropWidth, left - (cropWidth - (right - left)) / 2));
  const y = Math.max(0, Math.min(height - cropHeight, bottom - top + 64 <= 560 ? top - 32 : anchor.y - 32));
  const markers = peers.filter(i => i.box!.x < x + cropWidth && i.box!.x + i.box!.width > x && i.box!.y < y + cropHeight && i.box!.y + i.box!.height > y).map(i => i.number);
  return { crop: { x, y, width: cropWidth, height: cropHeight }, markers, clipped: markers.length < eligible.length || peers.some(i => i.box!.y < y || i.box!.y + i.box!.height > y + cropHeight) };
}

export function buildReview(f: Finding, s: Snapshot, config: Config): FindingReview {
  const evidence = f.evidence.filter(e => e.snapshot === `snapshots/${s.id}.json`);
  const elements = new Map(s.elements.map(e => [e.selector, e]));
  const n = (value: number) => String(Math.round(value * 10) / 10);
  const numberFrom = (actual: string, key: string) => {
    const m = actual.match(new RegExp(`${key}=(-?[\\d.]+)`));
    return m ? Number(m[1]) : undefined;
  };
  const kind = f.rule === 'section-column-alignment' ? 'Column' : f.rule === 'section-content-alignment' ? 'Heading' : f.rule.startsWith('shared-panel') ? 'Panel' : ['form-field-width', 'control-height-consistency'].includes(f.rule) ? 'Control' : 'Element';
  const reference = evidence.length > 0 && evidence.every(e => e.actual.startsWith('Matching reference'));
  const items = evidence.map((e, i): ReviewItem => {
    const element = elements.get(e.selector);
    const label = element?.text.trim().replace(/\s+/g, ' ').slice(0, 70) || e.selector;
    let measurement = e.actual;
    if (f.rule === 'shared-panel-width' || f.rule === 'form-field-width') measurement = e.box ? `${n(e.box.width)} px wide` : e.actual;
    if (f.rule === 'control-height-consistency') measurement = e.box ? `${n(e.box.height)} px high` : e.actual;
    if (f.rule === 'shared-panel-axis' && e.box) measurement = `center at x=${n(e.box.x + e.box.width / 2)} px`;
    if (f.rule === 'section-content-alignment' && numberFrom(e.actual, 'heading-left') !== undefined && numberFrom(e.actual, 'delta') !== undefined) measurement = `text starts at x=${n(numberFrom(e.actual, 'heading-left')!)} px; offset ${n(numberFrom(e.actual, 'delta')!)} px from the shared edge`;
    if (f.rule === 'section-column-alignment' && numberFrom(e.actual, 'column-left') !== undefined) measurement = `right column starts at x=${n(numberFrom(e.actual, 'column-left')!)} px; gutter ${n(numberFrom(e.actual, 'gutter')!)} px`;
    const inset = numberFrom(e.actual, 'content-left');
    if (f.rule === 'shared-panel-content-inset' && inset !== undefined && e.box) measurement = `${n(inset - e.box.x)} px inset from left border`;
    const labelY = numberFrom(e.actual, 'label center y');
    if (f.rule === 'control-label-alignment' && labelY !== undefined) measurement = `text center at y=${n(labelY)} px`;
    const target = e.actual.match(/Clickable box=([\d.]+)×([\d.]+)px/);
    if (f.rule === 'touch-target-comfort' && target) measurement = `${target[1]} × ${target[2]} px clickable area`;
    const box = e.box ? visibleEvidenceBox(s, e.selector, f.rule === 'touch-target-comfort' ? element?.targetBox ?? e.box : e.box) : undefined;
    return { number: i + 1, selector: e.selector, label: `${kind} ${i + 1}: ${label}`, measurement, ...(box ? { box } : {}) };
  });
  const spread = (values: (number | undefined)[]) => { const xs = values.filter((v): v is number => v !== undefined && Number.isFinite(v)); return xs.length >= 2 ? n(Math.max(...xs) - Math.min(...xs)) : null; };
  const widths = spread(evidence.map(e => e.box?.width));
  const heights = spread(evidence.map(e => e.box?.height));
  const tolerance = `${config.alignmentTolerance} px`;
  const copy: Record<string, [string, string, string, string]> = {
    'shared-panel-width': ['These panels have different widths', `The widest and narrowest panels differ by ${widths ?? 'an unmeasured number of'} px. Their edges do not form one consistent content column.`, 'If these panels should line up, give them one shared container width. Choose the intended width before changing CSS.', `Equivalent panel widths and edges match within ${tolerance}; intentional variants stay intact.`],
    'shared-panel-axis': ['These panels are shifted sideways', `The panels have similar widths, but their horizontal centers differ by ${spread(evidence.map(e => e.box ? e.box.x + e.box.width / 2 : undefined)) ?? 'unknown'} px.`, 'Check parent margins and side padding. Align the panels to their shared content column.', `Panel centers match within ${tolerance}.`],
    'shared-panel-content-inset': ['Content starts at different positions inside these panels', `The outer left edges line up, but the inner content edges differ by ${spread(evidence.map(e => numberFrom(e.actual, 'content-left'))) ?? 'unknown'} px. This measures padding and border, not the first letter.`, 'Use consistent left padding for equivalent panel content. Check whether icons or intentional variants explain the difference.', `Equivalent inner content edges match within ${tolerance}.`],
    'control-height-consistency': ['Controls in the same row have different heights', `The tallest and shortest controls differ by ${heights ?? 'unknown'} px, so their top and bottom edges do not line up.`, 'Use the same height and vertical padding for controls that belong in this row.', `Control heights differ by no more than ${tolerance}, with readable labels.`],
    'form-field-width': ['One or more form fields end at a different position', `These stacked fields start at the same edge, but their widths differ by up to ${widths ?? 'unknown'} px.`, 'Make equivalent fields fill the same form column. Keep deliberately short fields only where the content calls for them.', `Equivalent field edges match within ${tolerance}.`],
    'control-label-alignment': ['These button labels are not on the same line', `The controls themselves are centered, but their text centers differ by ${spread(evidence.map(e => numberFrom(e.actual, 'label center y'))) ?? 'unknown'} px.`, 'Center the text vertically inside each control. Check line-height and top/bottom padding without shrinking the clickable area.', `Label centers in this row match within ${tolerance}.`],
    'touch-target-comfort': ['These controls may be difficult to tap', `The clickable area is smaller than the configured ${config.minTouchTarget} × ${config.minTouchTarget} px comfort target. This is a usability suggestion, not an automatic accessibility failure.`, 'Add clickable padding or a minimum size where space allows. Keep neighboring hit areas separate.', `Controls meet the comfort target, or the intentional exception has been reviewed.`],
    'horizontal-overflow': evidence.some(e => e.actual.startsWith('Cut off')) ? ['Content is cut off at the edge of the screen', 'Part of this content sits past the edge of the screen and is hidden there, so nobody can scroll to it. Often overflow-x: hidden on the page or a wrapper hides it, or a fixed bar is wider than the screen.', 'Make the listed element fit: let it wrap or shrink, give long code its own horizontal scroll, or collapse the bar into a menu. Do not hide the overflow with overflow-x: hidden.', 'All listed content fits inside the screen at this width.'] : ['The page extends beyond the screen', `The document is ${s.documentWidth} px wide in a ${s.viewport.width} px viewport. Content may need sideways scrolling.`, 'Find the container forcing extra width. Allow content to wrap and children to shrink; keep intentional carousels scrollable inside their own area.', 'The document fits the viewport and content remains reachable.'],
    'clipped-text': ['Some text may be cut off', 'The text extends outside a container that hides overflowing content. Check the crop to confirm that words are missing.', 'Remove an unnecessary fixed height or allow wrapping. Keep deliberate truncation only when full text is accessible.', 'Required text is readable at each affected width and when enlarged.'],
    'broken-image': ['This image did not load', 'The browser finished loading the image but could not decode visible image content.', 'Check the image URL and response, and provide a deliberate fallback.', 'The image or its accessible fallback is visible.'],
    'control-text-centering': ['The button text is shifted off center', 'This button requests centered text, but the visible label is horizontally offset inside its content area.', 'Check text indentation, padding and extra generated content. Center the visible label.', `The label center matches the intended center within ${tolerance}.`],
    'text-overlap': ['These text areas overlap', 'The measured text rectangles intersect. Check whether one label is drawn over another.', 'Give the text enough space or allow it to wrap. Check the layout at the affected width.', 'Both text areas are readable without unintended overlap.'],
    'repeated-row-alignment': ['Repeated items do not share a top edge', 'Comparable items in a row start at different vertical positions.', 'Check the row alignment and inconsistent top margins or padding.', 'Equivalent items align to the intended row edge.'],
    'section-column-alignment': ['The right columns start on different vertical lines', `The first right column starts at x=${numberFrom(evidence[0]?.actual ?? '', 'column-left') ?? 'unknown'} px; the next starts at x=${numberFrom(evidence[1]?.actual ?? '', 'column-left') ?? 'unknown'} px. That is a ${spread(evidence.map(e => numberFrom(e.actual, 'column-left'))) ?? 'unknown'} px shift, although the outer content edges align. Both measured lines appear in the alignment overlay.`, 'Choose whether these sections should share a column grid. If so, use the same column proportions and gutter for both wrappers, including images and text. Do not move the heading alone. Different ratios can be intentional; neither section is automatically the correct reference.', `Shared internal column edges match within ${tolerance}, or the different proportions are explicitly accepted. Check each side-by-side breakpoint and retain the stacked mobile layout.`],
    'section-content-alignment': ['This section’s heading starts off the shared text edge', `The heading “${elements.get(evidence.find(e => e.actual.startsWith('Mismatch'))?.selector ?? '')?.text ?? 'shown in the evidence'}” starts at x=${numberFrom(evidence.find(e => e.actual.startsWith('Mismatch'))?.actual ?? '', 'heading-left') ?? 'unknown'} px. The reference headings start at x=${numberFrom(evidence[0]?.actual ?? '', 'reference-left') ?? 'unknown'} px — a ${Math.abs(numberFrom(evidence.find(e => e.actual.startsWith('Mismatch'))?.actual ?? '', 'delta') ?? NaN)} px difference. The outer section boxes can still be aligned.`, 'Check the extra padding or margin on the inner content wrapper. Align the heading and its accompanying copy with the intended shared text edge; preserve deliberate columns and inset variants.', `Equivalent leading text edges match within ${tolerance}.`],
    'section-edge-alignment': ['A section starts off the shared content edge', 'One section differs from the left edge repeated by nearby sections.', 'Check the shared container, horizontal margin and side padding.', 'Equivalent sections follow the same intended content edge.'],
    'text-line-length': ['These lines are too long to read comfortably', `The widest measured line holds about ${numberFrom(evidence[0]?.actual ?? '', 'cpl') ?? 'unknown'} characters. Past about 90 characters the eye loses its place when it jumps back to the start of the next line.`, 'Give the paragraphs (or their column) a max-width of about 60–75 characters. Keep the wide layout for images and accordion rows; only the text needs the narrower measure.', 'Body text wraps at 90 characters per line or fewer at every affected width.'],
    'squeezed-text': ['The text column is too narrow', `Only about ${numberFrom(evidence[0]?.actual ?? '', 'words-per-line') ?? 'unknown'} words fit on a line here, so the text reads as a list of single words${(numberFrom(evidence[0]?.actual ?? '', 'broken-words') ?? 0) > 0 ? ' and some words are split in the middle' : ''}.`, 'Stack the columns at this width or give the text column a sensible minimum width. Do not shrink the font or hide the overflow.', 'The text keeps at least 2.5 words per line and no word is split across lines.'],
    'heading-line-height': f.severity === 'P2'
      ? ['This heading is set too tight for its accents', `Lines of the heading sit only ${evidence[0]?.actual.match(/^line-height ([\d.]+)/)?.[1] ?? 'unknown'}× the font size apart, so the marks above letters on a wrapped line (Ó, Ż, Ś) touch or overlap the line above.`, 'Raise line-height on the heading to 1.14–1.2 at the widths where it wraps. Do not use negative margins, overflow: hidden or a smaller font to hide it.', 'Lines of the wrapped heading sit at least 1.14× the font size apart and no mark above a letter touches the line above.']
      : ['This heading has very tight line spacing', `Lines of the heading sit only ${evidence[0]?.actual.match(/^line-height ([\d.]+)/)?.[1] ?? 'unknown'}× the font size apart. Nothing collides now, but a wrapped line with Ó, Ż or É would touch the line above.`, 'If the tight spacing is not deliberate, raise line-height on the heading to 1.14–1.2 at the widths where it wraps.', 'Lines of the wrapped heading sit at least 1.1× the font size apart, or the tight setting is a reviewed choice.'],
    'peer-column-alignment': ['Side-by-side columns are out of step', `Matching items in neighbouring columns differ in height position by ${numberFrom(evidence[0]?.actual ?? '', 'pair-delta') ?? 'unknown'} px, although the columns themselves start and end together. Usually text above one of them wraps to more lines.`, 'Give the content above the item the same height in every column (shared grid row, min-height or shorter text), or push footers to the bottom of each column. Do not shift a single item with a margin.', `Matching items line up within ${tolerance} at every side-by-side width.`],
    'heading-only-column': ['The heading sits alone beside long content', `This column holds only the heading, so about ${numberFrom(evidence[0]?.actual ?? '', 'empty') ?? 'unknown'} px of it stays empty next to the content.`, 'Move the heading above the content and give the content one readable column, or let the heading column carry something (sticky heading, image, short summary). Heading-left can be deliberate; decide before changing.', 'No large blank block beside the content, or the heading-left layout is a deliberate, reviewed choice.'],
    'spacing-rhythm': ['A repeated gap is noticeably different', 'The space between repeated items has an outlier compared with neighboring gaps.', 'Use the intended shared gap, or keep and document a deliberate section break.', 'Equivalent gaps are consistent without removing intentional grouping.'],
    'repeated-style-drift': ['A repeated component uses a different style', 'Most comparable sibling components share a style value, but a minority differs.', 'Compare the measured property and use a shared style for equivalent components.', 'Equivalent components share the intended style; variants remain deliberate.'],
    'cross-page-style-drift': ['Shared navigation looks different between pages', 'Equivalent navigation elements use different styles across captured pages.', 'Compare the same navigation element on the other pages, then use one shared component style.', 'Shared navigation remains consistent at matching viewport widths.'],
  };
  const [title, detail, action, check] = copy[f.rule] ?? [f.title, f.explanation, f.recommendation, f.acceptance];
  // Imported/older evidence may not provide a metric; never invent a value.
  const observation = detail.includes('unknown') || detail.includes('an unmeasured number of') ? f.explanation : detail;
  return { title: reference ? 'These panels match at this width' : title,
    observation: reference ? 'This capture is a matching reference. The difference was detected at another viewport; no change is requested here for this finding.' : observation,
    action: reference ? 'Preserve this layout when fixing the affected widths.' : action,
    check: reference ? `Keep the existing alignment within ${tolerance}.` : check,
    reference, items };
}
