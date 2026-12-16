import type { ElementData, Config, OffscreenContent, TextBlock } from './types.js';

// Runs inside the page. Keep dependencies self-contained for Playwright serialization.
export function collectDOM(options: Pick<Config, 'maxElements' | 'ignoreSelectors'>) {
  const round = (n: number) => Math.round(n * 10) / 10;
  const box = (r: DOMRect) => ({ x: round(r.x + scrollX), y: round(r.y + scrollY), width: round(r.width), height: round(r.height) });
  const selectorCache = new WeakMap<Element, string>();
  const selector = (el: Element): string => {
    const cached = selectorCache.get(el); if (cached) return cached;
    if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) { const value = `#${CSS.escape(el.id)}`; selectorCache.set(el, value); return value; }
    const tag = el.tagName.toLowerCase();
    if (!el.parentElement || tag === 'body' || tag === 'html') return tag;
    const same = [...el.parentElement.children].filter(e => e.tagName === el.tagName);
    const value = `${selector(el.parentElement)} > ${tag}${same.length > 1 ? `:nth-of-type(${same.indexOf(el) + 1})` : ''}`;
    selectorCache.set(el, value); return value;
  };
  const styleCache = new WeakMap<Element, CSSStyleDeclaration>();
  const css = (el: Element) => { let s = styleCache.get(el); if (!s) { s = getComputedStyle(el); styleCache.set(el, s); } return s; };
  const props = ['display', 'position', 'overflowX', 'overflowY', 'textOverflow', 'whiteSpace', 'fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'letterSpacing', 'textAlign', 'direction', 'color', 'backgroundColor', 'borderRadius', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'gap', 'rowGap', 'columnGap', 'alignItems', 'justifyContent', 'flexDirection', 'flexWrap', 'transform', 'width', 'minWidth', 'maxWidth', 'boxSizing'];
  // Content past the viewport edge. Only auto/scroll scrollers are legitimate local scroll areas:
  // overflow hidden/clip (html and body included) hides the content instead of making it reachable.
  const viewportWidth = document.documentElement.clientWidth, edge = 4;
  const beyond = (r: { left: number; right: number }) => r.right > viewportWidth + edge || r.left < -edge;
  const running = new Set<Element>();
  for (const a of document.getAnimations()) { const t = (a.effect as KeyframeEffect | null)?.target; if (t && a.playState === 'running') running.add(t); }
  // Marquees, carousel tracks and off-canvas drawers move sideways by animation or transform.
  // A fixed or sticky bar translated only vertically (hide-on-scroll header) does not.
  const moving = (a: Element, s: CSSStyleDeclaration) => {
    if (running.has(a)) return true;
    if (s.transform === 'none' && s.translate === 'none' && s.rotate === 'none' && s.scale === 'none') return false;
    if (!['fixed', 'sticky'].includes(s.position) || s.translate !== 'none' || s.rotate !== 'none' || s.scale !== 'none') return true;
    const m = new DOMMatrixReadOnly(s.transform);
    return !(m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0);
  };
  const offscreen: OffscreenContent[] = [], offscreenRoots = new Set<Element>();
  const recordOffscreen = (el: HTMLElement, r: DOMRect) => {
    if (offscreen.length >= 24 || el.closest('[aria-hidden=true]')) return;
    let cause: OffscreenContent['cause'] | undefined, clippedBy: Element | undefined, positioned = false;
    for (let a: Element | null = el; a; a = a.parentElement) {
      const as = css(a);
      if (moving(a, as)) return;
      if (a !== el && a !== document.body && a !== document.documentElement && ['auto', 'scroll'].includes(as.overflowX)) return;
      if (!cause && ['hidden', 'clip'].includes(as.overflowX)) {
        // Clipped inside the screen (a card, an ellipsis) is clipped-text territory, not content past the edge.
        const ab = a.getBoundingClientRect();
        if (r.right > viewportWidth + edge ? ab.right < viewportWidth - edge : ab.left > edge) return;
        if (a !== el) { cause = 'clipped'; clippedBy = a; }
      }
      if (!cause && as.position === 'fixed') cause = 'fixed';
      if (['absolute', 'fixed'].includes(as.position)) positioned = true;
    }
    let content: OffscreenContent['content'] = 'none';
    for (const node of el.childNodes) if (content === 'none' && node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
      const range = document.createRange(); range.selectNodeContents(node);
      if ([...range.getClientRects()].some(tr => tr.width > 0 && beyond(tr))) content = 'text';
    }
    if (content === 'none' && el.matches('a[href],button,input:not([type=hidden]),select,textarea,[role=button]')) content = 'control';
    // An absolutely positioned or alt="" image bleeding out of a clipped hero is deliberate cropping.
    if (content === 'none' && el.matches('img,picture,video,canvas,iframe') && !el.matches('img[alt=""],[role=presentation],[role=none]') && css(el).position !== 'absolute') content = 'image';
    let root: Element = el;
    for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement && beyond(a.getBoundingClientRect()); a = a.parentElement) root = a;
    const rootBox = root.getBoundingClientRect();
    // Fully off-screen positioned content is an off-canvas drawer; in-flow content pushed off-screen is not.
    if (positioned && (rootBox.left >= viewportWidth || rootBox.right <= 0)) return;
    cause ??= 'scroll';
    if ((content === 'none' && cause !== 'scroll') || offscreenRoots.has(root)) return;
    offscreenRoots.add(root);
    offscreen.push({ selector: selector(root), box: box(rootBox), text: (el.innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 80), cause, clippedBy: clippedBy && selector(clippedBy), content });
  };
  const elements: ElementData[] = [];
  let visible = 0;
  const all = [...document.body.querySelectorAll('*')];
  for (const el of all) {
    if (!(el instanceof HTMLElement) || /^(SCRIPT|STYLE|NOSCRIPT|BR|HR|META|LINK)$/.test(el.tagName)) continue;
    if (options.ignoreSelectors.some(s => el.closest(s))) continue;
    const r = el.getBoundingClientRect(), s = css(el);
    if (r.width < 1 || r.height < 1 || s.visibility === 'hidden' || s.display === 'none' || !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    // Exclude focus-only skip links and intentionally off-canvas content.
    if (r.bottom < -10 || r.right < 0) continue;
    if (beyond(r)) recordOffscreen(el, r);
    visible++;
    if (elements.length >= options.maxElements) continue;
    let p = el.parentElement ?? document.body;
    while (p.parentElement && css(p).display === 'contents') p = p.parentElement;
    let scrollContainer = false, positioned = s.position === 'absolute' || s.position === 'fixed';
    for (let ancestor = el.parentElement; ancestor && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
      const as = css(ancestor);
      if (['auto', 'scroll', 'hidden', 'clip'].includes(as.overflowX) && ancestor.scrollWidth > ancestor.clientWidth + 2) scrollContainer = true;
      if (['absolute', 'fixed'].includes(as.position)) positioned = true;
    }
    const rects: ElementData['textRects'] = [];
    for (const node of el.childNodes) if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
      const range = document.createRange(); range.selectNodeContents(node);
      for (const tr of range.getClientRects()) if (tr.width > 0 && tr.height > 0 && rects.length < 12) rects.push(box(tr));
    }
    const interactive = el.matches('a[href],button,summary,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=tab],[role=checkbox],[role=switch]') && !el.matches(':disabled,[aria-disabled=true]');
    let targetBox = box(r);
    if (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type)) {
      for (const label of el.labels ?? []) {
        const lr = label.getBoundingClientRect();
        if (lr.width >= targetBox.width && lr.height >= targetBox.height && label.checkVisibility()) targetBox = box(lr);
      }
    }
    const tag = el.tagName.toLowerCase();
    const classes = [...el.classList].sort().join(' ');
    elements.push({
      selector: selector(el), tag, classes, parent: selector(p),
      // An open <details> is a different visual state from a closed one; never mix them in one stack.
      family: `${tag}.${classes}${el instanceof HTMLDetailsElement && el.open ? '[open]' : ''}`, text: (el.innerText ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 160),
      box: box(r), parentBox: box(p.getBoundingClientRect()),
      region: el.closest('header,footer,nav,aside,main,[role=main],[role=navigation]')?.tagName.toLowerCase() ?? 'body',
      role: el.getAttribute('role') ?? '', styles: Object.fromEntries(props.map(key => [key, String(s[key as keyof CSSStyleDeclaration] ?? '')])),
      interactive, targetBox, inputType: el instanceof HTMLInputElement ? el.type : undefined, inline: s.display === 'inline',
      clippedX: el.scrollWidth > el.clientWidth + 3 && ['hidden', 'clip'].includes(s.overflowX) && s.textOverflow !== 'ellipsis',
      clippedY: el.scrollHeight > el.clientHeight + 3 && ['hidden', 'clip'].includes(s.overflowY) && s.getPropertyValue('-webkit-line-clamp') === 'none',
      scrollContainer, positioned, textRects: rects,
      brokenImage: el instanceof HTMLImageElement && el.complete && el.naturalWidth === 0 && !!el.currentSrc,
      imageLoaded: el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0,
      // Full URL: query strings distinguish images (/_next/image?url=…). data:/blob: cannot fail on the network.
      imageSrc: el instanceof HTMLImageElement && /^https?:/.test(el.currentSrc) ? el.currentSrc : undefined,
      // Inline SVG is not collected as an element; record it (and background art) on its parent.
      graphic: s.backgroundImage !== 'none' || [...el.children].some(c => { if (!(c instanceof SVGSVGElement)) return false; const b = c.getBoundingClientRect(); return b.width >= 48 && b.height >= 48; }),
    });
  }
  // Line length: a separate bounded pass, so text in closed <details> (skipped above) is measured
  // without leaking hidden boxes into the geometry rules.
  const textBlocks: TextBlock[] = [];
  for (const el of document.body.querySelectorAll('p, li, dd, blockquote')) {
    if (textBlocks.length >= 400) break;
    if (!(el instanceof HTMLElement) || options.ignoreSelectors.some(s => el.closest(s))) continue;
    if (el.querySelector('p, li, ul, ol, dl, dd, div, table, pre, blockquote') || el.closest('nav, header, footer, pre, code, table, button, dialog, [role=button], [role=dialog], [role=navigation]')) continue;
    const closed = el.closest('summary') ? null : el.closest('details:not([open])');
    if (!closed && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    // Flex/grid items and multi-column flow put separate fragments side by side on one "line".
    if (/(flex|grid)$/.test(css(el).display)) continue;
    let skip = false;
    for (let a: Element | null = el; a && a !== document.body; a = a.parentElement) {
      const as = css(a);
      if (['fixed', 'absolute', 'sticky'].includes(as.position) || (as.columnCount !== 'auto' && as.columnCount !== '1') || as.columnWidth !== 'auto') { skip = true; break; }
    }
    if (skip) continue;
    // Rendered text only: display:none variants inside the block are not on screen (closed <details> falls back to textContent).
    const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length < 40) continue;
    const range = document.createRange(); range.selectNodeContents(el);
    const lines: { top: number; left: number; right: number }[] = [];
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      const line = lines.find(l => Math.abs(l.top - r.top) < r.height / 2);
      if (line) { line.left = Math.min(line.left, r.left); line.right = Math.max(line.right, r.right); }
      else lines.push({ top: r.top, left: r.left, right: r.right });
    }
    if (lines.length < 2) continue;
    const widths = lines.map(l => l.right - l.left), total = widths.reduce((a, b) => a + b, 0), widest = Math.max(...widths);
    // Squeezed columns: words stacked one per line, or split mid-word. Lines here come from word boxes, so a padded
    // inline link does not count as an extra line; the paragraph's short last line is left out of the average.
    let squeeze: Pick<TextBlock, 'wordLines' | 'wordsPerLine' | 'brokenWords'> = {};
    if (lines.length >= 4 && text.length >= 60 && text.split(' ').length / lines.length < 2.5) {
      const wordLines: { mid: number; words: number }[] = [];
      let brokenWords = 0, checked = 0;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const rectsOf = (node: Node, start: number, length: number) => {
        const range = document.createRange(); range.setStart(node, start); range.setEnd(node, start + length);
        return [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0);
      };
      const spansLines = (rects: DOMRect[]) => rects.some(r => Math.abs(r.top - rects[0]!.top) >= rects[0]!.height / 2);
      for (let node = walker.nextNode(); node && checked < 400; node = walker.nextNode()) {
        for (const m of (node.textContent ?? '').matchAll(/\S+/g)) {
          if (++checked > 400) break;
          const rects = rectsOf(node, m.index, m[0].length);
          if (!rects.length) continue;
          const mid = rects[0]!.top + rects[0]!.height / 2, line = wordLines.find(l => Math.abs(l.mid - mid) < rects[0]!.height / 2);
          if (line) line.words++; else wordLines.push({ mid, words: 1 });
          // Hyphens, dashes and slashes are ordinary break opportunities, not a word broken mid-word.
          if (spansLines(rects) && [...m[0].matchAll(/[^\-\u2010-\u2014/]+/g)].some(part => spansLines(rectsOf(node!, m.index + part.index, part[0].length)))) brokenWords++;
        }
      }
      wordLines.sort((a, b) => a.mid - b.mid);
      const words = wordLines.reduce((sum, l) => sum + l.words, 0), last = wordLines.at(-1)?.words ?? 0;
      if (wordLines.length >= 2) squeeze = { wordLines: wordLines.length, wordsPerLine: Math.round((words - last) / (wordLines.length - 1) * 100) / 100, brokenWords };
    }
    const summary = closed?.querySelector('summary');
    textBlocks.push({
      selector: selector(el), container: selector(el.closest('section, article, aside, main, [role=main]') ?? document.body),
      box: box((summary ?? el).getBoundingClientRect()), cpl: Math.round(widest / (total / text.length)), lines: lines.length,
      lineWidth: round(widest), fontSize: css(el).fontSize, text: text.slice(0, 80), collapsed: !!closed,
      chars: text.length, ...squeeze,
    });
  }
  const perf = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
  return {
    elements, textBlocks, offscreen, totalElements: visible, truncated: visible > options.maxElements,
    documentWidth: document.documentElement.scrollWidth, documentHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
    links: [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].map(a => a.href),
    resources: perf.length, transferBytes: perf.reduce((sum, r) => sum + r.transferSize, 0),
  };
}
