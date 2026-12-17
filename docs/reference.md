# Technical reference

[Documentation index](README.md) · [CLI workflows](usage.md) · [Report guide](reports.md)

All commands below run from the repository root.

Fast local design-consistency auditing for public websites. Provide a URL; the CLI discovers representative pages, measures rendered layout at multiple widths and writes an evidence-based implementation brief. No API key or hosted AI service is required.

## Start

Requires Node.js 20.19+ and npm. Tested locally on Node 20.19.5 / Linux.

```bash
npm ci
npm run browsers
npm run scan -- https://lokelo.pl
```

If Chromium reports missing system libraries on a fresh Linux machine, install its platform dependencies with `npx playwright install --with-deps chromium` (may require administrator access).

The command prints paths to `REPORT.html` and `AGENT-REPORT.md`. Default runs use timestamped directories. Open the HTML directly in a browser; give both files to the implementation agent together with access to the audited website's source repository.

```bash
# Bounded custom scan
npm run scan -- https://example.com --pages 8 --concurrency 2

# Pin representative routes / adjust thresholds / ignore intentional variants
npm run scan -- https://example.com --config design-verifier.example.json

# Repeated use without recompiling
npm run build
node dist/cli.js https://example.com --output reports/my-new-audit

# Optional CI priority gate
node dist/cli.js https://example.com --fail-on P1
```

Output directories must be new: an existing directory is refused to prevent mixing evidence from separate runs. No special environment variables are required. The tool is local; deployment is unnecessary. No server listens on a port during normal use.

## What is checked

