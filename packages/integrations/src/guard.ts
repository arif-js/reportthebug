/** The offline guard. Every client sends its requests through it. */
import { OfflineModeError } from './errors.js';

/** The part of fetch the clients use. globalThis.fetch fits. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type OfflineCheck = () => boolean | Promise<boolean>;

export interface GuardOptions {
  /** Asked before every request. True means nothing may leave. */
  offline: OfflineCheck;
  /** The fetch to wrap. Defaults to globalThis.fetch, looked up at call time. */
  fetch?: FetchLike;
}

/**
 * Wraps fetch so that no request leaves while offline mode is on.
 * The check runs before every call, so turning offline mode on stops a flow halfway.
 * If the check itself fails, the guard treats that as offline (fail closed).
 */
export function createGuardedFetch(opts: GuardOptions): FetchLike {
  return async (input, init) => {
    let offline: boolean;
    try {
      offline = await opts.offline();
    } catch {
      offline = true;
    }
    if (offline) throw new OfflineModeError();
    const base = opts.fetch ?? (globalThis.fetch ? (globalThis.fetch.bind(globalThis) as FetchLike) : undefined);
    if (!base) throw new Error('No fetch function is available here.');
    return base(input, init);
  };
}

/** Options every client function takes. */
export interface ClientOptions {
  /** The fetch to use. Defaults to globalThis.fetch. It is always wrapped by the offline guard. */
  fetch?: FetchLike;
  /** Offline mode check. Defaults to off. */
  offline?: OfflineCheck;
  /** Cancels the requests. */
  signal?: AbortSignal;
}

const notOffline: OfflineCheck = () => false;

export function guardedFrom(opts: ClientOptions): FetchLike {
  return createGuardedFetch({ offline: opts.offline ?? notOffline, ...(opts.fetch ? { fetch: opts.fetch } : {}) });
}
