/**
 * Scrubs steps captured before extension settings finished loading, so turning on
 * maskAllText or maskInputs still hides early interactions before they reach storage.
 */
import { MASKED_VALUE, type CapturedEvent } from 'reportthebug-capture-core';

export function scrubEarlyEvent(event: CapturedEvent, masking: { maskInputs: boolean; maskAllText: boolean }): CapturedEvent {
  if (event.kind !== 'step') return event;
  const step = event.data;
  let changed = false;
  let target = step.target;
  let value = step.value;
  let masked = step.masked;

  if (masking.maskAllText) {
    if (target) {
      const nextLocators = target.locators.map((l) =>
        l.kind === 'text' || l.kind === 'label' || l.kind === 'placeholder'
          ? { ...l, value: MASKED_VALUE }
          : l.kind === 'role'
            ? { ...l, name: MASKED_VALUE }
            : l,
      );
      const nextText = target.text !== undefined ? MASKED_VALUE : undefined;
      target = {
        ...target,
        locators: nextLocators,
        ...(nextText !== undefined ? { text: nextText } : {}),
      };
      changed = true;
    }
    if (step.type === 'select' && value !== undefined && value !== MASKED_VALUE) {
      value = MASKED_VALUE;
      masked = true;
      changed = true;
    }
  }

  if (masking.maskInputs && (step.type === 'input' || step.type === 'change') && value !== undefined && value !== MASKED_VALUE) {
    value = MASKED_VALUE;
    masked = true;
    changed = true;
  }

  if (!changed) return event;
  return {
    ...event,
    data: {
      ...step,
      ...(target ? { target } : {}),
      ...(value !== undefined ? { value } : {}),
      ...(masked !== undefined ? { masked } : {}),
    },
  };
}
