/** Turns a draft into the bundle that is saved or sent: the reporter's words, the edited screenshot and the chosen redactions. */
import { applyRedaction, maskSecretsInText, type Bundle } from 'reportthebug-capture-core';

export interface FinalizeInput {
  title?: string;
  description?: string;
  /** Rule ids from the redaction scan that the reporter chose to mask. */
  maskRules: string[];
  /** The edited screenshot, replacing the first one. */
  screenshot?: { dataUrl: string; annotated: boolean };
}

export function finalizeBundle(draft: Bundle, input: FinalizeInput): Bundle {
  const bundle = structuredClone(draft);
  const title = input.title?.trim();
  const description = input.description?.trim();
  if (title) bundle.meta.title = maskSecretsInText(title);
  else delete bundle.meta.title;
  if (description) bundle.meta.description = maskSecretsInText(description);
  else delete bundle.meta.description;
  const first = bundle.screenshots[0];
  if (input.screenshot && first) {
    first.dataUrl = input.screenshot.dataUrl;
    first.annotated = input.screenshot.annotated;
  }
  return applyRedaction(bundle, input.maskRules);
}
