/**
 * Masking: secrets never reach a bundle.
 *
 * Always masked: Authorization, Cookie and other credential headers; URL query values whose
 * names look like tokens or keys; URL user info; JSON and form fields with secret looking names;
 * JWTs, bearer tokens, private keys and well known API key formats anywhere in text.
 * Typed input values are masked by default (passwords always).
 */
import { MASKED_VALUE } from 'reportthebug-bundle-schema';

export { MASKED_VALUE };

export interface MaskingOptions {
  /** Mask typed values in steps and the replay. Default true. Password fields are always masked. */
  maskInputs: boolean;
  /** Replace all page text in the replay with stars, for support work with customer data. Default false. */
  maskAllText: boolean;
  /** Extra header names to mask (lower case). */
  extraHeaders?: string[];
  /** Extra URL, JSON or form field names to mask. */
  extraFields?: string[];
}

export const DEFAULT_MASKING: MaskingOptions = { maskInputs: true, maskAllText: false };

/** Counts how many values were replaced, so the report can say so. */
export class MaskCounter {
  count = 0;
  add(n = 1): void {
    this.count += n;
  }
}

const SENSITIVE_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'set-cookie2',
  'x-api-key',
  'api-key',
  'apikey',
  'x-auth-token',
  'x-access-token',
  'x-refresh-token',
  'x-csrf-token',
  'x-xsrf-token',
  'x-amz-security-token',
  'x-goog-api-key',
  'x-session-id',
  'x-session-token',
]);

/** Name parts that make a header, query param or field sensitive. */
const SENSITIVE_PARTS = new Set([
  'token',
  'tokens',
  'secret',
  'secrets',
  'key',
  'apikey',
  'password',
  'passwd',
  'pwd',
  'pass',
  'passcode',
  'pin',
  'auth',
  'authorization',
  'session',
  'sessionid',
  'sid',
  'sig',
  'signature',
  'code',
  'credential',
  'credentials',
  'jwt',
  'otp',
  'bearer',
  'cookie',
  'private',
  'cvv',
  'cvc',
  'ssn',
  'csrf',
  'xsrf',
  'nonce',
]);

/** Splits `accessToken`, `access_token`, `X-Access-Token` into lower case parts. */
export function nameParts(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function isSensitiveName(name: string, extra: readonly string[] = []): boolean {
  const lower = name.toLowerCase();
  if (extra.some((e) => e.toLowerCase() === lower)) return true;
  if (SENSITIVE_HEADERS.has(lower)) return true;
  const parts = nameParts(name);
  if (parts.some((p) => SENSITIVE_PARTS.has(p))) return true;
  // Joined forms like "apikey", "accesstoken", "sessionid", "authtoken".
  const joined = parts.join('');
  return /(token|secret|apikey|password|passwd|session|credential|signature)/.test(joined);
}

export function isSensitiveHeader(name: string, extra: readonly string[] = []): boolean {
  return isSensitiveName(name, extra);
}

// Patterns for secrets inside free text. Each match is replaced by MASKED_VALUE.
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const BEARER = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/g;
const AUTH_LINE = /\b(authorization|cookie|set-cookie|x-api-key)\s*[:=]\s*[^\n\r;,"']{4,}/gi;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const KNOWN_KEYS = [
  /\bsk-(?:live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{16,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\blin_(?:api|oauth)_[A-Za-z0-9]{20,}\b/g,
  /\b(?:pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
];
/** `password=hunter2` or `"token": "abc"` inside free text. */
const KEY_VALUE_IN_TEXT =
  /(["']?)\b([A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|session[_-]?id|auth)[A-Za-z0-9_-]*)\1(\s*[:=]\s*)(["']?)([^\s"'&,;}]{3,})\4/gi;

/** Masks secrets inside any text: console lines, stack traces, response bodies. */
export function maskSecretsInText(text: string, counter?: MaskCounter): string {
  if (!text) return text;
  let out = text;
  const replace = (re: RegExp, fn: (m: string, ...g: string[]) => string) => {
    out = out.replace(re, (...args: unknown[]) => {
      counter?.add();
      return fn(...(args as [string, ...string[]]));
    });
  };
  replace(PRIVATE_KEY, () => MASKED_VALUE);
  replace(JWT, () => MASKED_VALUE);
  replace(BEARER, (_m, scheme) => `${scheme} ${MASKED_VALUE}`);
  for (const re of KNOWN_KEYS) replace(re, () => MASKED_VALUE);
  replace(AUTH_LINE, (m) => {
    const idx = m.search(/[:=]/);
    return `${m.slice(0, idx + 1)} ${MASKED_VALUE}`;
  });
  replace(KEY_VALUE_IN_TEXT, (_m, q1, name, sep, q2) => `${q1}${name}${q1}${sep}${q2}${MASKED_VALUE}${q2}`);
  return out;
}

/** True when a value looks like a credential no matter what it is called. */
export function looksLikeSecretValue(value: string): boolean {
  if (value.length < 20) return false;
  if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) return true;
  if (/^[a-f0-9]{32,}$/i.test(value)) return true;
  if (value.length >= 32 && /^[A-Za-z0-9_\-+/=]+$/.test(value) && /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value)) {
    return true;
  }
  return KNOWN_KEYS.some((re) => new RegExp(re.source).test(value));
}

/** Masks token like query values, the hash's token params and user info in a URL. */
export function maskUrl(url: string, opts: Pick<MaskingOptions, 'extraFields'> = {}, counter?: MaskCounter): string {
  if (!url) return url;
  let parsed: URL;
  try {
    parsed = new URL(url, 'http://relative.invalid');
  } catch {
    return maskSecretsInText(url, counter);
  }
  const isRelative = parsed.host === 'relative.invalid' && !/^[a-z][a-z0-9+.-]*:/i.test(url);
  let changed = false;
  if (parsed.username || parsed.password) {
    parsed.username = parsed.username ? MASKED_VALUE : '';
    parsed.password = parsed.password ? MASKED_VALUE : '';
    counter?.add();
    changed = true;
  }
  const maskParams = (params: URLSearchParams): boolean => {
    let any = false;
    for (const [name, value] of Array.from(params.entries())) {
      if (value && value !== MASKED_VALUE && (isSensitiveName(name, opts.extraFields) || looksLikeSecretValue(value))) {
        params.set(name, MASKED_VALUE);
        counter?.add();
        any = true;
      }
    }
    return any;
  };
  if (parsed.search) {
    const params = new URLSearchParams(parsed.search);
    if (maskParams(params)) {
      parsed.search = params.toString();
      changed = true;
    }
  }
  // OAuth style fragments: #access_token=...&state=...
  if (parsed.hash.includes('=')) {
    const params = new URLSearchParams(parsed.hash.slice(1));
    if (maskParams(params)) {
      parsed.hash = params.toString();
      changed = true;
    }
  }
  // Long secret looking path segments (for example /reset/eyJ...).
  const segments = parsed.pathname.split('/');
  const maskedSegments = segments.map((s) => {
    const decoded = safeDecode(s);
    if (looksLikeSecretValue(decoded) && /^eyJ|^(?:ghp|gho|github_pat|sk-|xox)/.test(decoded)) {
      counter?.add();
      changed = true;
      return MASKED_VALUE;
    }
    return s;
  });
  if (changed) parsed.pathname = maskedSegments.join('/');
  if (!changed) return url;
  const out = parsed.toString().replaceAll(encodeURIComponent(MASKED_VALUE), MASKED_VALUE);
  if (isRelative) return out.replace(/^http:\/\/relative\.invalid/, '');
  return out;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Masks credential headers. Header names are kept as given. */
export function maskHeaders(
  headers: Record<string, string>,
  opts: Pick<MaskingOptions, 'extraHeaders'> = {},
  counter?: MaskCounter,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (isSensitiveHeader(name, opts.extraHeaders) && value !== MASKED_VALUE) {
      out[name] = MASKED_VALUE;
      counter?.add();
    } else {
      out[name] = maskSecretsInText(value, counter);
    }
  }
  return out;
}

/** Masks secret looking fields in a JSON value, recursively. */
export function maskJsonValue(value: unknown, opts: Pick<MaskingOptions, 'extraFields'> = {}, counter?: MaskCounter): unknown {
  if (Array.isArray(value)) return value.map((v) => maskJsonValue(v, opts, counter));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveName(k, opts.extraFields) && v !== null && v !== '' && v !== MASKED_VALUE && typeof v !== 'boolean') {
        out[k] = MASKED_VALUE;
        counter?.add();
      } else {
        out[k] = maskJsonValue(v, opts, counter);
      }
    }
    return out;
  }
  if (typeof value === 'string') return maskSecretsInText(value, counter);
  return value;
}

