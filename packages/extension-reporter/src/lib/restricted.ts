/** Pages where browsers do not let extensions run, with a short reason to show the user. */
export function restrictedReason(url: string | undefined): string | undefined {
  if (!url) return 'This tab has no page the extension can read.';
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'This tab has no page the extension can read.';
  }
  const scheme = u.protocol;
  if (['chrome:', 'edge:', 'brave:', 'opera:', 'vivaldi:', 'about:', 'devtools:', 'view-source:', 'chrome-search:', 'chrome-untrusted:'].includes(scheme)) {
    return 'Browser pages like settings and new tabs cannot be captured. Open the page with the bug and try again.';
  }
  if (scheme === 'chrome-extension:' || scheme === 'moz-extension:') return 'Extension pages cannot be captured.';
  if (scheme === 'data:' || scheme === 'blob:' || scheme === 'javascript:') return 'This kind of page cannot be captured.';
  if (u.hostname === 'chromewebstore.google.com' || (u.hostname === 'chrome.google.com' && u.pathname.startsWith('/webstore'))) {
    return 'The Chrome Web Store does not allow extensions to run on its pages.';
  }
  if (scheme !== 'http:' && scheme !== 'https:' && scheme !== 'file:') return 'This kind of page cannot be captured.';
  return undefined;
}
