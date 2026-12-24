/**
 * Service worker. Owns the chunk store (IndexedDB, extension origin), registers the capture
 * scripts on sites the user allowed, and builds a report draft when Report is pressed or the
 * keyboard shortcut is used. It never sends anything over the network.
 */
import { IdbChunkStore, assembleBundle, collectEvents, makeId, type CapturedEvent, type NotCaptured, type Screenshot } from 'reportthebug-capture-core';
import { drafts, pruneDrafts, videos } from './lib/idb.js';
import type { PageSnapshot, ReportResult, TabStatus, ToBackground } from './lib/messages.js';
import { withRealOs } from './lib/platform.js';
import { restrictedReason } from './lib/restricted.js';
import { loadSettings, maskingFor, originOf } from './lib/settings.js';
import { dropStoppedVideo, keepStoppedVideo, takeStoppedVideo, type StoppedVideo } from './lib/stopped-video.js';

declare const __REPORTTHEBUG_VERSION__: string;
declare const __REPORTTHEBUG_TEST__: boolean;
const VERSION = typeof __REPORTTHEBUG_VERSION__ === 'string' ? __REPORTTHEBUG_VERSION__ : '0.0.0';

const store = new IdbChunkStore('reportthebug-buffer');
const sessionKey = (tabId: number) => `tab-${tabId}`;
const SCRIPT_IDS = ['bc-page-hook', 'bc-content'];

let recording: { tabId: number; id: string; startedAt: number } | undefined;

async function grantedMatches(): Promise<string[]> {
  const all = await chrome.permissions.getAll();
  const origins = (all.origins ?? []).filter((o) => o.startsWith('http') || o === '<all_urls>' || o.startsWith('*://') || o.startsWith('file://'));
  if (origins.some((o) => o === '<all_urls>' || o === '*://*/*')) return ['<all_urls>'];
  return origins;
}

/** Keeps the registered capture scripts in line with the sites the user allowed. Calls run one at a time. */
let syncing: Promise<void> = Promise.resolve();
function syncContentScripts(): Promise<void> {
  const run = syncing.then(doSyncContentScripts, doSyncContentScripts);
  syncing = run.catch(() => undefined);
  return run;
}

async function doSyncContentScripts(): Promise<void> {
  const matches = await grantedMatches();
  const existing = await chrome.scripting.getRegisteredContentScripts().catch(() => [] as chrome.scripting.RegisteredContentScript[]);
  const ours = existing.filter((s) => SCRIPT_IDS.includes(s.id));
  if (!matches.length) {
    if (ours.length) await chrome.scripting.unregisterContentScripts({ ids: ours.map((s) => s.id) });
    return;
  }
  const scripts: chrome.scripting.RegisteredContentScript[] = [
    { id: 'bc-page-hook', js: ['page-hook.js'], matches, runAt: 'document_start', world: 'MAIN', allFrames: false, persistAcrossSessions: true },
    { id: 'bc-content', js: ['content.js'], matches, runAt: 'document_start', allFrames: false, persistAcrossSessions: true },
  ];
  if (ours.length === SCRIPT_IDS.length) await chrome.scripting.updateContentScripts(scripts);
  else {
    if (ours.length) await chrome.scripting.unregisterContentScripts({ ids: ours.map((s) => s.id) });
    await chrome.scripting.registerContentScripts(scripts);
  }
}

async function hasAccess(url: string | undefined): Promise<{ site: boolean; all: boolean }> {
  const origin = originOf(url);
  const all = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  if (!origin) return { site: all, all };
  const site = all || (await chrome.permissions.contains({ origins: [`${origin}/*`] }));
  return { site, all };
}

async function ping(tabId: number): Promise<boolean> {
  try {
    const res = (await chrome.tabs.sendMessage(tabId, { type: 'bc:ping' })) as { ok?: boolean } | undefined;
    return !!res?.ok;
  } catch {
    return false;
  }
}

/** Starts capture in a tab right now (used after access is granted, or with activeTab on Report). */
async function injectNow(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['page-hook.js'], world: 'MAIN', injectImmediately: true });
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'], injectImmediately: true });
}

