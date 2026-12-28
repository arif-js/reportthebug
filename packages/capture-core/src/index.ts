/**
 * reportthebug-capture-core
 *
 * Shared browser capture used by bug reports and test recordings. It has no product specific
 * logic and follows semver: anything exported here is public API.
 */
export * from 'reportthebug-bundle-schema';
export { CapturedEventSchema, PageMarkerSchema, type CapturedEvent, type CapturedEventKind, type EventSink, type PageMarker } from './events.js';
export { RollingBuffer, type RollingBufferOptions } from './buffer.js';
export { ChunkedBuffer, IdbChunkStore, MemoryChunkStore, collectEvents, type Chunk, type ChunkStore, type ChunkedBufferOptions } from './chunks.js';
export {
  DEFAULT_MASKING,
  MaskCounter,
  isAlwaysSensitiveInput,
  isSensitiveHeader,
  isSensitiveName,
  looksLikeSecretValue,
  maskBodyText,
  maskHeaders,
  maskInputValue,
  maskJsonValue,
  maskSecretsInText,
  maskUrl,
  nameParts,
  type InputLike,
  type MaskingOptions,
} from './mask.js';
export { formatArg, formatConsoleArgs, groupConsole, installConsoleCapture, type ConsoleCaptureOptions } from './console.js';
export { captureBody, installNetworkCapture, isTextualMime, type NetworkCaptureOptions } from './network.js';
export { accessibleName, bestLocator, cssEscape, cssPath, describeLocator, getLocators, roleOf, shortText } from './locators.js';
export { installStepCapture, type StepCaptureOptions } from './steps.js';
export { DOM_EVENT, startDomRecording, trimDomEvents, type DomCaptureOptions, type DomRecording } from './dom.js';
export { checkLayout, installLayoutShiftCapture } from './layout.js';
export { collectEnvironment, parseUserAgent } from './environment.js';
export { buildTimeline, describeRequest, describeStep, firstLine, getGraphqlInfo, isFailedRequest, shortUrl, type GraphqlInfo, type TimelineItem, type TimelineKind } from './timeline.js';
export { SCAN_RULES, applyRedaction, defaultRedactionRules, maskBundle, scanBundle, type ScanOptions, type ScanRule } from './redact.js';
export { assembleBundle, type AssembleOptions } from './assemble.js';
export {
  base64ToBytes,
  bytesToBase64,
  bytesToDataUrl,
  dataUrlToBytes,
  decodeBundleInline,
  decodeBundleZip,
  encodeBundleInline,
  encodeBundleZip,
} from './bundle-io.js';
export {
  EMBED_ID,
  EMBED_TYPE,
  detectFormat,
  extractEmbedded,
  readReportFile,
  type LoadedReportFile,
  type ReportFormat,
} from './report-io.js';
export { createBridgeSender, listenBridge } from './bridge.js';
export { startCapture, type CaptureHandle, type CaptureOptions } from './capture.js';
export { approxSize, makeId, now } from './util.js';
