// The wizard's API key screen (S3, web/ServerWizard.tsx; iPhone CreateServerViews.swift, Android setup/ServerWizard.kt):
// when it goes on to S4 and when it opens the company's key step in the create flow. Both read only the flow's own view
// (electron/createflow.cjs), never a flag of the screen: a screen that was drawn again (a reload, the app restarted,
// the phone rotated) or an error of an earlier key still on screen must not leave a taken key sitting on S3 in silence.
// The same cases run on every app: web/keystep.cases.json.

/** The few fields of the create flow's view these rules read. */
export type KeyView = { step?: string; provider?: string; busy?: string; creating?: boolean };

/**
 * S3 → S4: the flow at its plan step, not busy, means it read the account with the key. `leftPlan`: the person just
 * pressed Back on S4 and the flow has not said it left its plan step yet (else S3 would send them straight back).
 */
export function keyTaken(v: KeyView | null | undefined, leftPlan = false): boolean {
  return !!v && v.step === 'plan' && !v.busy && !v.creating && !leftPlan;
}

/**
 * S3 shown but the flow is not at this company's key step (the app restarted, the wizard came back here from where it
 * was saved): start it there, so a pasted key is taken instead of answered with "Pick the hosting company again".
 * `known`: the flow's view has been read (null before the first answer is not "no flow").
 */
export function keyStepStart(v: KeyView | null | undefined, who: string | null | undefined, known: boolean): boolean {
  if (!known || !who || who === 'other' || v?.creating) return false;
  return !v || v.step === 'provider' || v.provider !== who;
}