| Rule | Evidence / intent | Confidence |
| --- | --- | --- |
| `horizontal-overflow` | Document width exceeds the viewport while the page can scroll sideways; candidate outer containers are listed (a positioned culprit such as a decorative blob is named instead of `html`). Also P1 when text (including a long word or nowrap line inside a box that fits), a control or an image reaches past the viewport edge and is hidden there: cut by an `overflow: hidden/clip` ancestor whose edge is the screen edge (including `overflow-x: hidden/clip` on `html`, `body` or a page wrapper) or by the edge of a `position: fixed` bar. The outermost overflowing element is the evidence. Only `overflow: auto/scroll` areas count as local scrollers, including a code block or row that is its own scroller, unless it grew wider than the screen itself. Not reported: animations that move the element (keyframes on transform, translate, left/right or horizontal margins; endless ones also when a site stops them under reduced motion, which captures use; animated backgrounds, pulses and `::before`/`::after` effects do not count) and transformed tracks (marquees, carousels, off-canvas menus; a fixed or sticky bar moved only vertically still counts); ellipsis or line clamp; clipping inside the screen (a card); content outside its clipper's vertical range (collapsed dropdowns) and whole slides beside a clipper other than `html`/`body`, at least half its width (a slider before its script runs; smaller items such as tabs hidden past the edge are reported); text pushed wholly off the left (`text-indent: -9999px` image replacement); visually hidden `.sr-only` text; `aria-hidden` subtrees and hidden elements; boxes without text, controls or images; watermark words set above 20% of the viewport width outside headings and copy; images that are positioned, `object-fit: cover`, `alt=""` or cut by their own section rather than by `html`/`body`; positioned content fully outside the viewport | High |
| `clipped-text` | Text exceeds hidden/clip bounds without ellipsis or line clamp | Review |
| `broken-image` | Completed image has zero intrinsic width; skipped with a capture warning when the request failed on the auditing machine (for example `net::ERR_INSUFFICIENT_RESOURCES`) | High |
| `repeated-style-drift` | Dominant sibling padding, font size, radius or gap differs from a minority | Review |
| `repeated-row-alignment` | Repeated row items have inconsistent top edges | Review |
| `text-line-length` | Wrapped `p`/`li`/`dd`/`blockquote` text estimated above 90 characters per line (P3) or 110 (P2), grouped per container; rendered text only; text in closed native `<details>` included; flex/grid items, multi-column flow, fixed/absolute/sticky overlays, nav, header, footer, buttons, code and tables excluded | Review / P3–P2 |
| `squeezed-text` | Wrapped `p`/`li`/`dd`/`blockquote` text (same collection and exclusions as `text-line-length`, plus markup line breaks, preformatted text and blocks a collapsed panel clips away) of at least 4 lines and 60 characters, in a column narrower than 10 em and 60% of the viewport, averages fewer than 2.5 words per line (P2); fewer than 1.5 words per line in a column under 7 em, or words split mid-word across lines, is P1. Grouped per container. Lines are counted from word boxes and the short last line is left out of the average; breaks after hyphens (soft ones too), dashes and slashes and inside e-mail addresses and URLs are not split words. Typical cause: a two-column grid kept on a phone | Review / P2–P1 |
| `heading-line-height` | An `h1`–`h6` or `role=heading` element, or other text set at 32px or more (its nearest non-inline box), whose rendered lines of the main font size (most characters × size) sit closer than 1.1× that size, measured between the midlines of adjacent lines (line breaks by `<br>` included), never below the computed line-height (a word shifted by `position: relative` or a transform does not shorten the line box), and compared at two decimals; the evidence names the tightest pair with an accent on its lower line. Measuring the real pitch takes a parent's line-height, flex gaps, block eyebrows and nested blocks into account. P2 when the lower line of such a pair has a Latin letter with a mark above (Ó, ż, É, č, ö; any case; text-transform applied) and the text is at least 24px; P3 otherwise, including page language alone, accents on the first line only, stroke and ogonek letters (Ł, ą) and non-Latin scripts. Grouped per selector. Not reported: single-line headings, `line-height: normal`, vertical or rotated text, multi-column flow, SVG text, visually hidden `.sr-only` text, hidden, `aria-hidden` and closed `<details>` content, headings a collapsed panel clips away, non-heading text set above 20% of the viewport width (watermarks) and large non-heading text inside links, buttons and labels. Fix: line-height 1.14–1.2 on wrapped headings | Review / P2–P3 |
| `peer-column-alignment` | In equal-height sibling columns, equal-height media at the same position (also a single image wrapped in `picture`, `a` or `figure`) start at different heights (P2), or same-kind footers (action, ruled or filled block) end at different heights (P3) | Review / P2–P3 |
| `heading-only-column` | A side-by-side split under `main` where one column holds only an h1–h4 (no media, controls, inline SVG or CSS background art), the sibling holds at least three text elements, the short column's content is at most 40% of the sibling's height and at least 200 px stays empty; sticky columns, vertically centred, RTL and transformed layouts are excluded | Review / P3 |
| `spacing-rhythm` | Repeated vertical siblings have an outlier gap, reported per page; open and closed `<details>` are separate stacks | Review |
| `section-content-alignment` | Leading headings in equivalent section containers use different text-start edges, including nested padding | Review / P2 |
| `section-column-alignment` | Internal right-column starts shift between two sections with matching outer content edges; measured pair lines and gutter values. Splits inside a card (an `article`, or a box bordered on all sides or a rounded filled surface that repeats beside siblings of the same kind) are the card's own layout and are skipped; a single panel around a section's columns is still compared | Review / P2 |
| `section-edge-alignment` | Main sections deviate from the repeated content edge | Review |
| `control-text-centering` | Explicitly centered, icon-free button label is offset | Review |
| `control-label-alignment` | Centered toolbar hit areas have uneven single-line label midpoints | Review |
| `text-overlap` | Direct sibling text rectangles intersect | Review |
| `shared-panel-width` | Related surfaces in one column have different widths, even across separate containers/classes | Review |
| `shared-panel-axis` | Equivalent-width surfaces shift away from the repeated horizontal center | Review |
| `shared-panel-content-inset` | Aligned panel edges conceal different left padding/border insets | Review / P3 |
| `control-height-consistency` | Comparable input/select/button controls in one centered row have unequal heights | Review |
| `form-field-width` | Stacked inputs/selects in equivalent form wrappers end at different right edges | Review |
| `cross-page-style-drift` | Equivalent shared navigation labels/styles differ across pages | Review |
| `touch-target-comfort` | Standalone controls are smaller than configured comfort size | Review / P3 |
| `a11y-*` | Selected axe checks: contrast, target minimum, names, labels, alt text, headings, main landmark | High |

There is no arbitrary “design quality” score and no assumption that every gap must be a multiple of 8px. The report inventories existing typography, colors, radii and spacing. Repeated patterns provide a baseline; medium-confidence findings must be visually checked before implementation. A 44px comfort target is **not** treated as a WCAG AA failure. axe separately evaluates WCAG minimum-target rules and exceptions.

The scanner does not know your source files, so it provides actual DOM selectors, viewport dimensions, measured values, document-coordinate bounding boxes, screenshots, recommendations and acceptance criteria. HTML, `AGENT-REPORT.md` and JSON retain all evidence occurrences. The shorter legacy `REPORT.md` shows up to 16 evidence records per group.

