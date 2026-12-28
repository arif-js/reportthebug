import { StrictMode, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { SCAN_RULES, defaultRedactionRules, encodeBundleZip, scanBundle, type Bundle, type RedactionFinding } from 'reportthebug-capture-core';
import { GIST_WARNING, IntegrationError, OfflineModeError, parseGitHubRepo, sendReportToGitHub, sendReportToLinear, verifyGitHub } from '@reportthebug/integrations';
import { draftIssue, findSuspects, summarize, toAiPrompt, toMarkdown } from '@reportthebug/report-tools';
import { buildReportHtml, reportFileName } from '@reportthebug/report-viewer';
import { AppShell, Badge, Button, Input, Notice, Section, Textarea, followSystemTheme } from '@reportthebug/ui-kit';
import { drafts, pruneDrafts, videos, type Draft } from '../lib/idb.js';
import { finalizeBundle } from '../lib/finalize.js';
import { loadSettings, type Settings } from '../lib/settings.js';
import { ScreenshotEditor } from './editor.js';

type Result = { tone: 'good' | 'bad' | 'info'; text: string; link?: string } | undefined;

function saveFile(name: string, data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 5000);
}

function errorText(err: unknown): string {
  if (err instanceof OfflineModeError || err instanceof IntegrationError) return err.message;
  return err instanceof Error ? err.message : String(err);
}

