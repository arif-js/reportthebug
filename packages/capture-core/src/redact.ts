/**
 * Bundle wide masking (defense in depth, run when a bundle is built) and the redaction scan
 * that lists anything risky left in a bundle before it is saved or sent.
 */
import type { Bundle, RedactionFinding } from 'reportthebug-bundle-schema';
import {
  MASKED_VALUE,
  MaskCounter,
  maskBodyText,
  maskHeaders,
  maskSecretsInText,
  maskUrl,
  type MaskingOptions,
} from './mask.js';

/** Masks every URL, header, body, console line and step value in a bundle, in place. */
export function maskBundle(bundle: Bundle, masking: Pick<MaskingOptions, 'extraFields' | 'extraHeaders'> = {}, counter = new MaskCounter()): Bundle {
  bundle.environment.url = maskUrl(bundle.environment.url, masking, counter);
  for (const s of bundle.steps) {
    s.url = maskUrl(s.url, masking, counter);
    if (s.fromUrl) s.fromUrl = maskUrl(s.fromUrl, masking, counter);
    if (s.value && s.value !== MASKED_VALUE) s.value = maskSecretsInText(s.value, counter);
  }
  for (const c of bundle.console) {
    c.message = maskSecretsInText(c.message, counter);
    if (c.stack) c.stack = maskSecretsInText(c.stack, counter);
    if (c.file) c.file = maskUrl(c.file, masking, counter);
    if (c.url) c.url = maskUrl(c.url, masking, counter);
  }
  for (const n of bundle.network) {
    n.url = maskUrl(n.url, masking, counter);
    n.requestHeaders = maskHeaders(n.requestHeaders, masking, counter);
    n.responseHeaders = maskHeaders(n.responseHeaders, masking, counter);
    if (n.requestBody?.text) n.requestBody.text = maskBodyText(n.requestBody.text, n.requestBody.mimeType, masking, counter);
    if (n.responseBody?.text) n.responseBody.text = maskBodyText(n.responseBody.text, n.responseBody.mimeType, masking, counter);
    if (n.error) n.error = maskSecretsInText(n.error, counter);
  }
  for (const d of bundle.dom) maskDomEvent(d as unknown as Record<string, unknown>, masking, counter);
  bundle.redaction.maskedCount += counter.count;
  return bundle;
}

const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'poster', 'data-src']);

/** Walks an rrweb event and masks secrets in text, attribute values and URLs. */
function maskDomEvent(node: unknown, masking: Pick<MaskingOptions, 'extraFields'>, counter: MaskCounter, key = ''): unknown {
  if (typeof node === 'string') {
    if (URL_ATTRS.has(key) || key === 'href') return maskUrl(node, masking, counter);
    if (key === 'textContent' || key === 'value' || key === 'text' || key === 'content' || key === '_cssText') return maskSecretsInText(node, counter);
    return node;
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) node[i] = maskDomEvent(node[i], masking, counter, key);
    return node;
  }
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      if (k === 'attributes' && v && typeof v === 'object' && !Array.isArray(v)) {
        const attrs = v as Record<string, unknown>;
        for (const a of Object.keys(attrs)) {
          const av = attrs[a];
          if (typeof av === 'string') {
            attrs[a] = URL_ATTRS.has(a.toLowerCase()) ? maskUrl(av, masking, counter) : maskSecretsInText(av, counter);
          } else if (av && typeof av === 'object') {
            maskDomEvent(av, masking, counter, a);
          }
        }
        continue;
      }
      obj[k] = maskDomEvent(v, masking, counter, k);
    }
  }
  return node;
}

export interface ScanRule {
  id: string;
  label: string;
  pattern: RegExp;
  /** Extra check on a match, for example the Luhn check for card numbers. */
  verify?: (match: string) => boolean;
  /** Masked by default when the user does not choose. */
  maskByDefault: boolean;
}