## Standalone report

Every new scan produces a **single offline HTML file** containing all screenshots, SVG alignment lines, a hypothetical 12-column reference, and review notes. Select a page and viewport, switch overlays, inspect at actual size, filter priorities, and jump from a measurement to its screenshot. The agent Markdown is also downloadable from the HTML. No server, original artifact folder, CDN or internet connection is needed.

Generate the same pair from an older saved scan without revisiting the website:

```bash
npm run report -- reports/older-run
# Optional reference settings; use --columns 0 to omit the column reference:
npm run report -- reports/my-run --columns 12 --gutter 24
```

Existing `REPORT.html` or `AGENT-REPORT.md` files are refused to preserve exports. Each JPEG is embedded once; SVG vector templates reuse the selected image at display time. Notes include every occurrence, selectors, actual/expected values, confidence, recommendations and acceptance criteria. `AGENT-REPORT.md` links to captures inside the companion HTML; raw DOM JSON is optional for that handoff. Capture warnings and failed pages remain visible. A hypothetical grid is not proof of Bootstrap usage or an automatic defect.

## Leading text alignment across sections

`section-content-alignment` compares the first unambiguous H1/H2 of independent semantic
sections under main. Each section gets one vote, even through `display: contents` wrappers.
At least three comparable section containers and a 60% majority (at least two) are required.
A heading at x=128px against peers at x=64px is reported as a 64px offset, even when every
section/background spans the full viewport. Evidence includes the heading crop, reference
headings and nested left-padding values. The first crop focuses on the outlier.

Centered/right-aligned/RTL headings, right-hand columns, positioned/transformed content,
ambiguous grids of card headings and differently sized outer containers are excluded.
Centered narrow prose and small bordered callouts do not establish the page's text rail.
This is a review candidate: same-width intentionally inset sections may still be flagged.
It measures heading content-box starts, not individual glyph shapes; it needs semantic
section/region boundaries and does not infer intent from arbitrary div-only layouts.

## Internal columns across sections

`section-column-alignment` compares consecutive eligible two-column grid/flex layouts
inside independent semantic sections under the same main landmark. Their outer left/right
content edges must agree within `alignmentTolerance`. A difference in right-column start
is a P2 review candidate even if only two sections are present: this rule does not infer a
majority or decide which section is correct. It can catch photo/copy columns and CTA/FAQ
columns with different proportions or gutters, even when wrappers are transparent.

Evidence includes both column selectors and boxes, x-coordinates, signed offset, left-column
width, measured gutter, section and layout selectors. Plain-English notes give the absolute
difference and recommend a shared column template/gutter or intentional spans. The alignment
SVG projects both measured lines through the two sections in dashed red. These lines are
separate from the three-anchor repeated rails and from the hypothetical 12-column overlay.

Only substantial two-child grid/flex layouts are eligible (frame height >=160px, each column
>=22% of frame width and >=80px high, frame/section >=60% of main width, gutter <=18%,
vertical column overlap >=50%). Each independent section supplies at most one unambiguous
outer split. Different outer widths, sidebar/navigation roles, positioned/transformed/RTL
ancestors, overlapping sections and stacked mobile layouts are skipped. So is a split inside a card
between the layout and its section: an `article`, or a box bordered on all four sides or a rounded
box with a background that repeats beside siblings of the same kind. A project card's
image/description split is the card's layout, not a column of the section. A single such panel
wrapping a section's columns is not a card and is still compared. Data is reused from
the existing capture: at most 128 candidate splits and 40 ancestry levels; only consecutive
eligible pairs are compared, with no all-element pairwise search or additional browser calls.

Different editorial ratios can legitimately be reported. Review both crops and the alignment
overlay; keep a documented intentional variant if appropriate. Do not center or offset a
heading alone to conceal a different grid. More than two columns, div-only page sections,
CSS layouts with missing structural wrappers and inner text padding inside an otherwise
aligned column are outside this rule's scope.

## Shared layout relationships

The panel rules compare **visible surfaces rather than class names**. A welcome panel, an information card and a composer can belong to the same visual column even when they are in different DOM wrappers. Evidence lists width, left edge, right edge, horizontal center, inner content edge and CSS max-width. The report also lists matching sampled widths: e.g. a desktop/tablet mismatch that disappears on mobile is one finding with mobile reference evidence, not three unrelated tickets.

