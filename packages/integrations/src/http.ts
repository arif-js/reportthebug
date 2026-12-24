/** Small helpers shared by the clients. */
import { IntegrationError, OfflineModeError, type IntegrationService } from './errors.js';
import type { FetchLike } from './guard.js';

const NAMES: Record<IntegrationService, string> = { github: 'GitHub', linear: 'Linear' };

export function serviceName(service: IntegrationService): string {
  return NAMES[service];
}

/** Calls fetch and turns a network failure into an IntegrationError with status 0. */
export async function send(fetch: FetchLike, service: IntegrationService, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    if (err instanceof OfflineModeError || err instanceof IntegrationError) throw err;
    if (err instanceof Error && err.name === 'AbortError') throw err;
    throw new IntegrationError({
      service,
      status: 0,
      message: `Could not reach ${serviceName(service)}. Check your internet connection and try again.`,
      cause: err,
    });
  }
}

/** Reads the body as JSON. Returns undefined for an empty body and the text itself when it is not JSON. */
export async function readBody(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export function unexpected(service: IntegrationService, status: number, cause?: unknown): IntegrationError {
  return new IntegrationError({
    service,
    status,
    message: `${serviceName(service)} sent an answer reportthebug did not expect. Check the API address in settings, then try again.`,
    cause,
  });
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function toBytes(content: Uint8Array | string): Uint8Array<ArrayBuffer> {
  return typeof content === 'string' ? new TextEncoder().encode(content) : new Uint8Array(content);
}

export function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Keeps `footer` whole and cuts `body` so the result fits in `limit` characters.
 * When the body is cut, a short note says so.
 */
export function fitBody(body: string, footer: string, limit: number): string {
  const whole = footer ? `${body}\n\n${footer}` : body;
  if (whole.length <= limit) return whole;
  const note = '\n\n_The summary was cut to fit the size limit. The full report has everything._';
  const room = Math.max(0, limit - note.length - (footer ? footer.length + 2 : 0));
  const cut = body.slice(0, room) + note;
  return footer ? `${cut}\n\n${footer}` : cut;
}
