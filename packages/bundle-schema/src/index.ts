/**
 * reportthebug-bundle-schema
 *
 * The versioned format shared by bug reports and recordings. Every bundle carries
 * `schemaVersion`; `parseBundle` upgrades older versions to the current one, so a
 * bundle written today still loads years from now.
 *
 * Stability: this package follows semver. Fields are only ever added (as optional)
 * within a major version. Removing or changing a field means a new schemaVersion
 * plus a migration in `MIGRATIONS`.
 */
import * as z from 'zod/mini';

export const CURRENT_SCHEMA_VERSION = 1 as const;

/** Milliseconds since the Unix epoch, built from performance.timeOrigin + performance.now(). */
const Time = z.number();

export const LocatorSchema = z.object({
  /** testid, role, label, placeholder, text, css: from most to least stable. */
  kind: z.enum(['testid', 'role', 'label', 'placeholder', 'text', 'css']),
  value: z.string(),
  /** Accessible name, for `role` locators. */
  name: z.optional(z.string()),
  /** How many elements in the document matched when captured (1 means unique). */
  matches: z.optional(z.int().check(z.minimum(0))),
});
export type Locator = z.infer<typeof LocatorSchema>;

export const RectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});
export type Rect = z.infer<typeof RectSchema>;

export const StepTargetSchema = z.object({
  tag: z.string(),
  locators: z.array(LocatorSchema),
  /** Short visible text of the target, already masked when text masking is on. */
  text: z.optional(z.string()),
  rect: z.optional(RectSchema),
  /** rrweb node id, when DOM recording was on, so a viewer can highlight it. */
  nodeId: z.optional(z.int()),
});
export type StepTarget = z.infer<typeof StepTargetSchema>;

export const StepTypeSchema = z.enum([
  'click',
  'dblclick',
  'input',
  'change',
  'select',
  'check',
  'submit',
  'keydown',
  'scroll',
  'navigate',
  'reload',
]);
export type StepType = z.infer<typeof StepTypeSchema>;

export const StepSchema = z.object({
  id: z.string(),
  t: Time,
  type: StepTypeSchema,
  url: z.string(),
  target: z.optional(StepTargetSchema),
  /** Typed or selected value. Masked values are replaced by MASKED_VALUE. */
  value: z.optional(z.string()),
  masked: z.optional(z.boolean()),
  key: z.optional(z.string()),
  /** For scroll steps. */
  scroll: z.optional(z.object({ x: z.number(), y: z.number() })),
  /** For navigate steps: where the page came from. */
  fromUrl: z.optional(z.string()),
});
export type Step = z.infer<typeof StepSchema>;

export const ConsoleLevelSchema = z.enum(['log', 'info', 'warn', 'error', 'debug']);
export type ConsoleLevel = z.infer<typeof ConsoleLevelSchema>;

export const ConsoleEntrySchema = z.object({
  id: z.string(),
  t: Time,
  level: ConsoleLevelSchema,
  /** console: a console.* call; error: an uncaught error; unhandledrejection: a rejected promise nobody caught. */
  source: z.enum(['console', 'error', 'unhandledrejection']),
  message: z.string(),
  stack: z.optional(z.string()),
  /** Where an uncaught error was thrown, when the browser said so. */
  file: z.optional(z.string()),
  line: z.optional(z.int()),
  column: z.optional(z.int()),
  /** Repeats of the same line are grouped into one entry. */
  count: z._default(z.int().check(z.minimum(1)), 1),
  lastT: z.optional(Time),
  url: z.optional(z.string()),
});
export type ConsoleEntry = z.infer<typeof ConsoleEntrySchema>;

export const BodyCaptureSchema = z.object({
  kind: z.enum(['text', 'json', 'omitted']),
  mimeType: z.optional(z.string()),
  /** Size in bytes when known. */
  size: z.optional(z.int().check(z.minimum(0))),
  text: z.optional(z.string()),
  truncated: z.optional(z.boolean()),
  /** Why a body was left out. */
  reason: z.optional(z.enum(['binary', 'too_large', 'not_captured', 'unreadable', 'empty'])),
});
export type BodyCapture = z.infer<typeof BodyCaptureSchema>;