/** Masks a request or response body by its type: JSON fields, form fields, then free text. */
export function maskBodyText(
  text: string,
  mimeType: string | undefined,
  opts: Pick<MaskingOptions, 'extraFields'> = {},
  counter?: MaskCounter,
): string {
  if (!text) return text;
  const mime = (mimeType ?? '').toLowerCase();
  const trimmed = text.trim();
  if (mime.includes('json') || ((trimmed.startsWith('{') || trimmed.startsWith('[')) && !mime.includes('html'))) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return JSON.stringify(maskJsonValue(parsed, opts, counter));
    } catch {
      // Not valid JSON after all: fall through to text masking.
    }
  }
  if (mime.includes('x-www-form-urlencoded') || (/^[\w.%-]+=[^\s]*(&[\w.%-]+=[^\s]*)*$/.test(trimmed) && !mime.includes('html'))) {
    const params = new URLSearchParams(trimmed);
    let changed = false;
    for (const [name, value] of Array.from(params.entries())) {
      if (value && (isSensitiveName(name, opts.extraFields) || looksLikeSecretValue(value))) {
        params.set(name, MASKED_VALUE);
        counter?.add();
        changed = true;
      }
    }
    if (changed) return params.toString().replaceAll(encodeURIComponent(MASKED_VALUE), MASKED_VALUE);
  }
  return maskSecretsInText(text, counter);
}

/** Describes a form control well enough to decide whether its value must be masked. */
export interface InputLike {
  type?: string | null;
  name?: string | null;
  id?: string | null;
  autocomplete?: string | null;
}

/** Fields whose values are masked even when input masking is turned off. */
export function isAlwaysSensitiveInput(input: InputLike): boolean {
  const type = (input.type ?? '').toLowerCase();
  if (type === 'password') return true;
  const ac = (input.autocomplete ?? '').toLowerCase();
  if (/(cc-|current-password|new-password|one-time-code)/.test(ac)) return true;
  const label = `${input.name ?? ''} ${input.id ?? ''}`.trim();
  if (label === '') return false;
  if (isSensitiveName(label.replace(/\s+/g, '_'))) return true;
  return /(card.?number|cc.?num|iban|routing)/i.test(label);
}

/** The value to store for a typed input, given the masking options. */
export function maskInputValue(value: string, input: InputLike, opts: Pick<MaskingOptions, 'maskInputs'>): { value: string; masked: boolean } {
  const type = (input.type ?? '').toLowerCase();
  if (type === 'checkbox' || type === 'radio') return { value, masked: false };
  if (opts.maskInputs || isAlwaysSensitiveInput(input)) {
    return { value: value === '' ? '' : MASKED_VALUE, masked: value !== '' };
  }
  return { value: maskSecretsInText(value), masked: false };
}
