# reportthebug-capture-core

Browser capture shared by bug reports and test recordings: steps with stable locators, DOM changes (rrweb), network, console, layout shifts, masking, a rolling buffer that survives reloads, and bundle read and write. It holds no product specific logic.

## Quick start

In the page's own world (needed for console and network), at document start:

```
import { startCapture, createBridgeSender } from 'reportthebug-capture-core';
startCapture(window, createBridgeSender(window), { steps: false, dom: false });
```

In an extension content script (isolated world):

```
import { startCapture, listenBridge, ChunkedBuffer } from 'reportthebug-capture-core';
const buffer = new ChunkedBuffer({ sessionKey: 'tab-12', store, windowMs: 5 * 60_000 });
listenBridge(window, (e) => buffer.push(e));
startCapture(window, (e) => buffer.push(e), { console: false, network: false });
```

When the user asks for a bundle:

```
import { collectEvents, assembleBundle, collectEnvironment, encodeBundleZip } from 'reportthebug-capture-core';
const events = await collectEvents(store, 'tab-12', Date.now() - 5 * 60_000);
const bundle = assembleBundle({ kind: 'recording', events, environment: collectEnvironment(window), generator: { name: 'my-tool', version: '1.0.0' } });
const zip = encodeBundleZip(bundle);
```

## Public API

Everything exported from the package root is public and follows semver.

| Area | Exports |
| --- | --- |
| Start capturing | `startCapture(win, sink, options)` returns `{ stop, dom }`. Options turn `console`, `network`, `steps`, `dom` and `layoutShifts` on or off, each with its own options object |
| Single capturers | `installConsoleCapture`, `installNetworkCapture`, `installStepCapture`, `startDomRecording`, `installLayoutShiftCapture`, `checkLayout` |
| Events | `CapturedEvent` (kinds `step`, `console`, `network`, `dom`, `layout-shift`, `page`), `CapturedEventSchema`, `EventSink` |
| Across worlds | `createBridgeSender(win)`, `listenBridge(win, onEvent)` (validates every message) |
| Buffer | `RollingBuffer`, `ChunkedBuffer`, `IdbChunkStore`, `MemoryChunkStore`, `collectEvents` |
| Masking | `maskUrl`, `maskHeaders`, `maskBodyText`, `maskJsonValue`, `maskSecretsInText`, `maskInputValue`, `isSensitiveName`, `DEFAULT_MASKING` |
| Redaction scan | `scanBundle`, `applyRedaction`, `defaultRedactionRules`, `SCAN_RULES`, `maskBundle` |
| Locators | `getLocators`, `bestLocator`, `describeLocator`, `cssPath`, `roleOf`, `accessibleName` |
| Bundles | `assembleBundle`, `encodeBundleZip`, `decodeBundleZip`, `encodeBundleInline`, `decodeBundleInline`, plus everything from `reportthebug-bundle-schema` |
| Timeline | `buildTimeline`, `describeStep`, `describeRequest`, `isFailedRequest`, `shortUrl` |
| Device | `collectEnvironment`, `parseUserAgent` |

## Privacy rules built in

- Authorization, Cookie and other credential headers are always masked.
- URL query values with token like names (token, key, secret, session, code, sig and more) or secret looking values are masked, and so is URL user info.
- JSON and form fields with secret like names are masked; JWTs, bearer tokens, private keys and well known API key formats are masked in any text.
- Typed values are masked by default. Password and card fields are always masked.
- `assembleBundle` masks everything again, so events captured by older code still come out clean.

## Using it before the first npm release

Build and pack both shared packages from the reportthebug repo:

```
pnpm install
pnpm pack:shared
```

This writes two `.tgz` files to `dist-packs/`. Copy them into the other project (for example `vendor/`) and point to them:

```
"dependencies": {
  "reportthebug-capture-core": "file:vendor/reportthebug-capture-core-0.1.0.tgz",
  "reportthebug-bundle-schema": "file:vendor/reportthebug-bundle-schema-0.1.0.tgz"
},
"pnpm": {
  "overrides": {
    "reportthebug-bundle-schema": "file:vendor/reportthebug-bundle-schema-0.1.0.tgz"
  }
}
```
