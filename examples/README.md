# Examples

[Project README](../README.md) · [CLI guide](../docs/usage.md)

## Ready-to-edit configurations

All JSON files use the same config format as [design-verifier.example.json](../design-verifier.example.json). Unspecified keys inherit defaults.

| File | Purpose | Tradeoff |
| --- | --- | --- |
| [quick.json](quick.json) | Three pages, desktop/mobile, no axe or sitemap | Fast geometry review with reduced coverage |
| [targeted.json](targeted.json) | Pin `/pricing` and `/contact`, exclude account/admin paths | Replace these routes and ignored selectors with yours |
| [ci.json](ci.json) | Four pages, two widths, accessibility enabled | Bounded staging audit; combine with `--fail-on` |
| [demo.json](demo.json) | Two local fictional routes, three widths | Used automatically by `npm run demo` |

```bash
npm run scan -- https://your-site.com --config examples/quick.json
npm run scan -- https://your-site.com --config examples/targeted.json
npm run scan -- https://your-staging-site.com --config examples/ci.json --fail-on P1
```

## Fictional demo

```bash
npm run demo
```

The script serves [site/index.html](site/index.html) and [site/join.html](site/join.html) on a temporary loopback port, runs an ordinary audit and closes the server. Buttons do not submit anything. There are no external assets, trackers or third-party services.

Deliberate inconsistencies in [site/style.css](site/style.css):

- Home: two welcome panels cap at 688px, while the composer can reach 768px.
- Home: the suggestion panel has a different left padding.
- Join: the phone input is 60px high while its adjacent button is 48px.
- Join: the town field is 28px narrower than its two peers.

The saved [demo summary](../docs/demo/summary.json) records what was actually detected. The [interactive HTML](../docs/demo/REPORT.html) and [agent Markdown](../docs/demo/AGENT-REPORT.md) contain the complete public example.

## Regenerate documentation screenshots

```bash
# Choose a new report directory each time
npm run demo -- --output reports/docs-refresh
npm run docs:assets -- reports/docs-refresh
```

The asset script copies only the demo HTML and agent Markdown, writes a small summary and captures four report views with Chromium. It updates `docs/demo/` and `docs/images/` intentionally. It requires the six-capture fictional localhost demo, so an ordinary production report is rejected. Images are real browser screenshots, not mockups.

## Agent prompt

[agent-prompt.md](agent-prompt.md) is a copyable handoff template for the agent implementing fixes in your website repository.
