/**
 * What each platform switch means once its fallback is applied: pure, so every fallback is tested.
 * A switch left empty in /ops follows what was there before Phase 9 (an env var, the code's
 * default), so deploying it changed nothing; once an operator sets it, the setting wins.
 */
import { z } from 'zod'

export const operatorEmail = z.string().trim().toLowerCase().email().max(254)
const dedupe = (list: string[]) => [...new Set(list)]
/** Up to ten addresses, each once (the database checks the same) */
export const emailList = z.array(operatorEmail).max(10).transform(dedupe)
/** Up to twenty names, each once */
export const nameList = z.array(z.string().trim().min(1).max(60)).max(20).transform(dedupe)

/** A comma-separated env value as a list: trimmed, empty entries dropped. */
export function splitList(raw: string | null | undefined): string[] {
  return dedupe((raw ?? '').split(',').map((s) => s.trim()).filter(Boolean))
}

/** Where owners are told to write: the setting, else the brand's address (SUPPORT_EMAIL, else the code's default). */
export function effectiveSupportEmail(setting: string | null, fallback: string): string {
  return setting ?? fallback
}

/** Who gets the operator alerts: the list set in /ops, else every operator. */
export function effectiveAlertRecipients(setting: readonly string[], operators: readonly string[]): string[] {
  return setting.length ? [...setting] : [...operators]
}

/** The names leads can be assigned to: the list set in /ops (even empty), else OPERATOR_ASSIGNEES. */
export function effectiveLeadAssignees(setting: readonly string[] | null, env: string | null | undefined): string[] {
  return setting ? [...setting] : splitList(env)
}

/** Whether the dashboard's sign-in shows "Continue with Google": the switch, else the env flag. */
export function effectiveGoogleSignIn(setting: boolean | null, envFlag: boolean): boolean {
  return setting ?? envFlag
}

/** Whether customers may verify by SMS: only while the switch is on and Twilio is configured. */
export function effectivePhoneVerification(setting: boolean, twilioConfigured: boolean): boolean {
  return setting && twilioConfigured
}
