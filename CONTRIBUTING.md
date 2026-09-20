# Contributing

Start with [the architecture guide](docs/architecture.md) and [rule reference](docs/reference.md#what-is-checked).

## Set up

```bash
npm ci
npm run browsers
npm run typecheck
npm test
npm run demo
```

Use Node 20.19+; CI exercises Node 22 and 24 on Ubuntu. Tests use local fixtures and temporary directories. They must not crawl live production sites or depend on credentials.

## Propose a change

Keep changes focused. For a detector, include a small fixture that reproduces the defect and a nearby intentional layout that must remain unflagged. Reuse existing captured measurements where possible; avoid site-specific selectors and unbounded DOM comparisons. Explain false-positive tradeoffs and update the rule documentation.

Compile browser-executed code with `tsc`. Helpers introduced by other TypeScript transforms may not exist in Playwright's page context or the serialized report client.

Before opening a pull request:

```bash
npm run typecheck
npm test
npm audit --omit=dev
```

Include the problem, resulting behavior, validation and material limits in the PR description. Do not commit `node_modules/`, `dist/`, ordinary reports, credentials or internal task logs. Public documentation assets must use the fictional demo; [regeneration instructions](examples/README.md#regenerate-documentation-screenshots) are provided.

## Report a bug

Include the tool and Node versions, OS, effective config, command/exit code, expected vs observed result and a minimal HTML/CSS fixture. For a false positive, explain why the compared elements intentionally differ. For a missed issue, identify the edges/spacing that should match. Redact private data from screenshots and DOM snapshots before posting them.

If changing only documentation, check local links and run any commands you introduce against the demo. Avoid claims of complete WCAG compliance, Bootstrap detection or guaranteed performance.
