/** Errors the integrations throw. Both carry a message that can be shown to the user as is. */

export type IntegrationService = 'github' | 'linear';

export interface IntegrationErrorInit {
  service: IntegrationService;
  /** HTTP status of the answer. 0 when no answer came (network failure) or the check ran before any call. */
  status: number;
  message: string;
  /** Extra facts for the caller, for example the gist that was already made. */
  details?: Record<string, string>;
  cause?: unknown;
}

export class IntegrationError extends Error {
  readonly service: IntegrationService;
  readonly status: number;
  readonly details: Record<string, string> | undefined;

  constructor(init: IntegrationErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'IntegrationError';
    this.service = init.service;
    this.status = init.status;
    this.details = init.details;
  }
}

export const OFFLINE_MESSAGE = 'Offline mode is on, so reportthebug sent nothing. Turn offline mode off in settings to send reports to GitHub or Linear.';

/** Thrown by the guarded fetch before any request when offline mode is on. */
export class OfflineModeError extends Error {
  constructor(message: string = OFFLINE_MESSAGE) {
    super(message);
    this.name = 'OfflineModeError';
  }
}
