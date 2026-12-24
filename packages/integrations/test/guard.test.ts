import { describe, expect, it } from 'vitest';
import { createGuardedFetch, OfflineModeError } from '../src/index.js';
import { createFakeFetch, jsonResponse } from './fake-fetch.js';

describe('offline guard', () => {
  it('passes calls through when offline mode is off', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, { ok: true }));
    const guarded = createGuardedFetch({ offline: () => false, fetch: fake.fetch });
    const res = await guarded('https://example.com/a', { method: 'POST', body: '{}' });
    expect(res.status).toBe(200);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.method).toBe('POST');
  });

  it('throws OfflineModeError and makes no call when offline mode is on', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, {}));
    const guarded = createGuardedFetch({ offline: () => true, fetch: fake.fetch });
    const err = await guarded('https://example.com/a').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OfflineModeError);
    expect((err as Error).message).toMatch(/offline mode is on/i);
    expect(fake.calls).toHaveLength(0);
  });

  it('accepts an async offline check and asks it again on every call', async () => {
    let offline = false;
    const fake = createFakeFetch(() => jsonResponse(200, {}));
    const guarded = createGuardedFetch({ offline: async () => offline, fetch: fake.fetch });
    await guarded('https://example.com/1');
    offline = true;
    await expect(guarded('https://example.com/2')).rejects.toBeInstanceOf(OfflineModeError);
    expect(fake.calls).toHaveLength(1);
  });

  it('fails closed: when the offline check itself fails, nothing is sent', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, {}));
    const guarded = createGuardedFetch({
      offline: () => {
        throw new Error('storage broke');
      },
      fetch: fake.fetch,
    });
    await expect(guarded('https://example.com/a')).rejects.toBeInstanceOf(OfflineModeError);
    expect(fake.calls).toHaveLength(0);
  });
});
