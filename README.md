# Design Verifier

**Find the small layout inconsistencies that make a website feel unfinished.**

Give it a URL. It opens representative pages with Playwright, measures their layout at desktop, tablet and mobile widths, and produces an offline visual report plus an implementation brief for your coding agent.

[![CI](https://github.com/bartek-filipiuk/design-verifier/actions/workflows/ci.yml/badge.svg)](https://github.com/bartek-filipiuk/design-verifier/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.19-335b46)](https://nodejs.org/)

[Quick start](#quick-start) · [Try the demo](#try-it-without-a-website) · [Documentation](docs/README.md) · [Instrukcja po polsku](docs/pl/README.md)

![Design Verifier showing a captured page, alignment guides and actionable review notes](docs/images/report-desktop.png)

*Actual report from the included fictional demo. The narrower welcome panels and wider composer are intentionally inconsistent.*

## What it catches

| Question | What gets measured |
| --- | --- |
| Why does the chat box look wider than the panels above it? | Widths, left/right edges, center axes and CSS max-width across related surfaces |
| Are these sections actually aligned? | Repeated section edges, row positions and inferred vertical alignment guides |
| Why does the content feel uneven? | Padding, content insets, repeated gaps and outlier component styles |
| Do form controls line up? | Stacked field widths, same-row control heights and centered label positions |
| Does the layout hold up on mobile? | Horizontal overflow, content cut off past the screen edge, columns squeezed until words stack, clipped or overlapping text, broken loaded images and target comfort |
| Is the text comfortable to read? | Characters per line in wrapped prose, including answers inside closed native `<details>` accordions, and wrapped headings set so tight that accents (Ó, Ż, Ś) hit the line above |
| Are shared components consistent between pages? | Shared navigation styles, plus an inventory of observed typography, colors and spacing |

Section-heading alignment also looks **inside** nested containers: equal full-width sections can still put their text on different rails. It reports the actual text-start coordinates and the shared reference edge.

Internal column checks also compare two-column sections that share outer margins: different column proportions or gutters can shift the text beside photos, CTAs and FAQs. The report shows both coordinates, the pixel difference and dashed red projection lines; neither section is assumed correct.

Selected axe-core accessibility checks complement the geometry checks. Findings include DOM selectors, measured values, screenshots, confidence, a suggested fix and acceptance criteria. **Medium-confidence findings need review:** an intentional variant can be geometrically different.

## Quick start

Requires **Node.js 20.19+**, npm and Chromium installed through Playwright. Linux is the locally verified platform; CI checks Node 22 and 24 on Ubuntu.

```bash
git clone https://github.com/bartek-filipiuk/design-verifier.git
cd design-verifier
npm ci
npm run browsers

npm run scan -- https://your-site.com
```

Replace `https://your-site.com` with your site's canonical URL. On a fresh Linux machine, use `npx playwright install --with-deps chromium` if browser system libraries are missing.

The CLI prints two paths:

```text
Visual report: …/reports/<run>/REPORT.html
Agent report:  …/reports/<run>/AGENT-REPORT.md
```

1. Open `REPORT.html` in a browser. Select a page and viewport, then compare the original capture, measured lines or column reference.
2. Read each note's **What we found**, numbered screenshot crop, **What to change** and **Done when**. Match the numbers to the measurements; use **Open full screenshot** for context.
3. Give `AGENT-REPORT.md` and `REPORT.html` to the agent working in your website's source repository.

The HTML includes its screenshots, SVG overlays and notes. You can move or share that one file and use it offline. No API key, hosted AI service or report server is required. The scanner runs locally; the target site's normal scripts and network requests still execute during capture.

## Try it without a website

```bash
npm run demo
```

This starts a fictional two-page site on `127.0.0.1`, scans it at three widths, writes a report and stops the server. It deliberately includes mismatched panel widths, padding, field widths and control heights.

Already cloned the repo? Open **[docs/demo/REPORT.html](docs/demo/REPORT.html)** locally to explore a saved demo, or read its **[agent report](docs/demo/AGENT-REPORT.md)** directly on GitHub. GitHub's file viewer displays HTML source; download the file or open your local copy in a browser.

## A few useful commands

```bash
# Quick layout-only review: 3 pages × 2 widths, no axe or sitemap
npm run scan -- https://your-site.com --config examples/quick.json

# Standard audit: up to 6 pages × 3 widths
npm run scan -- https://your-site.com --output reports/first-review

# Include specific routes: edit this config to match your website first
npm run scan -- https://your-site.com --config examples/targeted.json

# Export individual SVGs from a saved run, with a 12-column reference
npm run guides -- reports/first-review --columns 12 --gutter 24

# Show every CLI option
npm run scan -- --help
```

Use a **new output directory for each scan**. Omitting `--output` creates a timestamped directory. See [CLI workflows](docs/usage.md) for CI gates, exports from older scans and repeat reviews.

## Read the layout, then make the decision

![A hypothetical 12-column grid over the demo, with the measured width finding alongside it](docs/images/report-columns.png)

Green lines mark repeated outer edges, blue marks centers, and purple marks content edges. Red boxes locate layout-review evidence, including reference peers. The **12-column overlay is a hypothetical reference**, not detected Bootstrap and not a pass/fail rule.

There is no subjective “design score.” The tool measures consistency in the rendered page; it does not decide your design intent, redesign the site or edit source code. It samples public initial states. Menus, dialogs, authenticated flows, interaction states and a complete accessibility review require separate checks. See [coverage and limits](docs/reference.md#performance-and-limits).

## Built for bounded local runs

- One Chromium process, two capture workers by default, reusable contexts per viewport.
- Bounded page discovery, waits, DOM samples and screenshot height.
- One batched DOM collection per capture; geometry checks reuse saved measurements.
- Each JPEG is embedded once in the HTML; SVG templates reuse it when displayed.

The included [demo summary](docs/demo/summary.json) shows the sample's actual finding counts. Timing varies with the target, machine and network; this project does not claim a Lighthouse or Core Web Vitals benchmark.

## Documentation

| Guide | What's inside |
| --- | --- |
| [Usage](docs/usage.md) | Install, scan, options, local development, CI exit codes, repeat audits |
| [Reports](docs/reports.md) | Screenshots, overlays, evidence, priorities, agent handoff |
| [Technical reference](docs/reference.md) | Every rule, config setting, discovery behavior and known limit |
| [Examples](examples/README.md) | Ready-to-edit configs, local demo, sample agent prompt |
| [Troubleshooting](docs/troubleshooting.md) | Chromium setup, redirects, incomplete scans, false positives |
| [Architecture](docs/architecture.md) | Pipeline, module map, performance bounds and extension points |
| [Polski przewodnik](docs/pl/README.md) | Instalacja, pierwszy skan i praca z raportem po polsku |

## Contributing

Bug reports with a small reproduction are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). Tests use local fixtures; they do not scan production websites.

```bash
npm run typecheck
npm test
```

Built with [Playwright](https://playwright.dev/) and [axe-core](https://github.com/dequelabs/axe-core).
