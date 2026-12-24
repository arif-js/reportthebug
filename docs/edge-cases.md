# reportthebug: edge cases

Written Dec 24, 2026.

## Edge cases

The two things that must never fail are catching the bug that already happened and keeping secrets out of the report. Most cases below protect one of those.

### Capture

| Case | How it is handled |
| --- | --- |
| The bug happened before anyone pressed record | The rolling buffer already holds the last few minutes, so Report captures it |
| Tabs left open for hours | The buffer is capped by time and size, and the oldest events drop first |
| Chrome stops the extension’s background worker when idle | The buffer lives in the content script and an offscreen document, not the worker, and is flushed to IndexedDB in chunks |
| Page reload or navigation wipes in page memory | Chunks already flushed survive, so the report spans the reload |
| Requests during the first page load | The capture script is injected at document start |
| Requests from web workers or service workers | Not seen by the page script; the report says so, and deep network mode covers them later |
| Huge or binary responses (images, video, downloads) | Only metadata is kept; bodies are kept for text and JSON under a size cap |
| Cross origin iframes | Captured when the user grants that site; otherwise listed as not captured |
| Canvas or WebGL apps | rrweb canvas capture is off by default because it is heavy; tab video is suggested instead |
| Thousands of repeated console lines | Repeats are grouped with a count, and the log is capped |
| Chrome’s own pages and the Web Store | Extensions cannot run there; the button is disabled with a short reason |
| Incognito windows | Works only if the user allows the extension in incognito |
| Strict content security policy or Trusted Types sites | Main world injection by the extension; tested on strict sites in Phase 1 |

### Privacy

| Case | How it is handled |
| --- | --- |
| Passwords and typed text | Inputs are masked in the replay by default; the user can unmask per site |
| Auth headers, cookies, tokens in URLs | Always stripped, including query values whose names look like tokens or keys |
| Customer names and emails on the page | A “mask all text” option for support work, and a blur tool on screenshots |
| Sending to a public place by mistake | Default output is a local file. Any upload shows where it will go and who can see it first |
| Company rules forbid any upload | An offline mode turns all integrations off |
| Tokens for GitHub and Linear | Kept in the extension’s local storage, never synced, removable in settings |

### Output

| Case | How it is handled |
| --- | --- |
| Video stopped before Report is pressed | It goes with the next report from that tab. It is deleted when the tab closes, when another video starts, or after a day |
| Report too large for email or an issue | Video stays a separate file; data is compressed; a summary plus zip option |
| Report opened years later | Everything is inlined, with no CDN, so it still opens |
| Captured page code tries to run in the viewer | The replay iframe is sandboxed with scripts off, log text is escaped, and the file blocks network calls |
| GitHub has no public API to attach files to an issue | Open question below; the issue gets the summary and the user drags the file in, or a secret gist is offered with a warning that secret gists are unlisted, not private |
| Old report after a format change | The report carries its schema version, and the viewer and MCP upgrade it |
