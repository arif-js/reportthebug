/**
 * Locator candidates for an element, from most to least stable:
 * data-testid, ARIA role plus accessible name, label text, placeholder, visible text, then CSS.
 * Test generators pick the first unique one; bug reports show the most readable one.
 */
import type { Locator } from 'reportthebug-bundle-schema';

const TEST_ID_ATTRS = ['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa'];

const IMPLICIT_ROLES: Record<string, string | ((el: Element) => string | undefined)> = {
  button: 'button',
  a: (el) => (el.hasAttribute('href') ? 'link' : undefined),
  select: (el) => (el.hasAttribute('multiple') || Number(el.getAttribute('size') ?? 0) > 1 ? 'listbox' : 'combobox'),
  textarea: 'textbox',
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  h5: 'heading',
  h6: 'heading',
  img: (el) => (el.getAttribute('alt') === '' ? 'presentation' : 'img'),
  nav: 'navigation',
  main: 'main',
  form: 'form',
  dialog: 'dialog',
  li: 'listitem',
  ul: 'list',
  ol: 'list',
  table: 'table',
  tr: 'row',
  td: 'cell',
  th: 'columnheader',
  summary: 'button',
  option: 'option',
  input: (el) => {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    switch (type) {
      case 'button':
      case 'submit':
      case 'reset':
      case 'image':
        return 'button';
      case 'checkbox':
        return 'checkbox';
      case 'radio':
        return 'radio';
      case 'range':
        return 'slider';
      case 'number':
        return 'spinbutton';
      case 'search':
        return 'searchbox';
      case 'hidden':
        return undefined;
      default:
        return el.hasAttribute('list') ? 'combobox' : 'textbox';
    }
  },
};

export function roleOf(el: Element): string | undefined {
  const explicit = el.getAttribute('role')?.trim().split(/\s+/)[0];
  if (explicit) return explicit;
  const implicit = IMPLICIT_ROLES[el.tagName.toLowerCase()];
  if (typeof implicit === 'function') return implicit(el);
  return implicit;
}

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

function labelText(el: Element): string {
  const doc = el.ownerDocument;
  const id = el.getAttribute('id');
  if (id) {
    const label = doc.querySelector(`label[for="${cssEscape(id)}"]`);
    if (label) return clean(label.textContent);
  }
  const wrapping = el.closest('label');
  if (wrapping) return clean(wrapping.textContent);
  return '';
}

/** A simplified accessible name: aria-labelledby, aria-label, label, alt, value, text, title, placeholder. */
export function accessibleName(el: Element): string {
  const doc = el.ownerDocument;
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => clean(doc.getElementById(id)?.textContent))
      .filter(Boolean)
      .join(' ');
    if (text) return text;
  }
  const aria = clean(el.getAttribute('aria-label'));
  if (aria) return aria;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'select' || tag === 'textarea') {
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    if (['button', 'submit', 'reset'].includes(type)) {
      return clean(el.getAttribute('value')) || (type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : '');
    }
    if (type === 'image') return clean(el.getAttribute('alt'));
    const label = labelText(el);
    if (label) return label;
    return clean(el.getAttribute('title')) || clean(el.getAttribute('placeholder'));
  }
  if (tag === 'img') return clean(el.getAttribute('alt')) || clean(el.getAttribute('title'));
  const text = clean((el as HTMLElement).innerText ?? el.textContent);
  if (text) return text.slice(0, 120);
  return clean(el.getAttribute('title'));
}

export function cssEscape(value: string): string {
  const css = (globalThis as { CSS?: { escape?: (v: string) => string } }).CSS;
  if (css?.escape) return css.escape(value);
  return value.replace(/([^a-zA-Z0-9_-])/g, '\\$1');
}

function countMatches(doc: Document, selector: string): number {
  try {
    return doc.querySelectorAll(selector).length;
  } catch {
    return 0;
  }
}

