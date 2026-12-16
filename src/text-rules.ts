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

/**
 * Below 2.5 words per line a column reads as a word list, but only when the column is narrow: under 10 em and
 * 60% of the viewport (large display type at full width also sets few words per line). P1 is the hard case:
 * under 1.5 words per line in a column under 7 em, or words split mid-word.
 */
export const SQUEEZE_REVIEW = 2.5, SQUEEZE_HARD = 1.5, SQUEEZE_NARROW_EM = 10, SQUEEZE_HARD_EM = 7;

/**
 * A text column squeezed so narrow that words stack (for example a two-column grid kept on a phone).
 * Only wrapped prose of at least 4 lines and 60 characters counts; the collector already skips tables,
 * code, navigation, buttons, overlays, markup line breaks and clipped-away blocks. Grouped per page and container.
 */
export function analyzeSqueezedText(snapshots: Snapshot[], _config: Config, emit: Emit) {
  const groups = new Map<string, { s: Snapshot; b: TextBlock; perLine: number; width: number; em: number; hard: boolean }[]>();
  for (const s of snapshots) for (const b of s.textBlocks ?? []) {
    // The column, not the widest line: a ragged right edge would make a column look narrower than it is.
    const width = Math.max(b.lineWidth, b.collapsed ? 0 : b.box.width), perLine = b.wordsPerLine, em = width / (Number.parseFloat(b.fontSize) || 16);
    if (perLine === undefined || (b.wordLines ?? 0) < 4 || (b.chars ?? 0) < 60 || perLine >= SQUEEZE_REVIEW) continue;
    if (em >= SQUEEZE_NARROW_EM || width >= s.viewport.width * 0.6) continue;
    const key = `${s.requestedUrl}:${b.container}`;
    const group = groups.get(key) ?? []; group.push({ s, b, perLine, width, em, hard: (perLine < SQUEEZE_HARD && em < SQUEEZE_HARD_EM) || (b.brokenWords ?? 0) > 0 }); groups.set(key, group);
  }
  for (const [key, items] of groups) {
    items.sort((x, y) => Number(y.hard) - Number(x.hard) || x.perLine - y.perLine);
    emit(key, {
      rule: 'squeezed-text', title: 'A text column is so narrow that words stack', severity: items[0]!.hard ? 'P1' : 'P2', confidence: 'medium', category: 'Readability',
      explanation: `Wrapped prose in a column narrower than ${SQUEEZE_NARROW_EM} em fits fewer than ${SQUEEZE_REVIEW} words per line on average (the short last line is not counted), so it reads as a vertical list of words. Fewer than ${SQUEEZE_HARD} words per line in a column under ${SQUEEZE_HARD_EM} em, or words split in the middle across lines, is reported as P1. The usual cause is a multi-column layout (sidebar plus content, card grid) kept at a width where the text column has almost no room left.`,
      recommendation: 'Stack the columns at this width (grid-template-columns: 1fr, flex-direction: column) or give the text column a sensible minimum width (for example minmax(16rem, 1fr)). Do not shrink the font or hide the overflow to make it fit.',
      acceptance: `Wrapped body text keeps at least ${SQUEEZE_REVIEW} words per line on average, or a column of at least ${SQUEEZE_NARROW_EM} em, and no word is split across lines at every affected viewport.`,
    }, items.slice(0, 8).map(({ s, b, perLine, width, em }) => ({
      url: s.url, viewport: `${s.viewport.name} (${s.viewport.width}×${s.viewport.height})`, selector: b.selector, box: b.box,
      screenshot: s.screenshot, snapshot: `snapshots/${s.id}.json`,
      actual: `words-per-line=${perLine.toFixed(1)}; broken-words=${b.brokenWords ?? 0}; column-width=${Math.round(width)}px (${em.toFixed(1)}em); line-width=${b.lineWidth}px; lines=${b.wordLines}; font-size=${b.fontSize}; text=${JSON.stringify(b.text)}`,
      expected: `≥ ${SQUEEZE_REVIEW} words per line or a column of at least ${SQUEEZE_NARROW_EM} em, no word split across lines`,
    })));
  }
}
