/**
 * The real system version. Browsers freeze it in the user agent string: every Mac says 10.15.7,
 * and Windows 10 and 11 look the same. Client hints give the true value.
 */
import type { Environment } from 'reportthebug-capture-core';

type Os = Environment['os'];

interface PlatformHints {
  platform?: string;
  platformVersion?: string;
}

interface UserAgentData {
  getHighEntropyValues(hints: string[]): Promise<PlatformHints>;
}

export function refineOs(os: Os, { platform, platformVersion }: PlatformHints): Os {
  // The page may pretend to be another system, for example in the device toolbar. Keep that.
  if (platform !== os.name) return os;
  const major = Number.parseInt(platformVersion ?? '', 10);
  if (!platformVersion || !(major > 0)) return os;
  if (os.name === 'macOS') return { ...os, version: platformVersion };
  if (os.name === 'Windows') return { ...os, version: major >= 13 ? '11' : '10' };
  return os;
}

export async function withRealOs(environment: Environment, nav: Navigator = navigator): Promise<Environment> {
  const data = (nav as Navigator & { userAgentData?: UserAgentData }).userAgentData;
  if (!data) return environment;
  try {
    const hints = await data.getHighEntropyValues(['platformVersion']);
    return { ...environment, os: refineOs(environment.os, hints) };
  } catch {
    return environment;
  }
}
