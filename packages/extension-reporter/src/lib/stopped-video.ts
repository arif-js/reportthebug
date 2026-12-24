/**
 * A video that was stopped before Report was pressed. It goes with the next report from the same
 * tab. Kept in session storage, because Chrome can stop the service worker at any time.
 */
import { videos } from './idb.js';

export interface StoppedVideo {
  id: string;
  tabId: number;
  startedAt: number;
  endedAt: number;
  size: number;
}

const KEY = 'stopped-video';

async function load(): Promise<StoppedVideo | undefined> {
  return (await chrome.storage.session.get(KEY))[KEY] as StoppedVideo | undefined;
}

/** Deletes the waiting video, if there is one. With a tab id, only when it belongs to that tab. */
export async function dropStoppedVideo(tabId?: number): Promise<void> {
  const video = await load();
  if (!video || (tabId !== undefined && video.tabId !== tabId)) return;
  await chrome.storage.session.remove(KEY);
  await videos.delete(video.id);
}

export async function keepStoppedVideo(video: StoppedVideo): Promise<void> {
  await dropStoppedVideo();
  await chrome.storage.session.set({ [KEY]: video });
}

/** Hands over the tab's waiting video. One that ended before the report's window is deleted. */
export async function takeStoppedVideo(tabId: number, windowStart: number): Promise<StoppedVideo | undefined> {
  const video = await load();
  if (!video || video.tabId !== tabId) return undefined;
  if (video.endedAt < windowStart) {
    await dropStoppedVideo(tabId);
    return undefined;
  }
  await chrome.storage.session.remove(KEY);
  return video;
}
