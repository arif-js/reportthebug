import { StrictMode, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { GIST_WARNING, parseGitHubRepo, verifyGitHub, verifyLinear } from '@reportthebug/integrations';
import { AppShell, Button, Input, Notice, Section, SettingRow, Switch, followSystemTheme } from '@reportthebug/ui-kit';
import { DEFAULT_SETTINGS, loadSettings, originOf, saveSettings, type Settings } from '../lib/settings.js';

type Check = { tone: 'good' | 'bad' | 'neutral'; text: string } | undefined;

function hostPattern(url: string): string | undefined {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}/*`;
  } catch {
    return undefined;
  }
}

/** Asks for access to an API host, which the browser needs before the extension can call it. */
async function requestHosts(urls: string[]): Promise<boolean> {
  const origins = urls.map(hostPattern).filter((o): o is string => !!o);
  if (!origins.length) return true;
  if (await chrome.permissions.contains({ origins })) return true;
  return chrome.permissions.request({ origins });
}

function Options(): ReactNode {
  const [s, setS] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [gh, setGh] = useState<Check>();
  const [lin, setLin] = useState<Check>();
  const [teams, setTeams] = useState<Array<{ id: string; key: string; name: string }>>([]);
  const [siteInput, setSiteInput] = useState('');
  const [routeSite, setRouteSite] = useState('');
  const [routeRepo, setRouteRepo] = useState('');
  const [routeTeamId, setRouteTeamId] = useState('');
  const [routeError, setRouteError] = useState<string>();

  useEffect(() => {
    void loadSettings().then((v) => {
      setS(v);
      setTeams(v.linear.teams);
      setLoaded(true);
    });
  }, []);

  const update = async (patch: Partial<Settings>) => setS(await saveSettings(patch));

  const checkGitHub = async () => {
    const repo = parseGitHubRepo(s.github.repo);
    if (!repo) return setGh({ tone: 'bad', text: 'Write the repository as owner/name.' });
    if (!(await requestHosts([s.github.apiBase]))) return setGh({ tone: 'bad', text: 'The browser did not allow access to the GitHub API.' });
    try {
      const info = await verifyGitHub({ token: s.github.token, apiBase: s.github.apiBase, offline: () => s.offline, ...repo });
      setGh({ tone: 'good', text: `Connected to ${info.fullName}. ${info.private ? 'This repository is private.' : 'This repository is public: anyone can read its issues.'}` });
    } catch (err) {
      setGh({ tone: 'bad', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const checkLinear = async () => {
    if (!(await requestHosts([s.linear.endpoint, 'https://uploads.linear.app/']))) return setLin({ tone: 'bad', text: 'The browser did not allow access to the Linear API.' });
    try {
      const info = await verifyLinear({ apiKey: s.linear.apiKey, endpoint: s.linear.endpoint, offline: () => s.offline });
      setTeams(info.teams);
      await update({ linear: { ...s.linear, teams: info.teams } });
      setLin({ tone: 'good', text: `Connected as ${info.viewer.name}. Pick a team below.` });
    } catch (err) {
      setLin({ tone: 'bad', text: err instanceof Error ? err.message : String(err) });
    }
  };

  if (!loaded) return <AppShell product="reportthebug">Loading…</AppShell>;

  return (
    <div className="mx-auto max-w-2xl">
      <AppShell product="reportthebug" title="Settings" subtitle="Everything here stays in this browser. Tokens are never synced." wide>
        <Section title="Privacy" testId="privacy">
          <SettingRow
            label="Offline mode"
            description="Turns every upload off. Reports can only be saved as files."
            control={<Switch checked={s.offline} onCheckedChange={(v: boolean) => void update({ offline: v })} aria-label="Offline mode" data-testid="offline-switch" />}
          />
          <SettingRow
            label="Mask typed values"
            description="Typed text is hidden in steps and the replay. Passwords and card fields are always hidden."
            control={<Switch checked={s.maskInputs} onCheckedChange={(v: boolean) => void update({ maskInputs: v })} aria-label="Mask typed values" />}
          />
          <SettingRow
            label="Mask all page text"
            description="Replaces all text in the replay with stars, for support work with customer data."
            control={<Switch checked={s.maskAllText} onCheckedChange={(v: boolean) => void update({ maskAllText: v })} aria-label="Mask all page text" />}
          />
          <div className="py-3">
            <div className="text-sm font-medium">Sites where typed values are kept</div>
            <p className="text-xs text-slate-500">Useful on your own test sites. Passwords stay hidden.</p>
            <div className="mt-2 flex gap-2">
              <Input value={siteInput} placeholder="Example: https://staging.example.com" onChange={(e) => setSiteInput(e.target.value)} aria-label="Site to keep typed values on" />
              <Button
                variant="outline"
                onClick={() => {
                  try {
                    const origin = new URL(siteInput).origin;
                    void update({ unmaskedSites: Array.from(new Set([...s.unmaskedSites, origin])) });
                    setSiteInput('');
                  } catch {
                    // ignore bad input
                  }
                }}
              >
                Add
              </Button>
            </div>
            <ul className="mt-2 space-y-1 text-sm">
              {s.unmaskedSites.map((site) => (
                <li key={site} className="flex items-center justify-between">
                  <span className="font-mono text-xs">{site}</span>
                  <Button size="sm" variant="ghost" onClick={() => void update({ unmaskedSites: s.unmaskedSites.filter((x) => x !== site) })}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          </div>
          <SettingRow
            label="Minutes to keep"
            description="How much of the past a report covers. Longer means larger reports."
            htmlFor="minutes"
            control={
              <Input id="minutes" type="number" min={1} max={10} className="w-20" value={s.bufferMinutes} onChange={(e) => void update({ bufferMinutes: Math.min(10, Math.max(1, Number(e.target.value) || 3)) })} />
            }
          />
        </Section>

        <Section title="GitHub" description="Issues are created with your own token. Give it access to issues on the repository only." testId="github">
          {s.offline ? <Notice tone="info">Offline mode is on, so GitHub is turned off.</Notice> : null}
          <div className="space-y-2">
            <Input aria-label="GitHub repository" placeholder="Example: owner/repository" value={s.github.repo} onChange={(e) => void update({ github: { ...s.github, repo: e.target.value } })} />
            <Input aria-label="GitHub token" type="password" autoComplete="off" placeholder="Paste a fine grained token with Issues: read and write" value={s.github.token} onChange={(e) => void update({ github: { ...s.github, token: e.target.value } })} />
            <Input aria-label="GitHub API address" placeholder="https://api.github.com" value={s.github.apiBase} onChange={(e) => void update({ github: { ...s.github, apiBase: e.target.value || 'https://api.github.com' } })} />
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={s.github.attachAs === 'gist'} onChange={(e) => void update({ github: { ...s.github, attachAs: e.target.checked ? 'gist' : 'none' } })} />
              <span>
                Put the report file in a secret gist and link it from the issue.
                <span className="block text-xs text-amber-700 dark:text-amber-300">{GIST_WARNING}</span>
              </span>
            </label>
            <div className="flex gap-2">
              <Button variant="outline" disabled={s.offline || !s.github.token || !s.github.repo} onClick={() => void checkGitHub()}>
                Check connection
              </Button>
              <Button variant="ghost" onClick={() => void update({ github: { ...DEFAULT_SETTINGS.github } }).then(() => setGh(undefined))}>
                Remove token
              </Button>
            </div>
            {gh ? <Notice tone={gh.tone}>{gh.text}</Notice> : null}
          </div>
        </Section>

        <Section title="Linear" description="Issues are created with your own personal API key." testId="linear">
          {s.offline ? <Notice tone="info">Offline mode is on, so Linear is turned off.</Notice> : null}
          <div className="space-y-2">
            <Input aria-label="Linear API key" type="password" autoComplete="off" placeholder="Paste a key that starts with lin_api_" value={s.linear.apiKey} onChange={(e) => void update({ linear: { ...s.linear, apiKey: e.target.value } })} />
            <div className="flex gap-2">
              <Button variant="outline" disabled={s.offline || !s.linear.apiKey} onClick={() => void checkLinear()}>
                Check connection
              </Button>
              <Button variant="ghost" onClick={() => void update({ linear: { ...DEFAULT_SETTINGS.linear } }).then(() => setLin(undefined))}>
                Remove key
              </Button>
            </div>
            {lin ? <Notice tone={lin.tone}>{lin.text}</Notice> : null}
            {teams.length ? (
              <select
                aria-label="Linear team"
                className="w-full rounded-md border border-slate-300 bg-white p-2 text-sm dark:border-slate-700 dark:bg-slate-900"
                value={s.linear.teamId}
                onChange={(e) => {
                  const team = teams.find((t) => t.id === e.target.value);
                  void update({ linear: { ...s.linear, teamId: e.target.value, teamName: team ? `${team.name} (${team.key})` : '' } });
                }}
              >
                <option value="">Choose a team</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.key})
                  </option>
                ))}
              </select>
            ) : s.linear.teamName ? (
              <p className="text-sm">Team: {s.linear.teamName}</p>
            ) : null}
          </div>
        </Section>

        <Section title="Routes per site" description="Use a specific GitHub repo or Linear team when reporting bugs on a site." testId="site-routes">
          <div className="space-y-2">
            <div className="grid gap-2 sm:grid-cols-2">
              <Input aria-label="Route site" placeholder="Example: https://admin.example.com" value={routeSite} onChange={(e) => setRouteSite(e.target.value)} />
              <Input aria-label="Repository override" placeholder="Example: owner/repo (optional)" value={routeRepo} onChange={(e) => setRouteRepo(e.target.value)} />
            </div>
            {teams.length ? (
              <select
                aria-label="Route Linear team"
                className="w-full rounded-md border border-slate-300 bg-white p-2 text-sm dark:border-slate-700 dark:bg-slate-900"
                value={routeTeamId}
                onChange={(e) => setRouteTeamId(e.target.value)}
              >
                <option value="">Use default Linear team</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.key})
                  </option>
                ))}
              </select>
            ) : null}
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  const origin = originOf(routeSite.trim());
                  if (!origin) return setRouteError('Enter a valid http or https site URL.');
                  const repoTrimmed = routeRepo.trim();
                  if (repoTrimmed && !parseGitHubRepo(repoTrimmed)) return setRouteError('Write the GitHub repository as owner/name.');
                  if (!repoTrimmed && !routeTeamId) return setRouteError('Choose a GitHub repository or a Linear team.');
                  const team = teams.find((t) => t.id === routeTeamId);
                  const entry = {
                    site: origin,
                    githubRepo: repoTrimmed,
                    linearTeamId: routeTeamId,
                    linearTeamName: team ? `${team.name} (${team.key})` : '',
                  };
                  const next = [...s.siteRoutes.filter((r) => originOf(r.site) !== origin && r.site !== origin), entry];
                  void update({ siteRoutes: next });
                  setRouteSite('');
                  setRouteRepo('');
                  setRouteTeamId('');
                  setRouteError(undefined);
                }}
              >
                Add route
              </Button>
              {routeError ? <span className="text-xs text-red-600 dark:text-red-400">{routeError}</span> : null}
            </div>
            {s.siteRoutes.length ? (
              <ul className="mt-2 space-y-1 text-sm">
                {s.siteRoutes.map((route) => (
                  <li key={route.site} className="flex items-center justify-between gap-2 rounded border border-slate-200 px-2 py-1.5 dark:border-slate-800">
                    <div className="min-w-0">
                      <div className="truncate font-mono text-xs">{route.site}</div>
                      <div className="text-xs text-slate-500">
                        {[route.githubRepo ? `GitHub: ${route.githubRepo}` : '', route.linearTeamName ? `Linear: ${route.linearTeamName}` : ''].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => void update({ siteRoutes: s.siteRoutes.filter((r) => r.site !== route.site) })}>
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-slate-500">No site routes yet. Reports use your default GitHub repo and Linear team.</p>
            )}
          </div>
        </Section>

        <Section title="Keyboard shortcut">
          <p className="text-sm">Press Alt+Shift+B on any page to report without opening the popup. Change it at chrome://extensions/shortcuts.</p>
        </Section>
      </AppShell>
    </div>
  );
}

followSystemTheme();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Options />
  </StrictMode>,
);
