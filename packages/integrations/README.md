# @reportthebug/integrations

GitHub and Linear clients for reportthebug. They run inside the extension's service worker (and in Node tests) with the user's own token. They use only `fetch`, and every answer from an API is checked with zod.

## Offline mode

Every client sends its requests through `createGuardedFetch`. The guard asks `offline()` before each request. When it says true, the guard throws `OfflineModeError` and nothing leaves. If the check itself fails, the guard treats that as offline. Pass the same `offline` check to every call:

```ts
const offline = async () => (await chrome.storage.local.get('offline')).offline === true;
await sendReportToGitHub({ ...options, offline });
```

## GitHub

```ts
import { GIST_WARNING, parseGitHubRepo, sendReportToGitHub, verifyGitHub } from '@reportthebug/integrations';

const { owner, repo } = parseGitHubRepo('acme/shop')!;
await verifyGitHub({ token, owner, repo });
const out = await sendReportToGitHub({
  token,
  owner,
  repo,
  issue: { title, body, labels },
  report: { filename: 'reportthebug-cart.html', html },
  attachAs: 'gist',
});
```

- `apiBase` defaults to `https://api.github.com`. For GitHub Enterprise Server use `https://HOST/api/v3`.
- GitHub has no public API to attach a file to an issue. With `attachAs: 'gist'` the report goes into a secret gist first and the issue links it. Show `GIST_WARNING` before the user picks this: secret gists are unlisted, not private. With `attachAs: 'none'` the issue says the reporter attaches the file, and the user drags the downloaded report into the issue.
- A gist file over 10 MB fails before any request.
- If GitHub refuses the labels (422), the issue is made once more without them and `labelsDropped` is true.
- If the issue fails after the gist was made, the error message and `details.gistUrl` name the gist so the user can delete it.

## Linear

```ts
import { sendReportToLinear, verifyLinear } from '@reportthebug/integrations';

const { teams } = await verifyLinear({ apiKey });
const out = await sendReportToLinear({ apiKey, teamId: teams[0]!.id, issue: { title, body }, report: { filename, html } });
```

- The key goes in the `Authorization` header as is. A personal API key has no prefix; an OAuth token is passed as `Bearer TOKEN`.
- `endpoint` defaults to `https://api.linear.app/graphql`.
- The report is uploaded first (`fileUpload`, then a `PUT` of the bytes), and the issue description links the uploaded file.

## Errors

Failures throw `IntegrationError` with `service`, `status` and a `message` that can be shown to the user as is. `status` is 0 when no answer came. The GraphQL `errors` array becomes an `IntegrationError` with its first message.

## Tests

```
npx vitest run packages/integrations
```

- Unit tests use a fake fetch and check request shapes, error mapping, both GitHub flows, the Linear upload order and offline mode (goal test 16).
- `test/mock-servers.ts` exports `startMockGitHub()` and `startMockLinear()`, small local servers that act like both APIs and serve uploads back. Point `apiBase` or `endpoint` at them. They are meant for the extension's browser end to end tests too.
- `test/live.test.ts` runs goal tests 14 and 15 against the real APIs only when these are set, and is skipped otherwise:

```
REPORTTHEBUG_TEST_GITHUB_TOKEN=... REPORTTHEBUG_TEST_GITHUB_REPO=owner/name REPORTTHEBUG_TEST_LINEAR_KEY=... REPORTTHEBUG_TEST_LINEAR_TEAM=ENG npx vitest run packages/integrations/test/live.test.ts
```

Each live run leaves one issue in each place (and one secret gist on GitHub).