async function status(tabId: number): Promise<TabStatus> {
  const settings = await loadSettings();
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  const url = tab?.url;
  const restricted = restrictedReason(url);
  const access = await hasAccess(url);
  const origin = originOf(url);
  return {
    ...(url ? { url } : {}),
    ...(origin ? { origin } : {}),
    ...(restricted ? { restricted } : {}),
    hasAccess: access.site,
    hasAllSites: access.all,
    capturing: restricted ? false : await ping(tabId),
    offline: settings.offline,
    recording: !!recording && recording.tabId === tabId,
    bufferMinutes: settings.bufferMinutes,
  };
}

async function captureScreenshot(windowId: number, t: number): Promise<Screenshot | undefined> {
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    return { id: makeId('shot'), t, mimeType: 'image/png', dataUrl, label: 'When Report was pressed' };
  } catch {
    return undefined;
  }
}

async function ensureOffscreen(): Promise<void> {
  const contexts = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] });
  if (contexts.length) return;
  await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: [chrome.offscreen.Reason.USER_MEDIA], justification: 'Record the tab as a video for a bug report the user asked for.' });
}

async function startVideo(tabId: number): Promise<{ ok: boolean; error?: string }> {
  if (recording) return { ok: false, error: 'A video is already being recorded.' };
  try {
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    await ensureOffscreen();
    const res = (await chrome.runtime.sendMessage({ type: 'bc:offscreen-start', target: 'offscreen', streamId })) as { ok: boolean; error?: string };
    if (!res.ok) return res;
    recording = { tabId, id: makeId('vid'), startedAt: Date.now() };
    await dropStoppedVideo();
    await chrome.action.setBadgeText({ tabId, text: 'REC' });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#dc2626' });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function stopVideo(): Promise<StoppedVideo | undefined> {
  if (!recording) return undefined;
  const current = recording;
  recording = undefined;
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'bc:offscreen-stop', target: 'offscreen', id: current.id })) as { ok: boolean; size?: number; startedAt?: number; endedAt?: number };
    await chrome.action.setBadgeText({ tabId: current.tabId, text: '' }).catch(() => undefined);
    if (!res.ok) return undefined;
    return { id: current.id, tabId: current.tabId, startedAt: res.startedAt ?? current.startedAt, endedAt: res.endedAt ?? Date.now(), size: res.size ?? 0 };
  } catch {
    return undefined;
  }
}

