import type { Config, Evidence, Finding, HeadingBlock, Snapshot, TextBlock } from './types.js';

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

/** Wrapped headings need line-height of at least 1.1 (1.14–1.2 recommended) to keep accents clear of the line above. */
export const HEADING_LEADING = 1.1;
/** Below this computed font size a wrapped heading (a card title) stays a P3 review even with accents. */
export const HEADING_P2_MIN_SIZE = 24;
/** Languages that put accents above capitals (Ó, Ž, Ö, Ő). */
const ACCENTED_LANGS = /^(pl|cs|sk|hu|de)(-|$)/i;
// Combining marks drawn above the letter (canonical class 230) after NFD: Ó is O + U+0301, Ż is Z + U+0307.
const ABOVE = '\\u0300-\\u0315\\u031A\\u031B\\u033D-\\u0344\\u0346\\u034A-\\u034C\\u0350-\\u0352\\u0357\\u035B\\u0363-\\u036F';
const CAPITAL_ACCENT = new RegExp(`\\p{Lu}[${ABOVE}]`, 'u'), SMALL_ACCENT = new RegExp(`\\p{Ll}[${ABOVE}]`, 'u');

/** Why a tight wrapped heading is likely to collide: the page language, a capital with an accent, or an accent on a later line. */
export function accentRisk(h: Pick<HeadingBlock, 'lang' | 'lineTexts'>) {
  if (ACCENTED_LANGS.test(h.lang)) return `page language ${h.lang}`;
  const text = h.lineTexts.map(l => l.normalize('NFD'));
  if (text.some(l => CAPITAL_ACCENT.test(l))) return 'accented capital';
  if (text.slice(1).some(l => SMALL_ACCENT.test(l))) return 'accent on a wrapped line';
  return undefined;
}

/**
 * Headings (h1–h6, role=heading) and other text set at 32px or more that wrap to two or more lines with
 * line-height under 1.1. P2 when accents are likely (page language pl/cs/sk/hu/de, an accented capital, or an accented
 * lower-case letter on a wrapped line) and the text is at least 24px, P3 otherwise. Grouped per page and selector across viewports.
 */
export function analyzeHeadingLineHeight(snapshots: Snapshot[], _config: Config, emit: Emit) {
  const groups = new Map<string, { s: Snapshot; h: HeadingBlock; ratio: number; risk?: string; p2: boolean }[]>();
  for (const s of snapshots) for (const h of s.headings ?? []) {
    // Compared at two decimals, the precision the evidence shows.
    const ratio = Math.round(h.lineHeight / h.fontSize * 100) / 100;
    if (h.lines < 2 || !(ratio < HEADING_LEADING)) continue;
    const key = `${s.requestedUrl}:${h.selector}`;
    const group = groups.get(key) ?? []; const risk = accentRisk(h);
    group.push({ s, h, ratio, risk, p2: !!risk && h.fontSize >= HEADING_P2_MIN_SIZE }); groups.set(key, group);
  }
  for (const [key, items] of groups) {
    items.sort((x, y) => Number(y.p2) - Number(x.p2) || Number(!!y.risk) - Number(!!x.risk) || x.ratio - y.ratio);
    emit(key, {
      rule: 'heading-line-height', title: 'A wrapped heading is set too tight for its accents', severity: items[0]!.p2 ? 'P2' : 'P3', confidence: 'medium', category: 'Readability',
      explanation: `This heading wraps to two or more lines with line-height under ${HEADING_LEADING}. At that leading, accents above capitals and tall letters (Ó, Ż, Ś, Ć, Ń, Ź in Polish; Č, Ř, Ö, Ő elsewhere) touch or overlap the descenders of the line above, and the first line's accents can be cut off by a clipping container. It is P2 when accents are likely: the page language is Polish, Czech, Slovak, Hungarian or German, a capital carries an accent, or an accented letter sits on a wrapped line, and the text is at least ${HEADING_P2_MIN_SIZE}px. Otherwise it is a P3 review: tight display type without accents can be deliberate, and small titles (cards) lose less to tight leading. Single-line headings and line-height: normal are not reported.`,
      recommendation: 'Raise line-height on the heading to 1.14–1.2 (unitless, for example line-height: 1.15) at the widths where it wraps. Do not fix it with negative margins, overflow: hidden or a smaller font; check the accented capitals in the screenshot after the change.',
      acceptance: `Every heading that wraps to two or more lines has line-height of at least ${HEADING_LEADING} (1.14 or more recommended), and no accent touches the line above at the affected viewports.`,
    }, items.slice(0, 8).map(({ s, h, ratio, risk, p2 }) => ({
      url: s.url, viewport: `${s.viewport.name} (${s.viewport.width}×${s.viewport.height})`, selector: h.selector, box: h.box,
      screenshot: s.screenshot, snapshot: `snapshots/${s.id}.json`,
      actual: `line-height ${ratio.toFixed(2)} (${h.lineHeight}px / ${h.fontSize}px), ${h.lines} lines; accents: ${risk ?? 'none detected'}; text=${JSON.stringify(h.lineTexts.join(' / ').slice(0, 120))}`,
      expected: p2 ? `≥ ${HEADING_LEADING} for wrapped headings with diacritics (1.14–1.2 recommended)` : `≥ ${HEADING_LEADING} for wrapped headings (review: ${risk ? `under ${HEADING_P2_MIN_SIZE}px` : 'no diacritics detected'})`,
    })));
  }
}
