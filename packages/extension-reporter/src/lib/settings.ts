/** Extension settings, kept in chrome.storage.local (never synced). Tokens never leave this device unless the user sends a report. */
import * as z from 'zod/mini';

export const SiteRouteSchema = z.object({
  site: z.string(),
  githubRepo: z._default(z.string(), ''),
  linearTeamId: z._default(z.string(), ''),
  linearTeamName: z._default(z.string(), ''),
});
export type SiteRoute = z.infer<typeof SiteRouteSchema>;

export const LinearTeamSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
});

export const SettingsSchema = z.object({
  bufferMinutes: z._default(z.number().check(z.minimum(1), z.maximum(10)), 3),
  maskInputs: z._default(z.boolean(), true),
  maskAllText: z._default(z.boolean(), false),
  /** Origins where typed values are kept (passwords and card fields stay masked). */
  unmaskedSites: z._default(z.array(z.string()), []),
  /** Turns every upload off. */
  offline: z._default(z.boolean(), false),
  github: z._default(
    z.object({
      token: z._default(z.string(), ''),
      repo: z._default(z.string(), ''),
      apiBase: z._default(z.string(), 'https://api.github.com'),
      attachAs: z._default(z.enum(['none', 'gist']), 'none'),
    }),
    { token: '', repo: '', apiBase: 'https://api.github.com', attachAs: 'none' },
  ),
  linear: z._default(
    z.object({
      apiKey: z._default(z.string(), ''),
      teamId: z._default(z.string(), ''),
      teamName: z._default(z.string(), ''),
      endpoint: z._default(z.string(), 'https://api.linear.app/graphql'),
      teams: z._default(z.array(LinearTeamSchema), []),
    }),
    { apiKey: '', teamId: '', teamName: '', endpoint: 'https://api.linear.app/graphql', teams: [] },
  ),
  siteRoutes: z._default(z.array(SiteRouteSchema), []),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});

const KEY = 'settings';

export async function loadSettings(): Promise<Settings> {
  const raw = (await chrome.storage.local.get(KEY))[KEY];
  const parsed = SettingsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await loadSettings();
  const next = SettingsSchema.parse({ ...current, ...patch });
  await chrome.storage.local.set({ [KEY]: next });
  return next;
}

export function originOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

/** Masking for a page, given the settings. */
export function maskingFor(settings: Settings, url: string): { maskInputs: boolean; maskAllText: boolean } {
  const origin = originOf(url);
  const unmasked = origin ? settings.unmaskedSites.includes(origin) : false;
  return { maskInputs: settings.maskInputs && !unmasked, maskAllText: settings.maskAllText };
}

export interface ResolvedTargets {
  githubRepo: string;
  linearTeamId: string;
  linearTeamName: string;
  matchedSite?: string;
  githubRepoChoices: string[];
  linearTeamChoices: Array<{ id: string; name: string }>;
}

/** Resolves default GitHub repo and Linear team for a page URL, plus all saved choices for switching on the review page. */
export function resolveTargetsForUrl(settings: Settings, url: string): ResolvedTargets {
  const origin = originOf(url);
  const route = origin ? settings.siteRoutes.find((r) => originOf(r.site) === origin || r.site === origin) : undefined;
  const githubRepo = route?.githubRepo.trim() || settings.github.repo.trim();
  const useRouteLinear = !!route?.linearTeamId.trim();
  const linearTeamId = useRouteLinear ? route!.linearTeamId.trim() : settings.linear.teamId.trim();
  const linearTeamName = useRouteLinear ? route!.linearTeamName.trim() || linearTeamId : settings.linear.teamName.trim() || linearTeamId;

  const repoSet = new Set<string>();
  const githubRepoChoices: string[] = [];
  for (const raw of [settings.github.repo, ...settings.siteRoutes.map((r) => r.githubRepo)]) {
    const trimmed = raw.trim();
    if (trimmed && !repoSet.has(trimmed)) {
      repoSet.add(trimmed);
      githubRepoChoices.push(trimmed);
    }
  }

  const teamSet = new Set<string>();
  const linearTeamChoices: Array<{ id: string; name: string }> = [];
  const addTeam = (id: string, name: string) => {
    const trimmedId = id.trim();
    if (!trimmedId || teamSet.has(trimmedId)) return;
    teamSet.add(trimmedId);
    linearTeamChoices.push({ id: trimmedId, name: name.trim() || trimmedId });
  };
  if (settings.linear.teamId) addTeam(settings.linear.teamId, settings.linear.teamName || settings.linear.teamId);
  for (const t of settings.linear.teams) addTeam(t.id, `${t.name} (${t.key})`);
  for (const r of settings.siteRoutes) {
    if (r.linearTeamId) addTeam(r.linearTeamId, r.linearTeamName || r.linearTeamId);
  }

  return {
    githubRepo,
    linearTeamId,
    linearTeamName,
    ...(route ? { matchedSite: route.site } : {}),
    githubRepoChoices,
    linearTeamChoices,
  };
}
