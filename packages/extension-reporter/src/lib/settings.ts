/** Extension settings, kept in chrome.storage.local (never synced). Tokens never leave this device unless the user sends a report. */
import * as z from 'zod/mini';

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
    }),
    { apiKey: '', teamId: '', teamName: '', endpoint: 'https://api.linear.app/graphql' },
  ),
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
