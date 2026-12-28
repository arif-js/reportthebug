// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { bestLocator, describeStep, getLocators, installStepCapture, type CapturedEvent, type Step } from '../src/index.js';

beforeEach(() => {
  document.body.innerHTML = `
    <form id="checkout">
      <label for="email">Email</label><input id="email" name="email" type="email" placeholder="you@example.com">
      <label>Password <input id="pw" type="password" name="password"></label>
      <select id="size" aria-label="Size"><option value="s">Small</option><option value="l">Large</option></select>
      <input type="checkbox" id="terms" aria-label="Accept terms">
      <button type="submit" data-testid="pay-button" class="btn btn-primary">Pay now</button>
      <button type="button" class="css-1x2y3z"><span>Save</span></button>
    </form>
    <a href="/help">Help</a>`;
});

function capture(): { steps: Step[]; stop: () => void } {
  const steps: Step[] = [];
  const stop = installStepCapture(document, (e: CapturedEvent) => {
    if (e.kind === 'step') steps.push(e.data);
  }, { inputDebounceMs: 10, urlPollMs: 10_000 });
  return { steps, stop };
}

describe('locators', () => {
  it('lists candidates from most to least stable', () => {
    const button = document.querySelector('[data-testid="pay-button"]')!;
    const kinds = getLocators(button).map((l) => l.kind);
    expect(kinds).toEqual(['testid', 'role', 'text', 'css']);
    expect(bestLocator(getLocators(button))).toMatchObject({ kind: 'testid', value: 'pay-button', matches: 1 });
  });

  it('uses role and name for buttons without a test id, and skips generated class names', () => {
    const save = document.querySelector('.css-1x2y3z')!;
    const locators = getLocators(save);
    expect(locators[0]).toMatchObject({ kind: 'role', value: 'button', name: 'Save', matches: 1 });
    const css = locators.find((l) => l.kind === 'css')!;
    expect(css.value).not.toContain('css-1x2y3z');
    expect(document.querySelectorAll(css.value)).toHaveLength(1);
  });

  it('uses labels and placeholders for fields', () => {
    const email = document.getElementById('email')!;
    const locators = getLocators(email);
    expect(locators.find((l) => l.kind === 'role')).toMatchObject({ value: 'textbox', name: 'Email' });
    expect(locators.find((l) => l.kind === 'label')).toMatchObject({ value: 'Email' });
    expect(locators.find((l) => l.kind === 'placeholder')).toMatchObject({ value: 'you@example.com' });
    expect(locators.find((l) => l.kind === 'css')).toMatchObject({ value: '#email' });
  });
});

describe('step capture', () => {
  it('records clicks on the nearest interactive element', () => {
    const { steps, stop } = capture();
    (document.querySelector('.css-1x2y3z span') as HTMLElement).click();
    stop();
    expect(steps).toHaveLength(1);
    expect(steps[0]!.type).toBe('click');
    expect(steps[0]!.target!.tag).toBe('button');
    expect(describeStep(steps[0]!)).toBe('Clicked button “Save”');
  });

  it('records one input step per field with the final value, masked by default', async () => {
    const { steps, stop } = capture();
    const email = document.getElementById('email') as HTMLInputElement;
    for (const v of ['a', 'an', 'ann@x.io']) {
      email.value = v;
      email.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await new Promise((r) => setTimeout(r, 40));
    stop();
    expect(steps.filter((s) => s.type === 'input')).toHaveLength(1);
    expect(steps[0]).toMatchObject({ type: 'input', value: '[masked]', masked: true });
    expect(describeStep(steps[0]!)).toBe('Typed a value into [textbox “Email”]'.replace('[textbox “Email”]', 'textbox “Email”'));
  });

  it('keeps typed values when masking is off, but never passwords', async () => {
    const steps: Step[] = [];
    const stop = installStepCapture(document, (e) => e.kind === 'step' && steps.push(e.data), {
      inputDebounceMs: 5,
      urlPollMs: 10_000,
      masking: { maskInputs: false, maskAllText: false },
    });
    const email = document.getElementById('email') as HTMLInputElement;
    email.value = 'ann@x.io';
    email.dispatchEvent(new Event('input', { bubbles: true }));
    const pw = document.getElementById('pw') as HTMLInputElement;
    pw.value = 'hunter2';
    pw.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    stop();
    expect(steps.map((s) => s.value).sort()).toEqual(['[masked]', 'ann@x.io']);
  });

  it('records selects, checkboxes, submits and Enter', () => {
    const { steps, stop } = capture();
    const size = document.getElementById('size') as HTMLSelectElement;
    size.value = 'l';
    size.dispatchEvent(new Event('change', { bubbles: true }));
    const terms = document.getElementById('terms') as HTMLInputElement;
    terms.checked = true;
    terms.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('email')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    document.getElementById('checkout')!.dispatchEvent(new Event('submit', { bubbles: true }));
    stop();
    expect(steps.map((s) => s.type)).toEqual(['select', 'check', 'keydown', 'submit']);
    expect(steps[0]!.value).toBe('Large');
    expect(steps[1]!.value).toBe('checked');
    expect(steps[2]!.key).toBe('Enter');
  });

  it('masks visible text in steps when mask all text is on', () => {
    const steps: Step[] = [];
    const stop = installStepCapture(document, (e) => e.kind === 'step' && steps.push(e.data), { urlPollMs: 10_000, masking: { maskInputs: true, maskAllText: true } });
    (document.querySelector('a') as HTMLElement).click();
    stop();
    expect(JSON.stringify(steps)).not.toContain('Help');
  });

  it('uses getMasking dynamically as settings finish loading', async () => {
    let liveMasking = { maskInputs: true, maskAllText: false };
    const steps: Step[] = [];
    const stop = installStepCapture(document, (e) => e.kind === 'step' && steps.push(e.data), {
      inputDebounceMs: 5,
      urlPollMs: 10_000,
      getMasking: () => liveMasking,
    });
    const email = document.getElementById('email') as HTMLInputElement;
    email.value = 'hidden@example.com';
    email.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 25));

    liveMasking = { maskInputs: false, maskAllText: false };
    email.value = 'visible@example.com';
    email.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 25));
    stop();

    expect(steps.filter((s) => s.type === 'input').map((s) => s.value)).toEqual(['[masked]', 'visible@example.com']);
  });
});

describe('css paths', () => {
  it('keeps readable ids and classes but skips hashed ones', () => {
    document.body.innerHTML = '<div id="more"><table id="details-table"></table><span class="title-a1b2c3">x</span></div>';
    expect(getLocators(document.getElementById('details-table')!).find((l) => l.kind === 'css')!.value).toBe('#details-table');
    expect(getLocators(document.querySelector('span')!).find((l) => l.kind === 'css')!.value).not.toContain('title-a1b2c3');
  });
});
