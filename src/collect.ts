import type { ElementData, Config, HeadingBlock, OffscreenContent, TextBlock } from './types.js';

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
  // Text past the edge, except text pushed wholly off the left (image replacement with text-indent: -9999px).
  const shown = (t: DOMRect) => beyond(t) && t.right > 0;
  const clips = (value: string) => value === 'hidden' || value === 'clip';
  const rootStyle = css(document.documentElement), rootOverflow = rootStyle.overflowX === 'visible' ? css(document.body).overflowX : rootStyle.overflowX;
  // Marquees, carousel tracks and off-canvas drawers move sideways by animation or transform. capture() marks endless
  // animations with data-dv-moving as seen without reduced motion (captures use it, and many marquees stop under it).
  // A fixed or sticky bar translated only vertically (hide-on-scroll header) does not move sideways.
  const moving = (a: Element, s: CSSStyleDeclaration) => {
    if (a.hasAttribute('data-dv-moving')) return true;
    if (s.transform === 'none' && s.translate === 'none' && s.rotate === 'none' && s.scale === 'none') return false;
    if (!['fixed', 'sticky'].includes(s.position) || s.translate !== 'none' || s.rotate !== 'none' || s.scale !== 'none') return true;
    const m = new DOMMatrixReadOnly(s.transform);
    return !(m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0);
  };
  const ownTextRects = (el: Element) => {
    const out: DOMRect[] = [];
    for (const node of el.childNodes) if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
      const range = document.createRange(); range.selectNodeContents(node);
      for (const tr of range.getClientRects()) if (tr.width > 0 && tr.height > 0) out.push(tr);
    }
    return out;
  };
  const offscreen: OffscreenContent[] = [], offscreenRoots = new Set<Element>();
  const recordOffscreen = (el: HTMLElement, r: DOMRect, text: DOMRect[]) => {
    if (offscreen.length >= 24 || el.closest('[aria-hidden=true]')) return;
    // A long word or a nowrap line can leave a box that itself fits the screen.
    const out = text.filter(shown), left = Math.min(r.left, ...out.map(t => t.left)), right = Math.max(r.right, ...out.map(t => t.right));
    const toRight = right > viewportWidth + edge;
    let cause: OffscreenContent['cause'] | undefined, clipper: Element | undefined, positioned = false;
    for (let a: Element | null = el; a; a = a.parentElement) {
      const as = css(a), root = a === document.body || a === document.documentElement;
      if (moving(a, as)) return;
      // A local scroller keeps its content reachable, also when the element is the scroller itself (pre, code).
      if (!root && ['auto', 'scroll'].includes(as.overflowX) && (a !== el || !beyond(r))) return;
      if (a !== el && !root && clips(as.overflowY)) {
        // Collapsed dropdowns (max-height: 0) and content below or above a clipped box are not on screen at all.
        const ab = a.getBoundingClientRect();
        if (r.bottom <= ab.top || r.top >= ab.bottom) return;
      }
      if (!cause && clips(as.overflowX)) {
        const ab = a.getBoundingClientRect();
        // Visually hidden text (.sr-only: a 1 px clipped box) is for screen readers, wherever the box sits.
        if (a === el && !beyond(ab) && (ab.width <= 2 || ab.height <= 2)) return;
        // Clipped inside the screen (a card) is clipped-text territory, not content past the edge.
        if (toRight ? ab.right < viewportWidth - edge : ab.left > edge) return;
        // Ellipsis and line clamp are deliberate truncation.
        if (as.textOverflow === 'ellipsis' || (as.getPropertyValue('-webkit-line-clamp') || 'none') !== 'none') return;
        if (a !== el) { cause = 'clipped'; clipper = a; }
      }
      if (!cause && as.position === 'fixed') cause = 'fixed';
      if (['absolute', 'fixed'].includes(as.position)) positioned = true;
    }
    cause ??= 'scroll';
    // A watermark word set larger than a fifth of the screen, outside headings and copy, is display art.
    const watermark = Number.parseFloat(css(el).fontSize) >= viewportWidth * 0.2 && !el.matches('h1,h2,h3,h4,h5,h6,p,li,dd,blockquote,a,button,label');
    let content: OffscreenContent['content'] = out.length && !watermark ? 'text' : 'none';
    if (content === 'none' && el.matches('a[href],button,input:not([type=hidden]),select,textarea,[role=button]')) content = 'control';
    // Images bleeding out of a section (positioned, object-fit: cover, alt="", or cut by their own section) are
    // deliberate art direction; only an image the page itself hides past the edge counts.
    if (content === 'none' && el.matches('img,picture,video,canvas,iframe') && !positioned && !el.matches('img[alt=""],[role=presentation],[role=none]') &&
      css(el).objectFit !== 'cover' && (cause !== 'clipped' || clipper === document.body || clipper === document.documentElement)) content = 'image';
    let root: Element = el;
    for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement && beyond(a.getBoundingClientRect()); a = a.parentElement) root = a;
    const rootBox = root === el ? new DOMRect(left, r.top, right - left, r.height) : root.getBoundingClientRect();
    // Fully off-screen positioned content is an off-canvas drawer; in-flow content pushed off-screen is not.
    if (positioned && (rootBox.left >= viewportWidth || rootBox.right <= 0)) return;
    // A whole slide beside its clipper (the next slide of a carousel before its script runs, at least half the
    // clipper wide) is not cut, only waiting. Small items past the edge (tabs, links) stay unreachable and count,
    // and so does anything html or body hides: a page is not a carousel.
    if (clipper && clipper !== document.body && clipper !== document.documentElement) {
      const cb = clipper.getBoundingClientRect();
      if ((rootBox.left >= cb.right || rootBox.right <= cb.left) && rootBox.width >= cb.width * 0.5) return;
    }
    if ((content === 'none' && cause !== 'scroll') || offscreenRoots.has(root)) return;
    offscreenRoots.add(root);
    offscreen.push({ selector: selector(root), box: box(rootBox), text: (el.innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 80), cause, clippedBy: clipper && selector(clipper), content });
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
    const ownText = ownTextRects(el);
    if (beyond(r) || ownText.some(shown)) recordOffscreen(el, r, ownText);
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
    const rects: ElementData['textRects'] = ownText.slice(0, 12).map(box);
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
  // A collapsed panel (width or height 0 with overflow hidden/clip) clips the element away entirely.
  const clippedAway = (el: Element) => {
    const elBox = el.getBoundingClientRect();
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const as = css(a);
      if (!clips(as.overflowX) && !clips(as.overflowY)) continue;
      const ab = a.getBoundingClientRect();
      if (Math.min(elBox.right, ab.right) - Math.max(elBox.left, ab.left) < 1 || Math.min(elBox.bottom, ab.bottom) - Math.max(elBox.top, ab.top) < 1) return true;
    }
    return false;
  };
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
    // Line breaks by markup (addresses, opening hours) and preformatted text are not a squeezed column, and a block
    // that a collapsed panel (width: 0, overflow: hidden) clips away entirely is not on screen.
    if (!closed && clippedAway(el)) continue;
    if (lines.length >= 4 && text.length >= 60 && text.split(' ').length / lines.length < 2.5 && !el.querySelector('br') && !css(el).whiteSpace.startsWith('pre')) {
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
          // A word broken mid-word: the line changes after a letter. Breaks after a hyphen (soft ones too), dash or
          // slash are ordinary break opportunities, and e-mail addresses and URLs have to break somewhere.
          if (spansLines(rects) && !/@|:\/\/|www\./.test(m[0])) {
            for (let i = 1; i < m[0].length; i++) {
              const char = rectsOf(node, m.index + i, 1).at(-1); // a rendered soft hyphen is the first box of the next letter
              if (!char || Math.abs(char.top - rects[0]!.top) < rects[0]!.height / 2) continue;
              if (!/[-\u00AD\u2010-\u2014/]/.test(m[0][i - 1]!)) brokenWords++;
              break;
            }
          }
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
  // Headings and display text, measured line by line: when rendered lines sit closer than about 1.1× the font size,
  // marks above letters (Ó, Ż, Ś) on a wrapped line run into the line above. A text node belongs to its
  // h1–h6/role=heading, or, when set at 32px or more, to its nearest non-inline ancestor.
  const headings: HeadingBlock[] = [], measured = new Set<Element>();
  const headingTags = 'h1,h2,h3,h4,h5,h6,[role=heading]', inline = (el: Element) => /^(inline|contents)$/.test(css(el).display);
  const blockOf = (el: Element) => { let b = el; while (b.parentElement && b.parentElement !== document.body && inline(b)) b = b.parentElement; return b; };
  // Visually hidden text (.sr-only and anything inside it, the heading itself included) wraps word by word inside its
  // 1px box. Checked up to the heading's own box only: a heading positioned inside a zero-height wrapper is visible.
  const tinyCache = new WeakMap<Element, boolean>();
  const tiny = (el: Element | null, stop: Element): boolean => {
    if (!el || el === document.body) return false;
    const cached = tinyCache.get(el); if (cached !== undefined) return cached;
    const r = el.getBoundingClientRect();
    const value = (css(el).display !== 'contents' && (r.width <= 2 || r.height <= 2)) || (el !== stop && tiny(el.parentElement, stop));
    tinyCache.set(el, value); return value;
  };
  const rangeRects = (node: Node, start: number, end: number) => {
    const range = document.createRange(); range.setStart(node, start); range.setEnd(node, end);
    return [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0);
  };
  const textWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = textWalker.nextNode(); node && headings.length < 200; node = textWalker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !node.textContent?.trim() || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|OPTION)$/.test(parent.tagName) || parent.closest('svg')) continue;
    let container: Element | null = parent.closest(headingTags);
    if (!container) {
      if (Number.parseFloat(css(parent).fontSize) < 32) continue;
      container = blockOf(parent);
    }
    if (measured.has(container)) continue;
    measured.add(container);
    if (!(container instanceof HTMLElement) || options.ignoreSelectors.some(s => container!.closest(s)) || container.closest('[aria-hidden=true]')) continue;
    if (!container.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || clippedAway(container)) continue;
    const heading = container.matches(headingTags);
    // Large text inside a link or button is a control, not a heading.
    if (!heading && container.closest('a[href],button,label,select,[role=button],[role=link]')) continue;
    // Vertical writing and rotated text stack words vertically on one line; multi-column flow puts lines side by side.
    let skip = false;
    for (let a: Element | null = container; a && !skip; a = a.parentElement) {
      const as = css(a), m = as.transform === 'none' ? undefined : new DOMMatrixReadOnly(as.transform);
      skip = as.writingMode !== 'horizontal-tb' || as.rotate !== 'none' || (!!m && (m.b !== 0 || m.c !== 0)) ||
        (as.columnCount !== 'auto' && as.columnCount !== '1') || as.columnWidth !== 'auto';
    }
    if (skip) continue;
    // The container's own text: text in a nested heading or (outside headings) in a nested block belongs elsewhere.
    const nodes: { t: Text; p: Element; size: number }[] = [], weight = new Map<number, number>(), chars = new Map<Element, number>();
    const inner = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    for (let t = inner.nextNode(); t && nodes.length < 200; t = inner.nextNode()) {
      const p = t.parentElement, length = t.textContent?.trim().length ?? 0;
      if (!p || !length || p.closest('svg') || (heading ? p.closest(headingTags) !== container : blockOf(p) !== container) || tiny(p, container)) continue;
      const size = Number.parseFloat(css(p).fontSize);
      nodes.push({ t: t as Text, p, size });
      weight.set(size, (weight.get(size) ?? 0) + length * size);
      chars.set(p, (chars.get(p) ?? 0) + length);
    }
    // The main font size carries the most visual weight (characters × size), so a long small eyebrow does not win.
    const fontSize = [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
    if (!(fontSize > 0) || (!heading && (fontSize < 32 || fontSize >= viewportWidth * 0.2))) continue;
    const main = nodes.filter(n => Math.abs(n.size - fontSize) < 0.5);
    const styleEl = main.map(n => n.p).sort((a, b) => (chars.get(b) ?? 0) - (chars.get(a) ?? 0))[0]!;
    // line-height: normal comes from the font's own metrics and is not measured. A line box is at least as tall as the
    // line-height of the text in it, so text set at 1.2 or more cannot have tighter lines.
    const lineHeight = Number.parseFloat(css(styleEl).lineHeight);
    if (!(lineHeight > 0) || lineHeight >= fontSize * 1.2) continue;
    // Rendered fragments of the main font size; a word broken across lines is split letter by letter.
    const fragments: { mid: number; text: string }[] = [];
    let words = 0;
    for (const { t, p } of main) {
      const transform = css(p).textTransform, shown = (x: string) => transform === 'uppercase' ? x.toUpperCase() : transform === 'lowercase' ? x.toLowerCase() : x;
      for (const m of t.data.matchAll(/\S+/g)) {
        if (++words > 400) break;
        const rects = rangeRects(t, m.index, m.index + m[0].length);
        if (!rects.length) continue;
        if (!rects.some(r => Math.abs(r.top - rects[0]!.top) >= fontSize / 2)) { fragments.push({ mid: rects[0]!.top + rects[0]!.height / 2, text: shown(m[0]) }); continue; }
        let last: { mid: number; text: string } | undefined;
        for (let i = 0; i < m[0].length; i++) {
          const r = rangeRects(t, m.index + i, m.index + i + 1).at(-1);
          if (!r) continue;
          const mid = r.top + r.height / 2;
          if (last && Math.abs(last.mid - mid) < fontSize * 0.3) last.text += shown(m[0][i]!);
          else { last = { mid, text: shown(m[0][i]!) }; fragments.push(last); }
        }
      }
    }
    const lines: { mid: number; words: string[] }[] = [];
    for (const f of fragments) {
      const line = lines.find(l => Math.abs(l.mid - f.mid) < fontSize * 0.3);
      if (line) line.words.push(f.text); else lines.push({ mid: f.mid, words: [f.text] });
    }
    if (lines.length < 2) continue;
    lines.sort((a, b) => a.mid - b.mid);
    const pitches = lines.slice(1).map((l, i) => Math.round((l.mid - lines[i]!.mid) * 100) / 100);
    if (Math.min(...pitches) >= fontSize * 1.2) continue;
    headings.push({
      selector: selector(container), tag: container.tagName.toLowerCase(), box: box(container.getBoundingClientRect()),
      fontSize: Math.round(fontSize * 100) / 100, lineHeight: Math.round(lineHeight * 100) / 100, lines: lines.length,
      lineTexts: lines.slice(0, 8).map(l => l.words.join(' ').slice(0, 120)), pitches: pitches.slice(0, 7),
      lang: (container.closest('[lang]')?.getAttribute('lang') ?? '').slice(0, 35),
    });
  }
  const perf = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
  return {
    elements, textBlocks, headings, offscreen, viewportScrollsX: !clips(rootOverflow), totalElements: visible, truncated: visible > options.maxElements,
    documentWidth: document.documentElement.scrollWidth, documentHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
    links: [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].map(a => a.href),
    resources: perf.length, transferBytes: perf.reduce((sum, r) => sum + r.transferSize, 0),
  };
}