Automatic grouping is conservative: at least three rounded/bordered, padded panels, a shared ancestor below the document body, substantial horizontal overlap, similar widths (minimum/maximum ratio >=0.72) and a repeated reference value. Candidate groups are limited to 24 surfaces, with a bounded search over the 32 most recent groups. Side-by-side columns, nested surfaces, aside/navigation/footer panels, positioned/transformed elements and ordinary prose blocks are excluded. The majority width is not automatically the correct width; the implementation agent must choose the intended layout. Transparent containers, pairs of only two panels and different DOM structures across breakpoints may be missed.

## Visual alignment guides

Export measured guide lines over the **saved screenshots**, without another production visit:

```bash
npm run guides -- reports/my-run
# Also draw a hypothetical 12-column grid with 24px gutters:
npm run guides -- reports/my-other-run --columns 12 --gutter 24
```

This separate export command writes `GUIDES.md`, `guides/*.svg` and `guides/index.json`. Open the SVG files directly in a browser; the screenshots are embedded, so no server/network is required. The `guides/` directory must not already exist. Choose column options on the first export for that run. New scans include overlays inside `REPORT.html`; this command exports individual SVG files as well.

- Green: repeated outer edges.
- Blue dashed: repeated horizontal centers (vertical axis lines).
- Purple dotted: repeated content-box edges after padding/borders.
- Red rectangles: evidence for existing layout review findings, clipped to measured scroll bounds. Baseline peers can also appear.

The measured guides use three independent anchors within `alignmentTolerance`, with nested wrappers excluded from duplicate votes. They include transparent semantic sections and major headings, and show at most 18 strongest lines. The guide index records supporting selectors. This is an observed alignment map, not a new automatic off-grid failure rule; existing geometry rules provide the findings. The current exporter draws vertical guides, not horizontal baseline/row grids.

The optional columns are a **reference**, not a claim that Bootstrap or a 12-column grid was detected. The container is inferred from the widest compared panel, otherwise the main content box, otherwise the viewport. Review this choice before judging alignment. Gutters are explicit; the exporter never labels a page defective solely for disagreeing with a hypothetical grid. The screenshot coordinates remain CSS pixels; a 140px legend is added above the image.

Content-inset checks compare the **content-box left edge**, not actual glyph positions, and skip centered/right-aligned/RTL panels. Icons or nested grids can intentionally move text further inward. Control-height checks skip textareas, icon-only buttons and compact choice inputs; form-width checks compare vertical peers in matching wrapper families. Intentional variants can be excluded using `ignoreSelectors`; individual checks can be disabled by rule ID. All these relationships use the configurable `alignmentTolerance` (default 4px).

## Page discovery

The homepage and the supplied target are always requested; explicit `include` routes are pinned. Selection then favors a mix of listing, detail, location, information and form pages. Sources: up to three same-origin sitemap documents and up to three rendered-page link probes. Linked pages receive a small preference over sitemap-only pages. Remaining candidates and selection rationale are retained in JSON.

Route categories are heuristics, not an understanding of application semantics. Review selection and use `include`/`exclude` for important templates. Query strings and fragments collapse to one route; filtered search states and hash-based routers need a separate state-aware extension. Use the canonical HTTPS origin: redirects to another origin (including a different `www` hostname) are reported as coverage failures.

Known action paths, APIs, external URLs, assets and sensitive query parameters are excluded. No controls are clicked or forms submitted. Normal page JavaScript/resources still run in the browser. Use only sites you intend to audit and remember that ordinary page loads can write their own analytics/session data. The CLI is not a sandbox or an SSRF-protected multi-tenant service; local HTTP targets are intentionally supported for testing.

## Configuration

Start from [design-verifier.example.json](../design-verifier.example.json). Unknown keys and invalid bounds are rejected.

| Setting | Default | Meaning |
| --- | --- | --- |
| `maxPages` | 6 | Total selected pages, including pinned pages; 1–30 |
| `concurrency` | 2 | Capture workers; 1–4 |
| `viewports` | 1440×1000, 768×1024, 390×844 | 1–6 named width profiles |
| `include` | `[]` | Required same-origin routes/URLs; count must fit maxPages |
| `exclude` | `[]` | Path-prefix exclusions |
| `ignoreSelectors` | `[]` | Ignore matched subtrees in layout and axe checks |
| `disabledRules` | `[]` | Rule IDs from the table, e.g. `touch-target-comfort` |
| `alignmentTolerance` | 4 | Geometry tolerance in CSS pixels |
| `minTouchTarget` | 44 | Comfort heuristic, configurable 24–60px |
| `timeoutMs` | 20000 | Navigation/screenshot timeout; 1000–60000 |
| `settleMs` | 650 | Wait after initial resource loading and scroll warmup |
| `maxElements` | 2500 | Maximum visible elements measured per capture |
| `maxScrollHeight` | 14000 | Scroll-warmup and screenshot height cap |
| `maxCandidates` | 300 | Discovery candidate cap |
| `axe` / `sitemap` | `true` | Enable accessibility checks / sitemap discovery |

