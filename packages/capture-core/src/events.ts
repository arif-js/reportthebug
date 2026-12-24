import * as z from 'zod/mini';
import {
  ConsoleEntrySchema,
  DomEventSchema,
  LayoutShiftSchema,
  NetworkEntrySchema,
  StepSchema,
} from 'reportthebug-bundle-schema';

/** A page marker: emitted when a page (re)loads or the URL changes, so a bundle can span reloads. */
export const PageMarkerSchema = z.object({
  t: z.number(),
  url: z.string(),
  title: z.optional(z.string()),
  viewport: z.optional(z.object({ width: z.number(), height: z.number() })),
  reason: z.enum(['load', 'navigate']),
});
export type PageMarker = z.infer<typeof PageMarkerSchema>;

/**
 * Everything a capturer emits. Each event has `t`, so the rolling buffer can drop the oldest
 * and the bundle builder can merge them onto one timeline.
 */
export const CapturedEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('step'), t: z.number(), data: StepSchema }),
  z.object({ kind: z.literal('console'), t: z.number(), data: ConsoleEntrySchema }),
  z.object({ kind: z.literal('network'), t: z.number(), data: NetworkEntrySchema }),
  z.object({ kind: z.literal('dom'), t: z.number(), data: DomEventSchema }),
  z.object({ kind: z.literal('layout-shift'), t: z.number(), data: LayoutShiftSchema }),
  z.object({ kind: z.literal('page'), t: z.number(), data: PageMarkerSchema }),
]);
export type CapturedEvent = z.infer<typeof CapturedEventSchema>;
export type CapturedEventKind = CapturedEvent['kind'];

/** Where capturers send events. */
export type EventSink = (event: CapturedEvent) => void;