function luhn(digits: string): boolean {
  const d = digits.replace(/\D/g, '');
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  let double = false;
  for (let i = d.length - 1; i >= 0; i--) {
    let n = d.charCodeAt(i) - 48;
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

export const SCAN_RULES: readonly ScanRule[] = [
  { id: 'email', label: 'Email address', pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, maskByDefault: false },
  { id: 'card-number', label: 'Card number', pattern: /\b(?:\d[ -]?){12,18}\d\b/g, verify: luhn, maskByDefault: true },
  { id: 'us-ssn', label: 'US social security number', pattern: /\b\d{3}-\d{2}-\d{4}\b/g, maskByDefault: true },
  { id: 'jwt', label: 'JWT token', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, maskByDefault: true },
  { id: 'api-key', label: 'API key', pattern: /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abposr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b/g, maskByDefault: true },
  { id: 'private-key', label: 'Private key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, maskByDefault: true },
  {
    id: 'possible-secret',
    label: 'Long random value that may be a secret',
    pattern: /\b(?=[A-Za-z0-9_-]{32,}\b)(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{32,}\b/g,
    maskByDefault: false,
  },
];

interface StringSlot {
  path: string;
  get: () => string;
  set: (v: string) => void;
}

/** Every user visible string in a bundle, with a path like `console[3].message`. */
function stringSlots(bundle: Bundle, includeDom: boolean): StringSlot[] {
  const slots: StringSlot[] = [];
  const add = (path: string, obj: Record<string, unknown>, key: string) => {
    if (typeof obj[key] === 'string' && obj[key] !== '') {
      slots.push({ path, get: () => obj[key] as string, set: (v) => (obj[key] = v) });
    }
  };
  add('environment.url', bundle.environment as unknown as Record<string, unknown>, 'url');
  add('environment.title', bundle.environment as unknown as Record<string, unknown>, 'title');
  bundle.steps.forEach((s, i) => {
    const o = s as unknown as Record<string, unknown>;
    add(`steps[${i}].url`, o, 'url');
    add(`steps[${i}].value`, o, 'value');
    if (s.target) add(`steps[${i}].target.text`, s.target as unknown as Record<string, unknown>, 'text');
  });
  bundle.console.forEach((c, i) => {
    const o = c as unknown as Record<string, unknown>;
    add(`console[${i}].message`, o, 'message');
    add(`console[${i}].stack`, o, 'stack');
  });
  bundle.network.forEach((n, i) => {
    const o = n as unknown as Record<string, unknown>;
    add(`network[${i}].url`, o, 'url');
    for (const h of Object.keys(n.requestHeaders)) add(`network[${i}].requestHeaders.${h}`, n.requestHeaders, h);
    for (const h of Object.keys(n.responseHeaders)) add(`network[${i}].responseHeaders.${h}`, n.responseHeaders, h);
    if (n.requestBody) add(`network[${i}].requestBody`, n.requestBody as unknown as Record<string, unknown>, 'text');
    if (n.responseBody) add(`network[${i}].responseBody`, n.responseBody as unknown as Record<string, unknown>, 'text');
  });
  if (includeDom) {
    bundle.dom.forEach((d, i) => walkDomStrings(d, `dom[${i}]`, slots));
  }
  return slots;
}

function walkDomStrings(node: unknown, path: string, slots: StringSlot[], depth = 0): void {
  if (depth > 200 || !node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((v, i) => {
      if (typeof v === 'string') slots.push({ path: `${path}[${i}]`, get: () => node[i] as string, set: (s) => (node[i] = s) });
      else walkDomStrings(v, `${path}[${i}]`, slots, depth + 1);
    });
    return;
  }
  const obj = node as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (typeof v === 'string') {
      // Skip style sheets and image data, which are large and rarely hold personal data.
      if (k === '_cssText' || k === 'rr_dataURL' || v.startsWith('data:')) continue;
      if (k === 'textContent' || k === 'value' || k === 'text' || k === 'placeholder' || k === 'title' || k === 'alt' || k === 'href') {
        slots.push({ path: `${path}.${k}`, get: () => obj[k] as string, set: (s) => (obj[k] = s) });
      }
    } else if (v && typeof v === 'object') {
      walkDomStrings(v, `${path}.${k}`, slots, depth + 1);
    }
  }
}

function previewOf(text: string, index: number, match: string): string {
  const before = text.slice(Math.max(0, index - 20), index).replace(/\s+/g, ' ');
  const after = text.slice(index + match.length, index + match.length + 20).replace(/\s+/g, ' ');
  const shown = match.length > 6 ? `${match.slice(0, 2)}…${match.slice(-2)}` : '…';
  return `${before}[${shown}]${after}`;
}

export interface ScanOptions {
  rules?: readonly ScanRule[];
  /** Also scan page text inside the replay. Default true. */
  includeDom?: boolean;
  /** Stop listing a rule after this many findings. Default 50. */
  maxPerRule?: number;
}

/** Lists risky values left in a bundle. Does not change the bundle. */
export function scanBundle(bundle: Bundle, opts: ScanOptions = {}): RedactionFinding[] {
  const rules = opts.rules ?? SCAN_RULES;
  const max = opts.maxPerRule ?? 50;
  const counts = new Map<string, number>();
  const findings: RedactionFinding[] = [];
  for (const slot of stringSlots(bundle, opts.includeDom ?? true)) {
    const text = slot.get();
    for (const rule of rules) {
      if ((counts.get(rule.id) ?? 0) >= max) continue;
      const re = new RegExp(rule.pattern.source, rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`);
      for (const m of text.matchAll(re)) {
        if (rule.verify && !rule.verify(m[0])) continue;
        counts.set(rule.id, (counts.get(rule.id) ?? 0) + 1);
        findings.push({ rule: rule.id, path: slot.path, preview: previewOf(text, m.index ?? 0, m[0]), masked: false });
        if ((counts.get(rule.id) ?? 0) >= max) break;
      }
    }
  }
  return findings;
}

/**
 * Masks every match of the chosen rules across the bundle (in place) and records the findings
 * on `bundle.redaction`. Pass the rule ids the user chose to mask.
 */
export function applyRedaction(bundle: Bundle, ruleIds: readonly string[], opts: ScanOptions = {}): Bundle {
  const rules = (opts.rules ?? SCAN_RULES);
  const chosen = rules.filter((r) => ruleIds.includes(r.id));
  const findings = scanBundle(bundle, opts);
  const counter = new MaskCounter();
  for (const slot of stringSlots(bundle, opts.includeDom ?? true)) {
    let text = slot.get();
    let changed = false;
    for (const rule of chosen) {
      const re = new RegExp(rule.pattern.source, rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`);
      text = text.replace(re, (m) => {
        if (rule.verify && !rule.verify(m)) return m;
        changed = true;
        counter.add();
        return MASKED_VALUE;
      });
    }
    if (changed) slot.set(text);
  }
  bundle.redaction.findings = findings.map((f) => ({ ...f, masked: ruleIds.includes(f.rule) }));
  bundle.redaction.maskedCount += counter.count;
  return bundle;
}

/** The rules masked when the user makes no choice. */
export function defaultRedactionRules(rules: readonly ScanRule[] = SCAN_RULES): string[] {
  return rules.filter((r) => r.maskByDefault).map((r) => r.id);
}
