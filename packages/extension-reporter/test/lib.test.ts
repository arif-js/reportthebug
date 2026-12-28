import { describe, expect, it } from 'vitest';
import { assembleBundle, type CapturedEvent } from 'reportthebug-capture-core';
import { scrubEarlyEvent } from '../src/lib/early-steps.js';
import { finalizeBundle } from '../src/lib/finalize.js';
import { refineOs } from '../src/lib/platform.js';
import { restrictedReason } from '../src/lib/restricted.js';
import { DEFAULT_SETTINGS, SettingsSchema, maskingFor, originOf, resolveTargetsForUrl } from '../src/lib/settings.js';
import { clampCrop } from '../src/pages/editor.js';

describe('restricted pages', () => {
  it('disables Report on browser pages and the Web Store, with a reason', () => {
    for (const url of ['chrome://settings', 'about:blank', 'chrome-extension://abc/popup.html', 'https://chromewebstore.google.com/detail/x', 'https://chrome.google.com/webstore/category', 'view-source:https://x.dev', undefined]) {
      expect(restrictedReason(url), String(url)).toBeTruthy();
    }
    for (const url of ['https://example.com/', 'http://localhost:4173/cart/', 'file:///tmp/a.html']) expect(restrictedReason(url), url).toBeUndefined();
  });
});

describe('settings', () => {
  it('has private defaults', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ maskInputs: true, maskAllText: false, offline: false, bufferMinutes: 3 });
    expect(DEFAULT_SETTINGS.github.attachAs).toBe('none');
  });

  it('rejects out of range values', () => {
    expect(SettingsSchema.safeParse({ bufferMinutes: 99 }).success).toBe(false);
  });

  it('keeps typed values only on sites the user listed', () => {
    const s = { ...DEFAULT_SETTINGS, unmaskedSites: ['https://staging.example.com'] };
    expect(maskingFor(s, 'https://staging.example.com/login')).toEqual({ maskInputs: false, maskAllText: false });
    expect(maskingFor(s, 'https://example.com/login')).toEqual({ maskInputs: true, maskAllText: false });
    expect(originOf('chrome://settings')).toBeUndefined();
  });
});

describe('finalize', () => {
  const events: CapturedEvent[] = [{ kind: 'console', t: 1, data: { id: 'c1', t: 1, level: 'error', source: 'console', message: 'Paid with 4242 4242 4242 4242 by ann@example.com', count: 1 } }];
  const draft = assembleBundle({
    kind: 'report',
    events,
    environment: { url: 'https://x.dev/', userAgent: 'UA', browser: { name: 'Chrome', version: '1' }, os: { name: 'Linux', version: '' }, screen: { width: 1, height: 1, pixelRatio: 1 }, viewport: { width: 1, height: 1 } },
    generator: { name: 'reportthebug', version: '0.1.0' },
    screenshots: [{ id: 's', t: 1, mimeType: 'image/png', dataUrl: 'data:image/png;base64,AA==' }],
  });

  it('adds the reporter words, the edited screenshot and the chosen masks, without touching the draft', () => {
    const out = finalizeBundle(draft, { title: ' Pay fails ', description: 'token=abc123 broke it', maskRules: ['card-number', 'email'], screenshot: { dataUrl: 'data:image/png;base64,BB==', annotated: true } });
    expect(out.meta.title).toBe('Pay fails');
    expect(out.meta.description).toBe('token=[masked] broke it');
    expect(out.screenshots[0]).toMatchObject({ dataUrl: 'data:image/png;base64,BB==', annotated: true });
    expect(out.console[0]!.message).toBe('Paid with [masked] by [masked]');
    expect(out.redaction.findings.every((f) => f.masked)).toBe(true);
    expect(draft.console[0]!.message).toContain('4242');
  });

  it('leaves unchosen rules alone', () => {
    const out = finalizeBundle(draft, { maskRules: ['card-number'], title: '' });
    expect(out.console[0]!.message).toBe('Paid with [masked] by ann@example.com');
    expect(out.meta.title).toBeUndefined();
  });
});

describe('system version', () => {
  it('uses the real version where the user agent string is frozen', () => {
    expect(refineOs({ name: 'macOS', version: '10.15.7' }, { platform: 'macOS', platformVersion: '27.2.1' })).toEqual({ name: 'macOS', version: '27.2.1' });
    expect(refineOs({ name: 'Windows', version: '10 or 11' }, { platform: 'Windows', platformVersion: '15.0.0' })).toEqual({ name: 'Windows', version: '11' });
    expect(refineOs({ name: 'Windows', version: '10 or 11' }, { platform: 'Windows', platformVersion: '10.0.0' })).toEqual({ name: 'Windows', version: '10' });
  });

  it('keeps what it has when there is no better value', () => {
    expect(refineOs({ name: 'macOS', version: '10.15.7' }, {}).version).toBe('10.15.7');
    expect(refineOs({ name: 'Windows', version: '10 or 11' }, { platform: 'Windows', platformVersion: '0.3.0' }).version).toBe('10 or 11');
    expect(refineOs({ name: 'Windows', version: '10 or 11' }, { platform: 'macOS', platformVersion: '27.2.1' }).version).toBe('10 or 11');
  });
});

