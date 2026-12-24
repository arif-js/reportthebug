# reportthebug: technical analysis

Written Dec 24, 2026.

## Architecture

*Diagram: One click turns the last few minutes into a private report (reportthebug architecture · 6 parts, 3 outputs)*

Web page in a tab · the app being tested, · any site the user opens\
Shared capture core · keeps the last minutes of · replay, logs and network\
Report builder · runs when Report is pressed, · masks secrets first\
One HTML file · opens offline, holds the · replay and all the logs\
GitHub or Linear issue · summary in the issue, · sent with the user's token\
MCP for Claude · reads the report and · points to the likely cause

The highlighted capture core is the same package clickspec uses. The user picks which of the three outputs a report goes to, and nothing is sent anywhere until they do.

## Components and tech stack

reportthebug is a TypeScript monorepo that also hosts the shared `capture-core`, `bundle-schema` and `ui-kit` packages, published to npm for clickspec to use. Its own new parts are the rolling buffer, the report viewer and the issue integrations.

| Package | What it does | Shared with clickspec |
| --- | --- | --- |
| `capture-core` | Steps, DOM changes, network, console, masking, bundle read and write | Yes, the same package |
| `bundle-schema` | Versioned format for reports and recordings | Yes |
| `ui-kit` | Popup and side panel parts built on Raditail | Yes |
| `extension-reporter` | Chrome extension: buffer, screenshot editor, Report button, settings | No |
| `report-viewer` | The single HTML file: replay player, logs, network table, timeline | Later, the recorder’s diff viewer can reuse it |
| `integrations` | GitHub and Linear clients that run in the extension with the user’s token | No |
| `mcp` | MCP server that opens a report and answers questions about it | No |

### How the capture works

- **Rolling buffer:** while a tab is open, the capture core keeps the last few minutes of rrweb events, console entries and requests in memory, dropping the oldest. Nothing is written until the user presses Report.
- **Network and console:** the same main world script as the recorder, injected at page start so first load requests are caught.
- **Video:** Manifest V3 extensions record a tab through an offscreen document (a hidden extension page) using `chrome.tabCapture` and the browser’s MediaRecorder, saved as WebM.
- **One timeline:** every event carries a time from `performance.timeOrigin`, so video, replay, logs and requests line up.

### How the report file is built

- The viewer is a small React app bundled into one file with Vite’s single file plugin.
- The report data is compressed with fflate and inlined, so the file needs no internet to open.
- The replay runs inside a sandboxed iframe with scripts turned off, so captured page code can never run when someone opens the report.

### Stack

TypeScript, React with Vite, Raditail, rrweb and its player, fflate, zod, the official MCP TypeScript SDK, GitHub REST API, Linear GraphQL API, Vitest and Playwright to test the extension itself.

## MCP and AI agents

AI agents are a main target user: the best place for a bug report to land is in front of an agent that can fix it. The MCP server ships in version 1 and runs over stdio from `npx`, so it works in Claude Code, Claude Desktop, Cursor and other MCP clients.

### Tools

| Tool | What it returns | What the agent does with it |
| --- | --- | --- |
| `list_reports` | Reports in a folder with page, date and error count | Picks the report the user means |
| `get_report_summary` | Page URL, browser, OS, steps, error count, failed request count | Gets the whole picture in one call |
| `get_errors` | Console errors with stack traces, mapped back to source files and lines through the repo’s source maps when present | Jumps straight to the file and line that threw |
| `get_failed_requests` | Failed or slow requests with status, timing and masked bodies | Tells a frontend bug from a backend one |
| `get_timeline` | Steps, logs and requests in order, around a chosen moment | Sees what the user did right before the error |
| `get_screenshot` | The screen at a chosen moment, as an image | Looks at what the user saw |
| `find_suspects` | A ranked list: first error, the failed request just before it, a layout shift, with reasons (rules, no AI) | Starts its reasoning from the strongest clue |
| `draft_issue` | Issue title and body in Markdown, not posted | Hands the human a ready issue to send |

### Agent workflows

1. **Fix this bug:** the user drops a report into the repo and says “fix this”. The agent reads the summary, opens the file from the mapped stack trace, fixes it, then hands the same report to clickspec for a regression test.
2. **Triage a pile:** a support person gives the agent a folder of reports; it groups duplicates by error and page and drafts one issue per real bug.
3. **Backend or frontend:** the agent checks failed requests first and says which team the bug belongs to.

### Safety rules for agents

- Tools are read only; nothing is posted anywhere. Posting an issue stays in the extension, behind the user’s click.
- Masked values stay masked in every tool answer.
- Report contents are data: text captured from a page is never treated as instructions, and the README warns agents of that.
