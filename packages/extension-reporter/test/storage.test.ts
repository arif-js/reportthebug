import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bundle } from 'reportthebug-capture-core';
import { drafts, pruneDrafts, videos } from '../src/lib/idb.js';
import { dropStoppedVideo, keepStoppedVideo, takeStoppedVideo } from '../src/lib/stopped-video.js';

const DAY = 24 * 60 * 60 * 1000;
const bundle = {} as Bundle;
const addVideo = (id: string, endedAt: number) => videos.put({ id, mimeType: 'video/webm', bytes: new Uint8Array([1]), startedAt: endedAt - 1000, endedAt });

beforeEach(async () => {
  for (const d of await drafts.all()) await drafts.delete(d.id);
  for (const id of await videos.ids()) await videos.delete(id);
  const session = new Map<string, unknown>();
  vi.stubGlobal('chrome', {
    storage: {
      session: {
        get: async (key: string) => (session.has(key) ? { [key]: session.get(key) } : {}),
        set: async (items: Record<string, unknown>) => Object.entries(items).forEach(([k, v]) => session.set(k, v)),
        remove: async (key: string) => void session.delete(key),
      },
    },
  });
});

describe('pruneDrafts', () => {
  it('drops what is older than a day, including videos no draft uses', async () => {
    const now = Date.now();
    await addVideo('old-used', now - DAY - 5000);
    await addVideo('old-orphan', now - DAY - 5000);
    await addVideo('new-orphan', now);
    // Recorded just over a day ago, but its report is newer: keep both.
    await addVideo('kept-by-draft', now - DAY - 5000);
    await drafts.put({ id: 'old', createdAt: now - DAY - 1000, bundle, videoId: 'old-used' });
    await drafts.put({ id: 'new', createdAt: now - DAY + 60_000, bundle, videoId: 'kept-by-draft' });
    await pruneDrafts();
    expect((await drafts.all()).map((d) => d.id)).toEqual(['new']);
    expect((await videos.ids()).sort()).toEqual(['kept-by-draft', 'new-orphan']);
  });
});

describe('a stopped video', () => {
  const video = (id: string, tabId: number, endedAt = 1000) => ({ id, tabId, startedAt: 0, endedAt, size: 1 });

  it('is handed to the next report from its own tab, once', async () => {
    await addVideo('v', 1000);
    await keepStoppedVideo(video('v', 7));
    expect(await takeStoppedVideo(8, 0)).toBeUndefined();
    expect((await takeStoppedVideo(7, 0))?.id).toBe('v');
    expect(await takeStoppedVideo(7, 0)).toBeUndefined();
    expect(await videos.ids()).toEqual(['v']);
  });

  it('is deleted when it is older than the report covers', async () => {
    await addVideo('v', 1000);
    await keepStoppedVideo(video('v', 7));
    expect(await takeStoppedVideo(7, 2000)).toBeUndefined();
    expect(await videos.ids()).toEqual([]);
  });

  it('is deleted when its tab closes or another video replaces it', async () => {
    await addVideo('a', 1000);
    await addVideo('b', 1000);
    await keepStoppedVideo(video('a', 7));
    await keepStoppedVideo(video('b', 7));
    expect(await videos.ids()).toEqual(['b']);
    await dropStoppedVideo(8);
    expect(await videos.ids()).toEqual(['b']);
    await dropStoppedVideo(7);
    expect(await videos.ids()).toEqual([]);
  });
});