describe('scrubEarlyEvent', () => {
  const stepEvent = (overrides: Record<string, unknown> = {}): CapturedEvent => ({
    kind: 'step',
    t: 1,
    data: {
      id: 's1',
      t: 1,
      type: 'select',
      url: 'https://example.com/',
      value: 'Secret Plan',
      target: {
        tag: 'select',
        text: 'Secret Plan',
        locators: [
          { kind: 'testid', value: 'plan-select' },
          { kind: 'label', value: 'Billing plan' },
          { kind: 'placeholder', value: 'Choose plan' },
          { kind: 'text', value: 'Secret Plan' },
          { kind: 'role', value: 'combobox', name: 'Billing plan' },
        ],
      },
      ...overrides,
    },
  }) as CapturedEvent;

  it('masks target text, text-like locators, and select value when maskAllText is true', () => {
    const out = scrubEarlyEvent(stepEvent(), { maskInputs: true, maskAllText: true });
    expect(out.kind).toBe('step');
    if (out.kind !== 'step') return;
    expect(out.data.value).toBe('[masked]');
    expect(out.data.masked).toBe(true);
    expect(out.data.target?.text).toBe('[masked]');
    expect(out.data.target?.locators).toEqual([
      { kind: 'testid', value: 'plan-select' },
      { kind: 'label', value: '[masked]' },
      { kind: 'placeholder', value: '[masked]' },
      { kind: 'text', value: '[masked]' },
      { kind: 'role', value: 'combobox', name: '[masked]' },
    ]);
  });

  it('keeps unmasked labels when maskAllText is false and still masks input values when maskInputs is true', () => {
    const select = scrubEarlyEvent(stepEvent(), { maskInputs: true, maskAllText: false });
    expect(select.kind === 'step' && select.data.value).toBe('Secret Plan');
    expect(select.kind === 'step' && select.data.target?.text).toBe('Secret Plan');

    const input = scrubEarlyEvent(stepEvent({ type: 'input', value: 'typed value', masked: false }), { maskInputs: true, maskAllText: false });
    expect(input.kind === 'step' && input.data.value).toBe('[masked]');
    expect(input.kind === 'step' && input.data.masked).toBe(true);
  });
});

describe('resolveTargetsForUrl', () => {
  it('picks matching site routes and deduplicates repo and team choices', () => {
    const settings = SettingsSchema.parse({
      github: { repo: 'acme/web' },
      linear: {
        teamId: 't1',
        teamName: 'Web (WEB)',
        teams: [
          { id: 't1', key: 'WEB', name: 'Web' },
          { id: 't2', key: 'ADM', name: 'Admin' },
        ],
      },
      siteRoutes: [
        { site: 'https://admin.example.com', githubRepo: 'acme/admin', linearTeamId: 't2', linearTeamName: 'Admin (ADM)' },
        { site: 'https://other.example.com', githubRepo: 'acme/web', linearTeamId: 't3', linearTeamName: 'Ops (OPS)' },
      ],
    });
    const matched = resolveTargetsForUrl(settings, 'https://admin.example.com/users?page=2');
    expect(matched).toMatchObject({
      githubRepo: 'acme/admin',
      linearTeamId: 't2',
      linearTeamName: 'Admin (ADM)',
      matchedSite: 'https://admin.example.com',
      githubRepoChoices: ['acme/web', 'acme/admin'],
    });
    expect(matched.linearTeamChoices.map((t) => t.id)).toEqual(['t1', 't2', 't3']);

    const fallback = resolveTargetsForUrl(settings, 'https://unknown.example.com/');
    expect(fallback.githubRepo).toBe('acme/web');
    expect(fallback.linearTeamId).toBe('t1');
    expect(fallback.matchedSite).toBeUndefined();
  });
});

describe('clampCrop', () => {
  it('normalizes negative sizes and clamps to image bounds', () => {
    expect(clampCrop({ x: 200, y: 150, width: -100, height: -50 }, 500, 400)).toEqual({ x: 100, y: 100, width: 100, height: 50 });
    expect(clampCrop({ x: -20, y: -10, width: 900, height: 900 }, 500, 400)).toEqual({ x: 0, y: 0, width: 500, height: 400 });
  });
});
