import { StrictMode, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppShell, Button, Notice, Separator, StatusDot, followSystemTheme } from '@reportthebug/ui-kit';
import type { ReportResult, TabStatus } from '../lib/messages.js';

async function activeTabId(): Promise<number | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

function Popup(): ReactNode {
  const [tabId, setTabId] = useState<number>();
  const [status, setStatus] = useState<TabStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const refresh = async (id = tabId) => {
    if (id === undefined) return;
    setStatus((await chrome.runtime.sendMessage({ type: 'bc:status', tabId: id })) as TabStatus);
  };

  useEffect(() => {
    void (async () => {
      const id = await activeTabId();
      setTabId(id);
      await refresh(id);
    })();
  }, []);

  if (!status || tabId === undefined) return <AppShell product="reportthebug">Loading…</AppShell>;

  const grant = async (all: boolean) => {
    setError(undefined);
    const origins = all ? ['<all_urls>'] : status.origin ? [`${status.origin}/*`] : [];
    if (!origins.length) return;
    const granted = await chrome.permissions.request({ origins });
    if (granted) {
      await chrome.runtime.sendMessage({ type: 'bc:access-granted', tabId });
      await refresh();
    }
  };

  const report = async () => {
    setBusy(true);
    setError(undefined);
    const res = (await chrome.runtime.sendMessage({ type: 'bc:report', tabId })) as ReportResult;
    setBusy(false);
    if (res.ok) window.close();
    else setError(res.error);
  };

  const toggleVideo = async () => {
    setError(undefined);
    const res = (await chrome.runtime.sendMessage(status.recording ? { type: 'bc:video-stop' } : { type: 'bc:video-start', tabId })) as { ok: boolean; error?: string };
    if (!res.ok && res.error) setError(res.error);
    await refresh();
  };

  const host = status.origin ? new URL(status.origin).host : 'this page';

  return (
    <AppShell
      product="reportthebug"
      title="Report a bug"
      subtitle={status.restricted ? undefined : host}
      actions={
        <Button variant="ghost" size="sm" onClick={() => void chrome.runtime.openOptionsPage()} aria-label="Settings">
          Settings
        </Button>
      }
    >
      {status.restricted ? (
        <Notice tone="warn" title="Reports are not possible here" testId="restricted">
          {status.restricted}
        </Notice>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-3">
            {status.capturing && status.hasAccess ? (
              <StatusDot tone="good" label={`Keeping the last ${status.bufferMinutes} minutes`} testId="capturing" />
            ) : (
              <StatusDot tone="warn" label="Site access is off" testId="no-access" />
            )}
            {status.offline ? <StatusDot tone="info" label="Offline mode: nothing is uploaded" /> : null}
            {status.recording ? <StatusDot tone="bad" label="Recording video" /> : null}
          </div>

          <Button className="w-full" colorScheme="primary" size="lg" isLoading={busy} onClick={() => void report()} data-testid="report-button">
            Report bug
          </Button>
          <p className="text-xs text-slate-500">The report stays on your computer until you choose where it goes. Shortcut: Alt+Shift+B.</p>

          {!status.hasAccess ? (
            <Notice tone="info" title="Catch bugs that already happened">
              <p>With site access on, reportthebug keeps the last few minutes of this site in memory, so Report works after the bug. Without it, a report only covers the moment you press Report.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => void grant(false)} disabled={!status.origin}>
                  Turn on for {host}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void grant(true)}>
                  Turn on for all sites
                </Button>
              </div>
            </Notice>
          ) : null}

          <Separator />
          <Button variant="outline" size="sm" className="w-full" onClick={() => void toggleVideo()}>
            {status.recording ? 'Stop video' : 'Record tab video'}
          </Button>
          <p className="text-xs text-slate-500">Video is optional and kept as its own file, so reports stay small.</p>
        </div>
      )}
      {error ? (
        <div className="mt-3">
          <Notice tone="bad" testId="popup-error">
            {error}
          </Notice>
        </div>
      ) : null}
    </AppShell>
  );
}

followSystemTheme();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