function looksGenerated(token: string): boolean {
  // Hashed or framework generated names (css modules, styled components, tailwind arbitrary values).
  return /\d{3,}|[a-z]+-(?=[a-zA-Z0-9]*\d)(?=[a-zA-Z0-9]*[a-zA-Z])[a-zA-Z0-9]{5,}$|^css-|^sc-|^jsx-|^_|\[|:/.test(token) || token.length > 40;
}

/** A unique CSS selector, preferring ids and stable classes, falling back to :nth-of-type. */
export function cssPath(el: Element): string {
  const doc = el.ownerDocument;
  const parts: string[] = [];
  let node: Element | null = el;
  while (node && node.nodeType === 1 && node !== doc.documentElement) {
    const tag = node.tagName.toLowerCase();
    const id = node.getAttribute('id');
    if (id && !looksGenerated(id) && countMatches(doc, `#${cssEscape(id)}`) === 1) {
      parts.unshift(`#${cssEscape(id)}`);
      break;
    }
    let part = tag;
    const classes = Array.from(node.classList).filter((c) => !looksGenerated(c)).slice(0, 2);
    if (classes.length) part += classes.map((c) => `.${cssEscape(c)}`).join('');
    const parent: Element | null = node.parentElement;
    if (parent) {
      const same = Array.from(parent.children).filter((c) => c.tagName === node!.tagName);
      if (same.length > 1) {
        const sameWithClasses = same.filter((c) => classes.every((cl) => c.classList.contains(cl)));
        if (sameWithClasses.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
    }
    parts.unshift(part);
    const selector = parts.join(' > ');
    if (countMatches(doc, selector) === 1) return selector;
    node = parent;
  }
  return parts.join(' > ') || el.tagName.toLowerCase();
}

/** Short visible text of an element, for "Clicked “Save”" style step labels. */
export function shortText(el: Element, max = 80): string {
  const tag = el.tagName.toLowerCase();
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    if (['button', 'submit', 'reset'].includes(type)) return clean(el.getAttribute('value')).slice(0, max);
    return '';
  }
  return clean((el as HTMLElement).innerText ?? el.textContent).slice(0, max);
}

/** All locator candidates for an element, best first. */
export function getLocators(el: Element): Locator[] {
  const doc = el.ownerDocument;
  const out: Locator[] = [];
  for (const attr of TEST_ID_ATTRS) {
    const v = el.getAttribute(attr);
    if (v) {
      out.push({ kind: 'testid', value: v, matches: countMatches(doc, `[${attr}="${cssEscape(v)}"]`) });
      break;
    }
  }
  const role = roleOf(el);
  const name = accessibleName(el);
  if (role && name && role !== 'presentation' && role !== 'none') {
    let matches = 0;
    const candidates = Array.from(doc.querySelectorAll(`${el.tagName.toLowerCase()},[role="${cssEscape(role)}"]`)).slice(0, 500);
    for (const c of candidates) {
      if (roleOf(c) === role && accessibleName(c) === name) matches++;
      if (matches > 5) break;
    }
    out.push({ kind: 'role', value: role, name, matches });
  }
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'select' || tag === 'textarea') {
    const label = labelText(el) || clean(el.getAttribute('aria-label'));
    if (label) out.push({ kind: 'label', value: label });
    const placeholder = clean(el.getAttribute('placeholder'));
    if (placeholder) out.push({ kind: 'placeholder', value: placeholder, matches: countMatches(doc, `[placeholder="${cssEscape(placeholder)}"]`) });
  } else {
    const text = shortText(el, 60);
    if (text && text.length <= 60) out.push({ kind: 'text', value: text });
  }
  const css = cssPath(el);
  out.push({ kind: 'css', value: css, matches: countMatches(doc, css) });
  return out;
}

/** The best single locator: the first candidate that matched exactly one element. */
export function bestLocator(locators: readonly Locator[]): Locator | undefined {
  return locators.find((l) => l.matches === 1) ?? locators[0];
}

/** A human readable description of a locator, for example: button “Save”. */
export function describeLocator(l: Locator | undefined): string {
  if (!l) return 'an element';
  switch (l.kind) {
    case 'testid':
      return `[data-testid=${l.value}]`;
    case 'role':
      return `${l.value} “${l.name ?? ''}”`;
    case 'label':
      return `field “${l.value}”`;
    case 'placeholder':
      return `field “${l.value}”`;
    case 'text':
      return `“${l.value}”`;
    default:
      return l.value;
  }
}