Example targeted config:

```json
{
  "maxPages": 4,
  "include": ["/firmy", "/dolacz", "/dla-firm"],
  "ignoreSelectors": [".intentional-carousel"],
  "disabledRules": ["touch-target-comfort"]
}
```

Global defaults still apply for omitted keys. CLI `--pages`, `--concurrency`, `--no-axe` and `--no-sitemap` override the file. `--help` lists options.

## Artifacts and repeatability

```text
reports/<run>/
  REPORT.html            Standalone visual report, embedded JPEGs/SVGs/notes
  AGENT-REPORT.md         Complete implementation report, all occurrences
  REPORT.md              Shorter Markdown preview, up to 16 records/group
  report.json            Full findings, inventory, discovery and snapshots
  run-config.json        Effective target and config
  screenshots/*.jpg     Actual rendered-page evidence
  snapshots/*.json      DOM geometry/styles and diagnostics per capture
```

Findings have deterministic IDs for grouping across runs when the component signature is unchanged. Baselines, measurements and evidence paths are explicit. Node/Chromium version, timestamp, viewport, locale, timezone and rendering preferences are stored. Production content can change between captures; this is a sampled audit, not a pixel regression baseline.

Exit codes: **0** completed, **1** requested priority gate failed, **2** invalid config or fatal runtime error, **3** partial capture or unavailable accessibility scan. Capture failures retain the completed report. A capture that fails with a renderer crash (`Page crashed`, `Target crashed`, `Unable to capture screenshot`, `Target page, context or browser has been closed`) is retried once in a fresh browser context. If the browser itself is gone, the remaining captures are recorded as failures and the report is still written. When captures still fail, the CLI prints `INCOMPLETE` with every page and viewport that was not measured: a finding count from such a run does not cover them. Stopping a process may leave only per-page evidence; use a new directory for the next run.

## Performance and limits

One Chromium process, bounded workers, cached contexts per worker/viewport, one batched DOM read and a selected axe rule set. Fonts, CSS and images remain enabled to preserve the design. No unbounded crawl, infinite scrolling, `networkidle` wait or paid vision/model call. Navigation, fonts, loading, axe, scrolling, element count and screenshot size each have limits. Long pages generate explicit truncation warnings. Layout relationship checks reuse the captured DOM and do not require extra page visits, screenshots or AI requests. `analysisDurationMs` records local rule evaluation plus style inventory separately from browsing.

Initial public page states only. No full menu/dialog/hover/focus/error-state testing, text zoom, dark theme, nested scroll traversal, authentication, iframe/shadow-DOM geometry or subjective composition review. Resource counters and observed layout shifts are diagnostics, **not Lighthouse or Core Web Vitals results**. Some captured DOM elements can lie outside the screenshot cap or behind an overlay. Medium-confidence rules can flag intentional variants; inspect the evidence.

## Development and validation

```bash
npm run typecheck
npm test
npm run build
npm audit --omit=dev
```

Tests exercise URL filtering, template diversity, thresholds, intentional-layout exclusions, cross-container panel widths/axes/insets, form widths, control heights, matching breakpoint references and report escaping. Local Chromium integration fixtures seed geometry/contrast failures, verify CSP-compatible accessibility analysis and real cross-container measurement, record screenshots, handle a 503 page and check refusal to overwrite output. They do not access production.

Production and tests execute compiled JavaScript: this avoids transform helpers leaking into serialized Playwright browser functions. `tsx` is used only to run TypeScript test files.

Add a rule in `src/rules.ts` or `src/layout-rules.ts`, a browser measurement in `src/collect.ts` when needed, and a fixture demonstrating both a true failure and the closest intentional counterexample. No changes are ever made to the scanned website by the auditing code.

Method references: [Playwright browser contexts](https://playwright.dev/docs/api/class-browser#browser-new-context), [axe-core](https://github.com/dequelabs/axe-core), [WCAG 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).
