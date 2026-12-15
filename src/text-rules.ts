import type { Config, Evidence, Finding, Snapshot, TextBlock } from './types.js';

type Emit = (key: string, finding: Omit<Finding, 'id' | 'evidence'>, evidence: Evidence[]) => void;
/** Comfortable body measure tops out around 75 characters; past 90 the eye loses the next line. */
export const MEASURE_REVIEW = 90, MEASURE_LONG = 110;

/**
 * Long lines are grouped per page and container across viewports, so one unconstrained column is one
 * finding (worst severity), not one per answer, viewport or severity band.
 */
export function analyzeTextMeasure(snapshots: Snapshot[], _config: Config, emit: Emit) {
  const groups = new Map<string, { s: Snapshot; b: TextBlock }[]>();
  for (const s of snapshots) for (const b of s.textBlocks ?? []) {
    if (b.cpl <= MEASURE_REVIEW) continue;
    const key = `${s.requestedUrl}:${b.container}`;
    const group = groups.get(key) ?? []; group.push({ s, b }); groups.set(key, group);
  }
  for (const [key, items] of groups) {
    items.sort((x, y) => y.b.cpl - x.b.cpl);
    const severity = items[0]!.b.cpl > MEASURE_LONG ? 'P2' : 'P3';
    emit(key, {
      rule: 'text-line-length', title: 'Text lines are too long to read comfortably', severity, confidence: 'medium', category: 'Readability',
      explanation: `Wrapped prose runs past ${MEASURE_REVIEW} characters per line (${MEASURE_LONG}+ is reported as P2). Long lines make the eye lose its place when it returns to the start of the next line. Characters per line are estimated from the widest rendered line and the average glyph width of the block. Text inside a closed native <details> is measured at the width it has while closed, which matches the open state unless CSS changes the width on [open].`,
      recommendation: 'Cap the text column with max-width (about 60–75 characters; for body text roughly 36–42em) on the paragraphs or their column. Keep the wide layout for media, tables and accordion rows; only the prose needs the narrower measure.',
      acceptance: `Wrapped body text stays at or below ${MEASURE_REVIEW} characters per line at every affected viewport.`,
    }, items.slice(0, 8).map(({ s, b }) => ({
      url: s.url, viewport: `${s.viewport.name} (${s.viewport.width}×${s.viewport.height})`, selector: b.selector, box: b.box,
      screenshot: s.screenshot, snapshot: `snapshots/${s.id}.json`,
      actual: `cpl=${b.cpl}; line-width=${b.lineWidth}px; font-size=${b.fontSize}; lines=${b.lines}${b.collapsed ? '; inside a closed <details>, box shows its summary' : ''}; text=${JSON.stringify(b.text)}`,
      expected: `≤ ${MEASURE_REVIEW} characters per line`,
    })));
  }
}
