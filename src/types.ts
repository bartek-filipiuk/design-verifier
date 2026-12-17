export interface Viewport { name: string; width: number; height: number }
export interface Config {
  maxPages: number; concurrency: number; timeoutMs: number; settleMs: number;
  maxElements: number; maxScrollHeight: number; maxCandidates: number;
  viewports: Viewport[]; include: string[]; exclude: string[]; ignoreSelectors: string[];
  disabledRules: string[]; alignmentTolerance: number; minTouchTarget: number;
  axe: boolean; sitemap: boolean;
}
export interface Candidate { url: string; kind: string; source: string; score: number; reason: string }
export interface Box { x: number; y: number; width: number; height: number }
export interface ElementData {
  selector: string; tag: string; classes: string; parent: string; family: string;
  text: string; box: Box; parentBox: Box; region: string; role: string;
  styles: Record<string, string>; interactive: boolean; inline: boolean;
  clippedX: boolean; clippedY: boolean; scrollContainer: boolean; positioned: boolean;
  textRects: Box[]; brokenImage: boolean; imageLoaded: boolean;
  targetBox?: Box;
  inputType?: string;
  imageSrc?: string;
  /** Paints a picture of its own: a CSS background image or a direct inline <svg> of at least 48×48px. */
  graphic?: boolean;
}
/** A wrapped prose block measured for line length, including text inside closed <details>. */
export interface TextBlock {
  selector: string; container: string; box: Box; cpl: number; lines: number;
  lineWidth: number; fontSize: string; text: string; collapsed: boolean;
  /**
   * Measured only for narrow blocks (at least 4 lines and 60 characters, under about 2.5 words per line):
   * lines counted from word boxes, average words on all lines but the last, words split across lines.
   */
  chars?: number; wordLines?: number; wordsPerLine?: number; brokenWords?: number;
}
/**
 * A heading (h1–h6, role=heading) or other text set at 32px or more whose main font size wraps to at least two
 * rendered lines (markup line breaks included) that sit closer than 1.2× the font size. Lines are counted from word
 * boxes of the main font size only (most characters × size), so eyebrows, badges and nested blocks are left out.
 */
export interface HeadingBlock {
  selector: string; tag: string; box: Box;
  /** Pixels: the main font size and the computed line-height of the element holding most of that text. */
  fontSize: number; lineHeight: number; lines: number;
  /** Rendered text per line with text-transform applied, top to bottom: at most 8 lines of 120 characters. */
  lineTexts: string[];
  /** Pixels between the midlines of line i and line i + 1 (at most 7): the real line pitch. */
  pitches: number[];
  /** The nearest lang attribute, '' when the page sets none. */
  lang: string;
}
/**
 * Content reaching past the viewport edge outside any overflow auto/scroll scroller. Moving tracks
 * (running animations, transforms), aria-hidden subtrees and hidden elements are not recorded.
 */
export interface OffscreenContent {
  /** Outermost element of the overflowing chain; `text` samples the cut-off content inside it. */
  selector: string; box: Box; text: string;
  /** clipped: cut by an overflow hidden/clip ancestor (html/body included); fixed: cut by the viewport; scroll: widens the page. */
  cause: 'clipped' | 'fixed' | 'scroll'; clippedBy?: string;
  /** What reaches past the edge; 'none' is a decorative box (no text, control or meaningful image). */
  content: 'text' | 'control' | 'image' | 'none';
}
export interface AccessibilityIssue {
  id: string; impact: string | null; help: string; helpUrl: string;
  nodes: { selector: string; summary: string; box?: Box }[];
}
export interface Snapshot {
  id: string; url: string; requestedUrl: string; title: string; viewport: Viewport;
  status: number; durationMs: number; documentWidth: number; documentHeight: number;
  screenshot: string; screenshotHeight: number; elements: ElementData[]; textBlocks?: TextBlock[]; headings?: HeadingBlock[]; offscreen?: OffscreenContent[];
  /** False when overflow-x hidden/clip on html or body stops the page from scrolling sideways. */
  viewportScrollsX?: boolean;
  totalElements: number; truncated: boolean; links: string[]; warnings: string[];
  consoleErrors: string[]; failedRequests: string[]; axe: AccessibilityIssue[];
  axeIncomplete: number; axePasses: number; layoutShift: number;
  resources: number; transferBytes: number;
}
export interface Evidence {
  url: string; viewport: string; selector: string; box?: Box; screenshot: string;
  snapshot: string; actual: string; expected: string;
}
export interface Finding {
  id: string; rule: string; title: string; severity: 'P1' | 'P2' | 'P3';
  confidence: 'high' | 'medium'; category: string; explanation: string;
  recommendation: string; acceptance: string; evidence: Evidence[];
}
export interface Failure { url: string; viewport: string; error: string }
export interface AuditReport {
  version: string; target: string; startedAt: string; durationMs: number; config: Config;
  analysisDurationMs?: number;
  environment: { node: string; browser: string; platform: string };
  discovery: { candidates: Candidate[]; selected: Candidate[]; warnings: string[] };
  snapshots: Snapshot[]; failures: Failure[]; findings: Finding[];
  inventory: Record<string, { value: string; count: number }[]>;
}
