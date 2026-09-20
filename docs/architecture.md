# Architecture

[Documentation index](README.md) · [Contributing](../CONTRIBUTING.md)

The CLI uses rendered DOM measurements and deterministic rules. It does not call a vision model or require an LLM API. An implementation agent consumes its reports separately.

```mermaid
flowchart LR
  URL[URL and config] --> Discover[Bounded page discovery]
  Discover --> Capture[Playwright captures per viewport]
  Capture --> DOM[DOM geometry and styles]
  Capture --> JPEG[JPEG screenshots]
  Capture --> Axe[Selected axe checks]
  DOM --> Rules[Rules and grouped evidence]
  Axe --> Rules
  Rules --> JSON[Structured report]
  JSON --> HTML[Offline HTML and SVG overlays]
  JPEG --> HTML
  JSON --> MD[Agent Markdown]
```

## Module map

| Module | Responsibility |
| --- | --- |
| `src/cli.ts`, `config.ts` | CLI flags, target normalization and bounded config validation |
| `src/discovery.ts` | Same-origin filtering, limited sitemap/link discovery and representative selection |
| `src/audit.ts` | Browser lifecycle, worker queue, capture failures and artifact writes |
| `src/capture.ts` | Navigation, waits, scroll warmup, snapshots, axe and screenshots |
| `src/collect.ts` | One batched in-page DOM collection |
| `src/rules.ts` | Geometry/style checks, grouping and observed vocabulary |
| `src/layout-rules.ts` | Cross-container panels, insets and form/control relationships |
| `src/guides.ts` | Inferred rails, clipped evidence boxes, optional columns and SVG export |
| `src/report.ts` | Markdown preview and escaped captured text |
| `src/review.ts` | Plain-English per-capture notes, numbered evidence and bounded preview crops |
| `src/bundle.ts` | Complete agent report and self-contained HTML serialization |
| `src/report-client.ts`, `report-style.ts` | Offline report controls, image selection and presentation |
| `src/types.ts` | Config, snapshots, findings and evidence contracts |
| `scripts/demo.mjs` | Temporary fictional localhost site and ordinary audit |
| `scripts/docs-assets.mjs` | Reproducible documentation screenshots and sample reports |

## Capture and analysis boundaries

One Chromium process serves a bounded worker queue. Workers reuse contexts per viewport but close pages after capture. Requests keep normal images, CSS and fonts enabled. Public initial states are measured after bounded navigation/font waits and scroll warmup.

The in-page collector batches geometry/style reads. Rule analysis reuses those snapshots instead of revisiting the browser. Shared-panel grouping bounds its neighbor search, ignores nested duplicate surfaces and avoids all-DOM pairwise comparisons. Config limits cover page candidates, selected pages, measured elements, screenshot height, timeouts and workers.

`durationMs` covers capture/analysis before final report serialization. `analysisDurationMs` measures rule evaluation and vocabulary inventory. They are local observations, not standardized performance scores.

## Evidence model

An `AuditReport` contains selection reasons, effective config, runtime versions, snapshots, failures, findings and vocabulary. Each `Finding` has a stable ID for its rule/component signature, severity, confidence, explanation, recommendation, acceptance criteria and every evidence occurrence. IDs are useful for comparisons but are not guaranteed stable when URLs or DOM signatures change.

Evidence records identify a URL, viewport, DOM selector, document-coordinate box, actual/expected values and screenshot/snapshot artifacts. The detector does not invent source-code paths. Matching breakpoints may be included as reference evidence.

## Offline report

`REPORT.html` stores each JPEG once and uses SVG templates for alignment and column views. The main viewer creates the selected SVG image and revokes its previous blob URL. Finding previews reuse the same embedded JPEG with a cropped SVG viewBox and numbered boxes; no additional image files or image-processing service are needed. Crop selection examines the current note's evidence and shows at most six nearby markers. It filters existing findings; no remote service is required in the report viewer.

Captured strings are escaped for Markdown, SVG and embedded JSON. Client UI text is assigned using DOM text APIs. The report's content security policy denies network connections and permits embedded images and its inline controls. Full agent Markdown is included in the payload for download.

## Extension points

Add geometry measurements only when needed in `collect.ts`. Reuse existing snapshots for new rules. Include a positive fixture and the closest intentional counterexample. Keep thresholds configurable and avoid site-specific selectors or hard-coded recommendations about source files.

Browser functions execute from **compiled JavaScript**. Keep them self-contained; transformed TypeScript helpers or Node closures do not exist inside the browser. Build with `tsc`; `tsx` runs test files but is not the production scanner entry point.

## Operational scope

The CLI is a trusted local tool that deliberately accepts localhost targets. It is not an SSRF-protected public scanning service. Discovery excludes known action paths and does not submit forms, but normal target-page JavaScript still executes. No login/session-import feature, interactive state crawler, automatic design fixer or deployment subsystem is provided.
