# Troubleshooting

[Documentation index](README.md)

## Chromium executable is missing

Run `npm run browsers` after `npm ci`. npm installs Playwright's library; browser binaries are a separate download. Re-run browser installation when updating Playwright.

## Chromium cannot start on Linux

Run `npx playwright install --with-deps chromium` to install browser system dependencies. This may require administrator privileges. See [Playwright's browser documentation](https://playwright.dev/docs/browsers). Do not work around missing libraries by disabling arbitrary browser security settings.

## The output directory already exists

Use a new `--output` path, or omit the flag for a timestamped run. Evidence from separate scans must not be mixed. `report` also refuses an existing `REPORT.html` or `AGENT-REPORT.md`; `guides` refuses an existing `guides/` directory. For a fresh export, copy `report.json` and `screenshots/` into a new directory.

## A page redirects off origin

Use the final canonical URL, including the correct `www` hostname and protocol. The crawler stays on the supplied origin. Login redirects or cross-origin migrations are reported as coverage problems rather than silently scanned.

## Included pages are missing or maxPages is too small

`maxPages` must accommodate the homepage, supplied target and all unique `include` routes. `exclude` is a path-prefix filter and wins over inclusion. Known action/API paths and assets remain ineligible. Review the coverage table and candidate list in `report.json`.

## Exit 0, but there are findings

Without `--fail-on`, findings do not make the CLI fail. Exit 0 means the scan completed. Use `--fail-on P1`, `P2` or `P3` to add a priority gate. An incomplete capture exits 3 and takes precedence over the gate.

## The scan is slow

Start with `examples/quick.json`: fewer pages/viewports and no axe or sitemap. The tradeoff is reduced coverage. Keep images/fonts/CSS enabled for trustworthy layout measurements. More concurrency can increase memory and contention; the supported range is 1–4, default 2. `analysisDurationMs` separates local rule evaluation from the much larger browser/network cost. Overall timing excludes final report serialization.

## The report looks empty or a screenshot is cut short

Check failed requests, navigation errors, DOM caps, screenshot-height caps and coverage warnings. The scanner does a bounded load/font wait and scroll warmup. Cookie banners, loading skeletons and nested scroll areas may obscure content. Increase `settleMs`, `timeoutMs`, `maxElements` or `maxScrollHeight` only when needed and within the [documented bounds](reference.md#configuration).

The scanner does not click consent dialogs, log in or traverse nested scrolling. A bounded public initial-state scan cannot capture every SPA state.

## It flags an intentional design choice

Review the screenshot and comparison group. A medium-confidence finding can be an intentional variant. Use a specific `ignoreSelectors` entry for that subtree, or `disabledRules` for a rule you do not want. Keep the decision in your project notes. Do not widen global tolerance just to hide one intentional difference.

## It misses a visible inconsistency

Heuristics are conservative. Shared-panel checks need at least three comparable visible surfaces; transparent wrappers, only two peers, positioned elements and major DOM changes between breakpoints may be missed. Content-inset checks measure boxes rather than glyph positions. Submit a small local HTML/CSS reproduction and say which edges should match.

## The 12-column overlay looks wrong

It is hypothetical, using an inferred container and explicit gutters. The site may use another grid or none. Start with measured alignment lines. For a different reference, export into a fresh directory with `--columns` and `--gutter`; a grid wider than its available container cannot be displayed.

## GitHub shows HTML source instead of the report

Download the HTML or open it from your local clone. The report is a browser document, not a GitHub Markdown preview. JavaScript must be enabled for its controls. All images and vectors are embedded, so moving the file does not require copying screenshots. The companion Markdown is also readable directly on GitHub.

## I need help debugging

Include tool version, Node/OS, effective config, exit code, expected vs actual behavior and a minimal fixture. Avoid posting full production snapshots containing private data. [CONTRIBUTING.md](../CONTRIBUTING.md) describes a useful bug report.

## Section backgrounds align, but their headings do not

Use `section-content-alignment`: it checks leading text edges inside transparent/nested
wrappers separately from section outlines. The report names the heading, its x-coordinate,
the repeated reference edge and the offset. Inspect cumulative padding on the content
wrapper before changing the heading alone. Two sections alone cannot establish a majority.

## The outside edges align, but photo/copy or CTA/FAQ columns do not

Use `section-column-alignment`. It compares internal column starts in eligible two-column
sections, including pairs with no majority rail. Read both x-coordinates, gutter values and
the dashed red lines in the alignment overlay. Decide whether to use a common grid template
and gutter or retain an intentional ratio variant; the earlier section is not automatically
correct. Single-column mobile layouts do not participate. The detector needs semantic
section/region boundaries and two substantial direct grid/flex children.

## The run says 0 findings but also INCOMPLETE

Some captures failed, so the count covers only the pages and viewports that were measured. The
summary line shows `measured/expected captures`, and the INCOMPLETE list names each missing page
and viewport. Renderer crashes are retried once; repeated crashes usually mean the machine is short
of memory (other browsers, builds or scans running at the same time). Close them or lower
`--concurrency`, then run again. Exit code 3 marks such a run in scripts.
