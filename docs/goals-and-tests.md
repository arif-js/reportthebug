# reportthebug: goals and test cases

## Goal for version 1

A tester presses Report after a bug and gets one HTML file (or a GitHub or Linear issue) that holds the replay, errors, failed requests, steps and device details, with secrets masked. An AI agent reading that report through MCP can name the cause of each seeded bug in the sample apps.

Work loop for every phase: write the tests first, build, run, fix, repeat until every test below for that phase passes.

## Shared code

This repo hosts the shared `capture-core` and `bundle-schema` packages that clickspec also uses. Keep them free of reportthebug only logic, version them with semver, and publish them to npm.

## Test cases

### Unit (Vitest)

1. Rolling buffer keeps only the configured time window and size; oldest events drop first.
2. Buffer survives a simulated page reload through IndexedDB chunks.
3. Masking: inputs, Authorization, Cookie and token like query values never reach the report.
4. Console grouping: 1,000 repeated lines become one entry with a count.
5. Network capture keeps bodies only for text and JSON under the size cap.
6. Timeline merge orders video, replay, logs and requests by `performance.timeOrigin` based time.
7. Report file builder inlines all data; the output has no external URLs.
8. Markdown summary snapshot for a known report.

### Integration (Playwright with the extension loaded)

9. Each seeded bug in the three sample apps (thrown error, failed fetch, broken layout) appears in the report with the right step.
10. Pressing Report 30 seconds after the bug still captures it (buffer).
11. The report opens offline in Chromium, Firefox and WebKit.
12. A captured page containing a script tag runs no script in the viewer (sandbox test).
13. Strict content security policy sample page still captures network and console.
14. GitHub issue creation against a test repo with a test token: title, body and a reachable report.
15. Linear issue creation against a test workspace.
16. Offline mode: no network calls leave the extension at all.

### MCP

17. `get_report_summary`, `get_errors`, `get_failed_requests`, `get_timeline`, `get_screenshot`, `find_suspects`, `draft_issue` all return valid results on the seeded reports through the MCP Inspector.
18. `get_errors` maps a minified stack trace to the original file and line using a source map in the sample repo.
19. Masked values stay masked in every MCP answer.
20. Given only a seeded report, Claude names the cause (manual check per seeded bug, logged in the PR).

## Definition of done for version 1

Tests 1 to 19 pass in CI, test 20 is checked by hand for every seeded bug, and a new user files a GitHub issue within two minutes of installing.