export const NetworkEntrySchema = z.object({
  id: z.string(),
  t: Time,
  endT: z.optional(Time),
  type: z.enum(['fetch', 'xhr', 'beacon', 'document', 'resource', 'websocket']),
  method: z.string(),
  url: z.string(),
  status: z.optional(z.int()),
  statusText: z.optional(z.string()),
  durationMs: z.optional(z.number().check(z.minimum(0))),
  requestHeaders: z._default(z.record(z.string(), z.string()), {}),
  responseHeaders: z._default(z.record(z.string(), z.string()), {}),
  requestBody: z.optional(BodyCaptureSchema),
  responseBody: z.optional(BodyCaptureSchema),
  /** Network level failure (CORS, offline, aborted), when there was no response. */
  error: z.optional(z.string()),
  /** The step that was the latest one when this request started. */
  stepId: z.optional(z.string()),
});
export type NetworkEntry = z.infer<typeof NetworkEntrySchema>;

/** One rrweb event. Kept loose on purpose: rrweb owns its own format. */
export const DomEventSchema = z.looseObject({
  type: z.int(),
  timestamp: Time,
  data: z.unknown(),
});
export type DomEvent = z.infer<typeof DomEventSchema>;

export const LayoutShiftSchema = z.object({
  id: z.string(),
  t: Time,
  value: z.number().check(z.minimum(0)),
  hadRecentInput: z.boolean(),
  sources: z._default(
    z.array(
      z.object({
        selector: z.string(),
        previousRect: z.optional(RectSchema),
        currentRect: z.optional(RectSchema),
      }),
    ),
    [],
  ),
});
export type LayoutShift = z.infer<typeof LayoutShiftSchema>;

/** A layout check taken when the bundle was made: elements that overflow the viewport. */
export const LayoutIssueSchema = z.object({
  id: z.string(),
  t: Time,
  kind: z.enum(['horizontal-overflow', 'offscreen', 'overlap']),
  selector: z.string(),
  detail: z.string(),
  rect: z.optional(RectSchema),
});
export type LayoutIssue = z.infer<typeof LayoutIssueSchema>;

export const ScreenshotSchema = z.object({
  id: z.string(),
  t: Time,
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  /** data: URL. Inside a zip bundle this is moved to `file`. */
  dataUrl: z.optional(z.string()),
  file: z.optional(z.string()),
  width: z.optional(z.int().check(z.minimum(1))),
  height: z.optional(z.int().check(z.minimum(1))),
  annotated: z.optional(z.boolean()),
  label: z.optional(z.string()),
});
export type Screenshot = z.infer<typeof ScreenshotSchema>;

export const VideoSchema = z.object({
  id: z.string(),
  t: Time,
  endT: z.optional(Time),
  mimeType: z.string(),
  /** Videos always live in a separate file next to the report. */
  file: z.string(),
  size: z.optional(z.int().check(z.minimum(0))),
});
export type Video = z.infer<typeof VideoSchema>;

export const EnvironmentSchema = z.object({
  url: z.string(),
  title: z.optional(z.string()),
  userAgent: z.string(),
  browser: z.object({ name: z.string(), version: z.string() }),
  os: z.object({ name: z.string(), version: z.string() }),
  screen: z.object({ width: z.number(), height: z.number(), pixelRatio: z.number() }),
  viewport: z.object({ width: z.number(), height: z.number() }),
  language: z.optional(z.string()),
  timezone: z.optional(z.string()),
});
export type Environment = z.infer<typeof EnvironmentSchema>;

export const NotCapturedSchema = z.object({
  what: z.string(),
  detail: z.string(),
});
export type NotCaptured = z.infer<typeof NotCapturedSchema>;

export const RedactionFindingSchema = z.object({
  /** Which rule found it, for example jwt, bearer-token, email, card-number. */
  rule: z.string(),
  /** Where it was found, for example console[3].message or network[2].responseBody. */
  path: z.string(),
  /** A short preview with the value itself masked. */
  preview: z.string(),
  /** True once the value was masked in the bundle. */
  masked: z.boolean(),
});
export type RedactionFinding = z.infer<typeof RedactionFindingSchema>;