/** Builds a report draft for a tab and opens the review page. */
async function report(tabId: number): Promise<ReportResult> {
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (!tab) return { ok: false, error: 'That tab is gone.' };
  const reason = restrictedReason(tab.url);
  if (reason) return { ok: false, error: reason };
  const settings = await loadSettings();
  const notCaptured: NotCaptured[] = [
    { what: 'worker-requests', detail: 'Requests made by web workers and service workers are not captured.' },
  ];

  let live = await ping(tabId);
  if (!live) {
    try {
      await injectNow(tabId);
      await new Promise((r) => setTimeout(r, 400));
      live = await ping(tabId);
      notCaptured.push({ what: 'history', detail: 'Site access was off for this site, so the report only covers the moment Report was pressed. Turn on site access to keep the last few minutes.' });
    } catch (err) {
      return { ok: false, error: `The page could not be read: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
  if (!live) return { ok: false, error: 'The page did not answer. Reload it and try again.' };

  await chrome.tabs.sendMessage(tabId, { type: 'bc:flush' }).catch(() => undefined);
  const snapshot = (await chrome.tabs.sendMessage(tabId, { type: 'bc:snapshot' }).catch(() => undefined)) as PageSnapshot | undefined;
  if (!snapshot) return { ok: false, error: 'The page did not answer. Reload it and try again.' };
  const end = snapshot.now;
  const shot = await captureScreenshot(tab.windowId, end);
  if (!shot) notCaptured.push({ what: 'screenshot', detail: 'The browser did not allow a screenshot of this tab.' });

  const windowMs = settings.bufferMinutes * 60_000;
  const events = (await collectEvents(store, sessionKey(tabId), end - windowMs - 35_000)) as CapturedEvent[];
  const video = (recording?.tabId === tabId ? await stopVideo() : undefined) ?? (await takeStoppedVideo(tabId, end - windowMs));

  const bundle = assembleBundle({
    kind: 'report',
    events,
    environment: await withRealOs(snapshot.environment),
    generator: { name: 'reportthebug', version: VERSION },
    windowMs,
    endAt: end + 50,
    masking: maskingFor(settings, tab.url ?? ''),
    screenshots: shot ? [shot] : [],
    layoutIssues: snapshot.layoutIssues,
    notCaptured: [...notCaptured, ...snapshot.notCaptured],
    timeOrigin: snapshot.timeOrigin,
    ...(video ? { video: { id: video.id, t: video.startedAt, endT: video.endedAt, mimeType: 'video/webm', file: `${video.id}.webm`, size: video.size } } : {}),
  });
  const id = makeId('draft');
  await drafts.put({ id, createdAt: Date.now(), tabId, bundle, ...(video ? { videoId: video.id } : {}) });
  await chrome.tabs.create({ url: chrome.runtime.getURL(`review.html?draft=${encodeURIComponent(id)}`), index: tab.index + 1, openerTabId: tabId });
  return { ok: true, draftId: id };
}

chrome.runtime.onMessage.addListener((message: ToBackground, sender, sendResponse) => {
  switch (message.type) {
    case 'bc:chunk': {
      const tabId = sender.tab?.id;
      if (tabId === undefined || !Array.isArray(message.events)) return false;
      void (async () => {
        const settings = await loadSettings();
        await store.put({ sessionKey: sessionKey(tabId), t0: message.t0, t1: message.t1, events: message.events as CapturedEvent[] });
        await store.prune(sessionKey(tabId), message.t1 - (settings.bufferMinutes * 60 + 35) * 1000);
        sendResponse({ ok: true });
        await pruneHourly().catch(() => undefined);
      })();
      return true;
    }
    case 'bc:status':
      void status(message.tabId).then(sendResponse);
      return true;
    case 'bc:report':
      void report(message.tabId).then(sendResponse, (err: unknown) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      return true;
    case 'bc:access-granted':
      void (async () => {
        await syncContentScripts();
        if (!(await ping(message.tabId))) await injectNow(message.tabId).catch(() => undefined);
        sendResponse({ ok: true });
      })();
      return true;
    case 'bc:video-start':
      void startVideo(message.tabId).then(sendResponse);
      return true;
    case 'bc:video-stop':
      void (async () => {
        const video = await stopVideo();
        if (video) await keepStoppedVideo(video);
        sendResponse({ ok: !!video });
      })();
      return true;
    default:
      return false;
  }
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'report') return;
  void (async () => {
    const target = tab?.id !== undefined ? tab : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (target?.id === undefined) return;
    const result = await report(target.id);
    if (!result.ok) {
      await chrome.action.setBadgeText({ tabId: target.id, text: '!' });
      await chrome.action.setTitle({ tabId: target.id, title: `reportthebug: ${result.error}` });
    }
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void store.clear(sessionKey(tabId));
  void dropStoppedVideo(tabId);
  if (recording?.tabId === tabId) void stopVideo().then((video) => video && videos.delete(video.id));
  void pruneHourly().catch(() => undefined);
});

chrome.permissions.onAdded.addListener(() => void syncContentScripts());
chrome.permissions.onRemoved.addListener(() => void syncContentScripts());

/** Chrome can stay open for weeks, so old drafts are also dropped while it runs, not only when it starts. */
async function pruneHourly(): Promise<void> {
  const last = (await chrome.storage.session.get('last-prune'))['last-prune'] as number | undefined;
  if (last !== undefined && Date.now() - last < 60 * 60 * 1000) return;
  await chrome.storage.session.set({ 'last-prune': Date.now() });
  await pruneDrafts();
}

async function cleanUp(): Promise<void> {
  const tabs = await chrome.tabs.query({});
  const alive = new Set(tabs.map((t) => sessionKey(t.id ?? -1)));
  for (const key of await store.sessions()) if (!alive.has(key)) await store.clear(key);
  await pruneDrafts();
}

chrome.runtime.onInstalled.addListener(() => {
  void syncContentScripts();
  void cleanUp();
});
chrome.runtime.onStartup.addListener(() => {
  void syncContentScripts();
  void cleanUp();
});

// Test builds only: lets browser tests press Report without the toolbar popup.
if (typeof __REPORTTHEBUG_TEST__ === 'boolean' && __REPORTTHEBUG_TEST__) {
  (globalThis as unknown as { __reportthebugTest: unknown }).__reportthebugTest = { report, status, syncContentScripts, store, videos, keepStoppedVideo };
}
