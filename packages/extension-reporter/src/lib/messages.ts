/** Messages between the content script, the service worker and extension pages. */
import type { Environment, LayoutIssue, NotCaptured } from 'reportthebug-capture-core';

export interface TabStatus {
  url?: string;
  origin?: string;
  restricted?: string;
  hasAccess: boolean;
  hasAllSites: boolean;
  capturing: boolean;
  offline: boolean;
  recording: boolean;
  bufferMinutes: number;
}

export interface PageSnapshot {
  now: number;
  timeOrigin: number;
  environment: Environment;
  layoutIssues: LayoutIssue[];
  notCaptured: NotCaptured[];
}

export type ToBackground =
  | { type: 'bc:chunk'; t0: number; t1: number; events: unknown[] }
  | { type: 'bc:status'; tabId: number }
  | { type: 'bc:report'; tabId: number }
  | { type: 'bc:access-granted'; tabId: number }
  | { type: 'bc:video-start'; tabId: number }
  | { type: 'bc:video-stop' }
  | { type: 'bc:video-data'; id: string; mimeType: string; startedAt: number; endedAt: number; size: number }
  | { type: 'bc:video-error'; message: string };

export type ToContent = { type: 'bc:ping' } | { type: 'bc:flush' } | { type: 'bc:snapshot' };

export type ReportResult = { ok: true; draftId: string } | { ok: false; error: string };