export const RedactionSchema = z.object({
  maskInputs: z.boolean(),
  maskAllText: z.boolean(),
  /** Number of values replaced while building the bundle. */
  maskedCount: z._default(z.int().check(z.minimum(0)), 0),
  findings: z._default(z.array(RedactionFindingSchema), []),
});
export type Redaction = z.infer<typeof RedactionSchema>;

export const MetaSchema = z.object({
  id: z.string(),
  kind: z.enum(['report', 'recording']),
  /** ISO time the bundle was made. */
  createdAt: z.string(),
  /** First and last event times covered by the bundle. */
  startedAt: Time,
  endedAt: Time,
  /** performance.timeOrigin of the page when the bundle was made. */
  timeOrigin: z.optional(Time),
  generator: z.object({ name: z.string(), version: z.string() }),
  title: z.optional(z.string()),
  description: z.optional(z.string()),
  /** Things that were not captured, so readers do not assume they were. */
  notCaptured: z._default(z.array(NotCapturedSchema), []),
});
export type Meta = z.infer<typeof MetaSchema>;

export const BundleSchema = z.looseObject({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  meta: MetaSchema,
  environment: EnvironmentSchema,
  steps: z._default(z.array(StepSchema), []),
  console: z._default(z.array(ConsoleEntrySchema), []),
  network: z._default(z.array(NetworkEntrySchema), []),
  dom: z._default(z.array(DomEventSchema), []),
  layoutShifts: z._default(z.array(LayoutShiftSchema), []),
  layoutIssues: z._default(z.array(LayoutIssueSchema), []),
  screenshots: z._default(z.array(ScreenshotSchema), []),
  video: z.optional(VideoSchema),
  redaction: RedactionSchema,
  /** Free space for tools built on top (for example a recorder's test names). Never required. */
  extras: z.optional(z.record(z.string(), z.unknown())),
});
export type Bundle = z.infer<typeof BundleSchema>;
/** The shape callers build before parsing; defaults are optional here. */
export type BundleInput = z.input<typeof BundleSchema>;

/** Value that replaces anything masked. */
export const MASKED_VALUE = '[masked]';

export class BundleVersionError extends Error {
  constructor(public readonly found: unknown) {
    super(
      typeof found === 'number' && found > CURRENT_SCHEMA_VERSION
        ? `This bundle uses schema version ${found}, which is newer than this tool understands (${CURRENT_SCHEMA_VERSION}). Update the tool to open it.`
        : `This is not a bundle this tool can read (schemaVersion: ${String(found)}).`,
    );
    this.name = 'BundleVersionError';
  }
}

type Migration = (input: Record<string, unknown>) => Record<string, unknown>;

/**
 * Upgrades from schema version N to N + 1. Keyed by the version they upgrade from.
 * Version 1 is the first released format, so there is nothing to upgrade yet.
 * When version 2 ships, add `1: (b) => ({ ...b, schemaVersion: 2, ... })`.
 */
export const MIGRATIONS: Readonly<Record<number, Migration>> = Object.freeze({});

/** Brings an older bundle up to CURRENT_SCHEMA_VERSION without validating it. */
export function upgradeBundle(input: unknown, migrations: Readonly<Record<number, Migration>> = MIGRATIONS): unknown {
  if (!input || typeof input !== 'object') throw new BundleVersionError(undefined);
  let current = input as Record<string, unknown>;
  let version = current.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new BundleVersionError(version);
  }
  while (version < CURRENT_SCHEMA_VERSION) {
    const step = migrations[version];
    if (!step) throw new BundleVersionError(version);
    current = step(current);
    version = current.schemaVersion;
    if (typeof version !== 'number') throw new BundleVersionError(version);
  }
  if (version > CURRENT_SCHEMA_VERSION) throw new BundleVersionError(version);
  return current;
}

/** Upgrades and validates any bundle. Throws a readable error when it cannot. */
export function parseBundle(input: unknown): Bundle {
  return BundleSchema.parse(upgradeBundle(input));
}

/** Like parseBundle but returns a result instead of throwing. */
export function safeParseBundle(input: unknown): { ok: true; bundle: Bundle } | { ok: false; error: string } {
  try {
    const upgraded = upgradeBundle(input);
    const result = BundleSchema.safeParse(upgraded);
    if (result.success) return { ok: true, bundle: result.data };
    return { ok: false, error: z.prettifyError(result.error) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
