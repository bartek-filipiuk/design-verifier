# Usage

[Documentation index](README.md) · [Report guide](reports.md) · [Troubleshooting](troubleshooting.md)

## Install

```bash
git clone https://github.com/bartek-filipiuk/design-verifier.git
cd design-verifier
npm ci
npm run browsers
```

Use Node.js 20.19 or newer. Browser binaries are separate from npm packages, so the browser installation step matters. On Linux, `npx playwright install --with-deps chromium` also installs browser system dependencies. See the [official Playwright browser instructions](https://playwright.dev/docs/browsers).

The repository is the supported installation method. It is not currently published as an npm package; `npx design-verifier` is not the documented installation path.

## First scan

```bash
npm run scan -- https://your-site.com --output reports/first-review
```

Replace the URL with your own site's canonical origin. Default coverage is up to six representative pages, each at desktop 1440×1000, tablet 768×1024 and mobile 390×844. The homepage is included. The scanner considers rendered links and sitemaps, then favors different page types over many copies of one template.

Open `reports/first-review/REPORT.html` using your file manager or browser's **Open File** command. Optional platform commands:

```bash
# Linux
xdg-open reports/first-review/REPORT.html
# macOS
open reports/first-review/REPORT.html
```

On Windows PowerShell: `Start-Process .\reports\first-review\REPORT.html`.

Each output directory must be new. For repeated scans, omit `--output` to get timestamped directories, or use a new name such as `reports/after-container-fix`.

## Demo and local development

```bash
# No external website required; server starts and stops automatically
npm run demo

# Predictable output path for your first demo run
npm run demo -- --output reports/my-demo

# Audit an app you have already started locally
npm run scan -- http://localhost:3000 --pages 3 --no-sitemap
```

HTTP localhost targets are supported. The target app must be running before scanning. The supplied demo includes two fictional routes and six captures; [the fixture guide](../examples/README.md#fictional-demo) explains its deliberate faults.

## Scan options

| Flag | Meaning |
| --- | --- |
| `--output`, `-o <dir>` | New destination directory; defaults to `reports/<host>-<timestamp>` |
| `--config`, `-c <file>` | JSON config; [all keys and defaults](reference.md#configuration) |
| `--pages <1..30>` | Maximum selected pages; default 6 |
| `--concurrency <1..4>` | Capture workers; default 2 |
| `--no-axe` | Omit selected accessibility checks |
| `--no-sitemap` | Discover through rendered links and explicit routes |
| `--fail-on <P1\|P2\|P3>` | Exit 1 if findings meet this priority or higher |
| `--help`, `-h` | Print help |

The `--` after an npm script passes subsequent flags to the CLI. CLI flags override corresponding config values. Unknown config keys and invalid values are rejected.

For frequent use without recompiling:

```bash
npm run build
node dist/cli.js https://your-site.com --pages 4
```

## Choose the pages and widths

Copy [examples/targeted.json](../examples/targeted.json) and replace the routes with your site's actual paths:

```json
{
  "maxPages": 4,
  "include": ["/pricing", "/contact"],
  "exclude": ["/admin", "/account"],
  "viewports": [
    { "name": "desktop", "width": 1440, "height": 1000 },
    { "name": "mobile", "width": 390, "height": 844 }
  ]
}
```

```bash
npm run scan -- https://your-site.com --config examples/targeted.json
```

`include` pins eligible same-origin routes. `maxPages` must fit the homepage, supplied target and all unique included routes. `exclude` matches path prefixes; excluded routes are not captured even if also included. Query strings and fragments are collapsed, so filter states and hash-router screens are not distinct pages. Use the report's coverage table to confirm the sample.

To suppress intentional variants, use `ignoreSelectors` for a subtree or `disabledRules` for a detector. Start with narrow selectors and review the effect; ignoring a subtree also removes its accessibility evidence.

## Export saved evidence

New scans already produce `REPORT.html` and `AGENT-REPORT.md`. For an older scan that has `report.json` and `screenshots/` but no bundle:

```bash
npm run report -- reports/older-run
```

This command makes no production requests and refuses to overwrite either bundle file. To try different column settings, copy `report.json` and `screenshots/` into a fresh directory, then run:

```bash
npm run report -- reports/copied-evidence --columns 8 --gutter 16
```

`--columns` accepts 0–24 (0 disables the reference); `--gutter` accepts 0–80 CSS px. If the container is too narrow for that grid, the HTML disables the column option and still shows measured alignment. The default HTML uses 12 columns and 24px gutters.

To export standalone SVGs as well:

```bash
npm run guides -- reports/first-review --columns 12 --gutter 24
```

This writes `GUIDES.md`, `guides/index.json` and `guides/*.svg`. The `guides/` directory must not exist. Omitting `--columns` exports measured alignment only. SVGs embed their screenshots and open directly in a browser.

## CI and exit codes

```bash
npm run scan -- https://your-staging-site.com --config examples/ci.json --fail-on P1
```

| Exit | Meaning | Next step |
| --- | --- | --- |
| 0 | Scan completed; requested priority gate did not fail | Review findings; zero does not mean there are none |
| 1 | A finding met the requested priority or higher | Inspect the saved report |
| 2 | Invalid input, existing destination or fatal runtime/export error | Read the terminal error |
| 3 | Failed/incomplete capture or unavailable accessibility scan | Inspect coverage before trusting the result |

Incomplete coverage takes precedence over a priority-gate failure. A P2 gate includes P1 and P2; a P3 gate includes every finding. Medium-confidence candidates can fail a gate too. Capture failures normally retain completed evidence and reports; an early failure may leave only partial files.

The repository's [CI workflow](../.github/workflows/ci.yml) runs local tests and the fictional demo. It does not audit your production website. For your own target workflow, install dependencies and Chromium, run the command above, and retain `reports/` as a CI artifact even when the scan exits nonzero. Consult [Playwright's CI documentation](https://playwright.dev/docs/ci) for runner setup.

## Review, fix, re-scan

1. Confirm coverage and reproduce the candidate at its stated viewport.
2. Fix the shared component/container/token in your website repository.
3. Re-run with the same URL and config into a new output directory.
4. Compare findings, measurements and screenshots. IDs help group unchanged component signatures; this is not an automatic pixel-diff tool.
5. Check interactions and intermediate widths manually; sampled initial layouts do not cover every state.
