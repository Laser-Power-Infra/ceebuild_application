/**
 * "Section release" (Puja 06-12-2026, Factory menu restructure): one screen merging Part validation
 * (`/planning/validation`), Part drawings (validation) (`/factory/drawing-validation`) and Production & approved
 * drawings (`/production/drawings`). Bar lengths are entered in step 1 (each part line: length / qty accepted or
 * corrected); the production order shows both drawings (approved + production) in step 3. The old URLs open the same
 * screen with their step picked. Pure and client-safe.
 */

export interface ReleaseStep {
  key: 'parts' | 'drawings' | 'order';
  en: string;
  hi: string;
  /** What the step is for, one line. */
  what: string;
  /** Old page that shows this step (still works). */
  oldHref: string;
}

export const RELEASE_STEPS: ReleaseStep[] = [
  { key: 'parts', en: '1 · Part list & bar lengths', hi: '1 · पार्ट लिस्ट और बार लंबाई', what: 'Per order: every part line (mark, section, length, qty) accepted or corrected – the bar lengths are entered here before the indent is issued.', oldHref: '/planning/validation' },
  { key: 'drawings', en: '2 · Part drawings to validate', hi: '2 · पार्ट ड्रॉइंग वैलिडेशन', what: 'Generated part / assembly drawings checked sheet by sheet against the client’s approved drawing.', oldHref: '/factory/drawing-validation' },
  { key: 'order', en: '3 · Production order – both drawings', hi: '3 · प्रोडक्शन ऑर्डर – दोनों ड्रॉइंग', what: 'The order’s marks with the approved drawing and the production (part) drawing side by side.', oldHref: '/production/drawings' },
];

export const SECTION_RELEASE = '/factory/section-release';

export const releaseStepOf = (key: string | null | undefined): ReleaseStep => RELEASE_STEPS.find((s) => s.key === key) ?? RELEASE_STEPS[0];

/** Link of a step (keeps the order picked, when given). */
export function releaseStepHref(key: ReleaseStep['key'], orderId?: number | null): string {
  const q = new URLSearchParams({ step: key });
  if (orderId) q.set('order', String(orderId));
  return `${SECTION_RELEASE}?${q.toString()}`;
}
