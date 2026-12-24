/** Device details: browser, OS, screen, viewport, URL. */
import type { Environment } from 'reportthebug-bundle-schema';
import { maskUrl } from './mask.js';

export function parseUserAgent(ua: string): Pick<Environment, 'browser' | 'os'> {
  const pick = (re: RegExp): string | undefined => re.exec(ua)?.[1];
  let browser = { name: 'Unknown', version: '' };
  const edge = pick(/Edg(?:e|A|iOS)?\/([\d.]+)/);
  const opera = pick(/OPR\/([\d.]+)/);
  const firefox = pick(/(?:Firefox|FxiOS)\/([\d.]+)/);
  const chrome = pick(/(?:Chrome|CriOS)\/([\d.]+)/);
  const safari = pick(/Version\/([\d.]+).*Safari/);
  if (edge) browser = { name: 'Edge', version: edge };
  else if (opera) browser = { name: 'Opera', version: opera };
  else if (firefox) browser = { name: 'Firefox', version: firefox };
  else if (chrome) browser = { name: /HeadlessChrome/.test(ua) ? 'Chrome Headless' : 'Chrome', version: chrome };
  else if (safari) browser = { name: 'Safari', version: safari };

  let os = { name: 'Unknown', version: '' };
  const win = pick(/Windows NT ([\d.]+)/);
  const android = pick(/Android ([\d.]+)/);
  const ios = pick(/(?:iPhone|iPad|iPod).*? OS ([\d_]+)/);
  const mac = pick(/Mac OS X ([\d_.]+)/);
  if (win) os = { name: 'Windows', version: win === '10.0' ? '10 or 11' : win };
  else if (android) os = { name: 'Android', version: android };
  else if (ios) os = { name: 'iOS', version: ios.replace(/_/g, '.') };
  else if (mac) os = { name: 'macOS', version: mac.replace(/_/g, '.') };
  else if (/CrOS/.test(ua)) os = { name: 'ChromeOS', version: pick(/CrOS \S+ ([\d.]+)/) ?? '' };
  else if (/Linux/.test(ua)) os = { name: 'Linux', version: '' };
  return { browser, os };
}

export function collectEnvironment(win: Window): Environment {
  const ua = win.navigator.userAgent;
  let timezone: string | undefined;
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    timezone = undefined;
  }
  return {
    url: maskUrl(win.location.href),
    title: win.document.title || undefined,
    userAgent: ua,
    ...parseUserAgent(ua),
    screen: { width: win.screen?.width ?? 0, height: win.screen?.height ?? 0, pixelRatio: win.devicePixelRatio || 1 },
    viewport: { width: win.innerWidth, height: win.innerHeight },
    language: win.navigator.language,
    ...(timezone ? { timezone } : {}),
  };
}