function Review(): ReactNode {
  const draftId = new URLSearchParams(location.search).get('draft') ?? '';
  const [draft, setDraft] = useState<Draft | null>();
  const [settings, setSettings] = useState<Settings>();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [maskRules, setMaskRules] = useState<string[]>(defaultRedactionRules());
  const [shot, setShot] = useState<{ dataUrl: string; annotated: boolean }>();
  const [result, setResult] = useState<Result>();
  const [busy, setBusy] = useState<string>();
  const [repoInfo, setRepoInfo] = useState<{ fullName: string; private: boolean } | { error: string }>();
  const [confirmPublic, setConfirmPublic] = useState(false);

  useEffect(() => {
    void (async () => {
      await pruneDrafts().catch(() => undefined);
      const [d, s] = await Promise.all([drafts.get(draftId), loadSettings()]);
      setSettings(s);
      setDraft(d ?? null);
      if (d) setTitle(draftIssue(d.bundle).title);
      const repo = parseGitHubRepo(s.github.repo);
      if (d && repo && s.github.token && !s.offline) {
        verifyGitHub({ token: s.github.token, apiBase: s.github.apiBase, offline: () => s.offline, ...repo }).then(
          (info) => setRepoInfo({ fullName: info.fullName, private: info.private }),
          (err: unknown) => setRepoInfo({ error: errorText(err) }),
        );
      }
    })();
  }, [draftId]);

  const findings = useMemo<RedactionFinding[]>(() => (draft ? scanBundle(draft.bundle) : []), [draft]);

  if (draft === undefined || !settings) return <AppShell product="reportthebug">Loading…</AppShell>;
  if (draft === null) {
    return (
      <AppShell product="reportthebug" title="This report is no longer here" wide>
        <Notice tone="warn">Unsent reports are kept for one day. Press Report again on the page with the bug.</Notice>
      </AppShell>
    );
  }

  const final = (): Bundle => finalizeBundle(draft.bundle, { title, description, maskRules, ...(shot ? { screenshot: shot } : {}) });
  const summary = summarize(draft.bundle);
  const suspects = findSuspects(draft.bundle).slice(0, 3);
  const screenshot = draft.bundle.screenshots[0]?.dataUrl;
  const offline = settings.offline;
  const repo = parseGitHubRepo(settings.github.repo);
  const githubReady = !offline && !!repo && !!settings.github.token;
  const linearReady = !offline && !!settings.linear.apiKey && !!settings.linear.teamId;
  const isPublicRepo = !!repoInfo && 'private' in repoInfo && !repoInfo.private;

  const ruleCounts = new Map<string, number>();
  for (const f of findings) ruleCounts.set(f.rule, (ruleCounts.get(f.rule) ?? 0) + 1);

  const saveHtml = () => {
    const b = final();
    saveFile(reportFileName(b), buildReportHtml(b), 'text/html');
    setResult({ tone: 'good', text: `Saved ${reportFileName(b)} to your downloads. It opens offline in any browser.` });
  };

  const saveZip = () => {
    const b = final();
    saveFile(reportFileName(b, 'reportthebug.zip'), encodeBundleZip(b) as BlobPart, 'application/zip');
    setResult({ tone: 'good', text: 'Saved the bundle (.zip). Tools such as test generators can read it.' });
  };

  const copyMarkdown = async () => {
    const b = final();
    const md = toMarkdown(b, { reportFileName: reportFileName(b) });
    try {
      await navigator.clipboard.writeText(md);
      setResult({ tone: 'good', text: 'Copied a Markdown summary. Paste it into a ticket, chat or pull request.' });
    } catch {
      saveFile('bug-report.md', md, 'text/markdown');
      setResult({ tone: 'info', text: 'The clipboard was not available, so the Markdown was saved as a file.' });
    }
  };

  const copyAiPrompt = async () => {
    const b = final();
    const prompt = toAiPrompt(b, { reportFileName: reportFileName(b) });
    try {
      await navigator.clipboard.writeText(prompt);
      setResult({ tone: 'good', text: 'Copied an AI prompt. Paste it into Claude Code, Cursor or Codex.' });
    } catch {
      saveFile('bug-report-prompt.md', prompt, 'text/markdown');
      setResult({ tone: 'info', text: 'The clipboard was not available, so the AI prompt was saved as a file.' });
    }
  };

  const saveVideo = async () => {
    if (!draft.videoId) return;
    const v = await videos.get(draft.videoId);
    if (!v) return setResult({ tone: 'bad', text: 'The video is no longer stored.' });
    saveFile(draft.bundle.video?.file ?? 'reportthebug-video.webm', v.bytes as BlobPart, v.mimeType);
  };

  const sendGitHub = async () => {
    if (!repo) return;
    setBusy('github');
    setResult(undefined);
    try {
      const b = final();
      const fileName = reportFileName(b);
      const issue = draftIssue(b, { reportFileName: fileName });
      const res = await sendReportToGitHub({
        token: settings.github.token,
        apiBase: settings.github.apiBase,
        offline: async () => (await loadSettings()).offline,
        ...repo,
        issue: { title: title.trim() || issue.title, body: issue.body, labels: issue.labels },
        report: { filename: fileName, html: buildReportHtml(b) },
        attachAs: settings.github.attachAs,
      });
      if (settings.github.attachAs === 'none') saveFile(fileName, buildReportHtml(b), 'text/html');
      setResult({
        tone: 'good',
        text: settings.github.attachAs === 'gist' ? `Created issue #${res.issueNumber} with the report in a secret gist.` : `Created issue #${res.issueNumber}. The report file was saved to your downloads: drag it into the issue to attach it.`,
        link: res.issueUrl,
      });
    } catch (err) {
      setResult({ tone: 'bad', text: errorText(err) });
    } finally {
      setBusy(undefined);
    }
  };

  const sendLinear = async () => {
    setBusy('linear');
    setResult(undefined);
    try {
      const b = final();
      const fileName = reportFileName(b);
      const issue = draftIssue(b, { reportFileName: fileName });
      const res = await sendReportToLinear({
        apiKey: settings.linear.apiKey,
        endpoint: settings.linear.endpoint,
        offline: async () => (await loadSettings()).offline,
        teamId: settings.linear.teamId,
        issue: { title: title.trim() || issue.title, body: issue.body },
        report: { filename: fileName, html: buildReportHtml(b) },
      });
      setResult({ tone: 'good', text: `Created ${res.identifier} in Linear with the report file attached.`, link: res.issueUrl });
    } catch (err) {
      setResult({ tone: 'bad', text: errorText(err) });
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <div className="mx-auto max-w-5xl">
      <AppShell product="reportthebug" title="Review your bug report" subtitle={`${summary.page} · ${summary.browser} · ${summary.os}`} wide>
        <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
          <div>
            <Section title="What happened">
              <label className="text-xs font-medium text-slate-500" htmlFor="title">
                Title
              </label>
              <Input id="title" data-testid="title-input" value={title} onChange={(e) => setTitle(e.target.value)} />
              <label className="mt-3 block text-xs font-medium text-slate-500" htmlFor="description">
                Anything to add (optional)
              </label>
              <Textarea id="description" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What you expected and what you saw" />
              <div className="mt-3 flex flex-wrap gap-2 text-xs" data-testid="counts">
                <Badge variant="outline" colorScheme={summary.errorCount ? 'destructive' : 'default'}>{summary.errorCount} errors</Badge>
                <Badge variant="outline" colorScheme={summary.failedRequestCount ? 'destructive' : 'default'}>{summary.failedRequestCount} failed requests</Badge>
                <Badge variant="outline">{summary.steps.length} steps</Badge>
                <Badge variant="outline">{summary.durationSeconds}s covered</Badge>
              </div>
              {suspects.length ? (
                <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm" data-testid="review-suspects">
                  {suspects.map((s) => (
                    <li key={s.rank}>
                      <span className="font-medium">{s.title}</span>
                      <span className="block text-xs text-slate-500">{s.reason}</span>
                    </li>
                  ))}
                </ol>
              ) : null}
            </Section>
            {screenshot ? (
              <Section title="Screenshot" description="Draw arrows and boxes, or blur anything private. Blur really removes the pixels.">
                <ScreenshotEditor src={screenshot} onChange={(dataUrl, annotated) => setShot({ dataUrl, annotated })} />
              </Section>
            ) : null}
          </div>

          <div>
            <Section title="Check for private data" description="Secrets like passwords, tokens and cookies are already masked. These are other things that may be private." testId="redaction">
              {findings.length === 0 ? (
                <p className="text-sm text-slate-500" data-testid="no-findings">Nothing else looks private.</p>
              ) : (
                <ul className="space-y-2">
                  {SCAN_RULES.filter((r) => ruleCounts.has(r.id)).map((rule) => (
                    <li key={rule.id}>
                      <label className="flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="mt-1"
                          data-testid={`mask-${rule.id}`}
                          checked={maskRules.includes(rule.id)}
                          onChange={(e) => setMaskRules(e.target.checked ? [...maskRules, rule.id] : maskRules.filter((r) => r !== rule.id))}
                        />
                        <span>
                          Mask {rule.label.toLowerCase()} ({ruleCounts.get(rule.id)} found)
                          <span className="block font-mono text-xs text-slate-500">{findings.find((f) => f.rule === rule.id)?.preview}</span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Save or send" testId="outputs">
              <div className="space-y-2">
                <Button className="w-full" colorScheme="primary" onClick={saveHtml} data-testid="save-html">
                  Save report file (.html)
                </Button>
                <Button variant="outline" className="w-full" onClick={() => void copyAiPrompt()} data-testid="copy-ai-prompt">
                  Copy AI prompt
                </Button>
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" onClick={() => void copyMarkdown()} data-testid="copy-markdown">
                    Copy Markdown
                  </Button>
                  <Button variant="outline" onClick={saveZip} data-testid="save-zip">
                    Save bundle (.zip)
                  </Button>
                </div>
                {draft.videoId ? (
                  <Button variant="outline" className="w-full" onClick={() => void saveVideo()}>
                    Save video (.webm)
                  </Button>
                ) : null}
              </div>

              <div className="mt-4 border-t border-slate-200 pt-4 dark:border-slate-800">
                {offline ? (
                  <Notice tone="info" title="Offline mode is on" testId="offline-notice">
                    Uploads are turned off. Save the file and share it yourself.
                  </Notice>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <div className="text-sm font-medium">GitHub issue</div>
                      {githubReady ? (
                        <>
                          <p className="text-xs text-slate-500" data-testid="github-target">
                            Goes to {repo!.owner}/{repo!.repo}.{' '}
                            {repoInfo && 'private' in repoInfo ? (repoInfo.private ? 'Only people with access to this private repository can see it.' : 'This repository is public: anyone can see the issue.') : null}
                            {repoInfo && 'error' in repoInfo ? repoInfo.error : null}
                          </p>
                          {settings.github.attachAs === 'gist' ? <p className="text-xs text-amber-700 dark:text-amber-300">{GIST_WARNING}</p> : null}
                          {isPublicRepo ? (
                            <label className="mt-1 flex items-center gap-2 text-xs">
                              <input type="checkbox" checked={confirmPublic} onChange={(e) => setConfirmPublic(e.target.checked)} data-testid="confirm-public" />
                              I checked the report and it is fine for everyone to see.
                            </label>
                          ) : null}
                          <Button className="mt-2 w-full" variant="outline" isLoading={busy === 'github'} disabled={!!busy || (isPublicRepo && !confirmPublic)} onClick={() => void sendGitHub()} data-testid="send-github">
                            Create GitHub issue
                          </Button>
                        </>
                      ) : (
                        <p className="text-xs text-slate-500">Add a repository and token in settings to create issues.</p>
                      )}
                    </div>
                    <div>
                      <div className="text-sm font-medium">Linear issue</div>
                      {linearReady ? (
                        <>
                          <p className="text-xs text-slate-500" data-testid="linear-target">Goes to the {settings.linear.teamName || 'chosen'} team in your Linear workspace, with the report file attached.</p>
                          <Button className="mt-2 w-full" variant="outline" isLoading={busy === 'linear'} disabled={!!busy} onClick={() => void sendLinear()} data-testid="send-linear">
                            Create Linear issue
                          </Button>
                        </>
                      ) : (
                        <p className="text-xs text-slate-500">Add an API key and team in settings to create issues.</p>
                      )}
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => void chrome.runtime.openOptionsPage()}>
                      Open settings
                    </Button>
                  </div>
                )}
              </div>
              {result ? (
                <div className="mt-3">
                  <Notice tone={result.tone} testId="result">
                    {result.text}{' '}
                    {result.link ? (
                      <a className="underline" href={result.link} target="_blank" rel="noreferrer" data-testid="result-link">
                        Open it
                      </a>
                    ) : null}
                  </Notice>
                </div>
              ) : null}
            </Section>
          </div>
        </div>
      </AppShell>
    </div>
  );
}

followSystemTheme();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Review />
  </StrictMode>,
);
