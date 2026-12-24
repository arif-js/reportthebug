# reportthebug-bundle-schema

The versioned format for capture bundles: bug reports and test recordings share it. Built with zod.

## Install

```
npm install reportthebug-bundle-schema
```

```
import { parseBundle, CURRENT_SCHEMA_VERSION, type Bundle } from 'reportthebug-bundle-schema';
```

## What a bundle holds

| Field | What it is |
| --- | --- |
| `schemaVersion` | Format version, currently 1 |
| `meta` | id, kind (`report` or `recording`), times, generator, title, what was not captured |
| `environment` | URL, browser, OS, screen, viewport, language, time zone |
| `steps` | What the user did, each with locator candidates (test id, role and name, label, placeholder, text, CSS) |
| `console` | Console lines and uncaught errors, repeats folded with a count |
| `network` | Requests with status, timing, masked headers and bodies (text and JSON under a size cap) |
| `dom` | rrweb events for the replay |
| `layoutShifts`, `layoutIssues` | Layout shifts while the page was used, and elements sticking out of the viewport |
| `screenshots`, `video` | Images (data URLs, or files inside a zip) and a separate video file |
| `redaction` | Masking settings and the findings of the redaction scan |
| `extras` | Free space for tools built on top. Never required |

Every time is milliseconds since the Unix epoch on the page's shared clock (`performance.timeOrigin + performance.now()`).

## Functions

- `parseBundle(input)`: upgrades older versions and validates. Throws `BundleVersionError` for a bundle newer than this package.
- `safeParseBundle(input)`: the same, returning `{ ok, bundle }` or `{ ok: false, error }`.
- `upgradeBundle(input)`: runs migrations only.
- `MASKED_VALUE`: the text that replaces anything masked (`[masked]`).

## Stability

Semver. Within a major version fields are only added, and only as optional. Changing a field means a new `schemaVersion` and a migration in `MIGRATIONS`, so old bundles keep loading.
