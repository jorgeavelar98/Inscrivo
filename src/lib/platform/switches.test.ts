import { describe, expect, it } from 'vitest'
import {
  effectiveAlertRecipients,
  effectiveGoogleSignIn,
  effectiveLeadAssignees,
  effectivePhoneVerification,
  effectiveSupportEmail,
  emailList,
  nameList,
  splitList,
} from './switches'

describe('what each platform switch means once its fallback applies', () => {
  it('support email: the setting, else the brand address', () => {
    expect(effectiveSupportEmail(null, 'hello@example.com')).toBe('hello@example.com')
    expect(effectiveSupportEmail('help@example.com', 'hello@example.com')).toBe('help@example.com')
  })
  it('alerts go to the list set in /ops, else to every operator', () => {
    expect(effectiveAlertRecipients([], ['a@example.com', 'b@example.com'])).toEqual(['a@example.com', 'b@example.com'])
    expect(effectiveAlertRecipients(['c@example.com'], ['a@example.com'])).toEqual(['c@example.com'])
  })
  it('lead assignees: the list set in /ops, even empty, else the env list', () => {
    expect(effectiveLeadAssignees(null, ' Ana, Bo ,,Ana')).toEqual(['Ana', 'Bo'])
    expect(effectiveLeadAssignees(null, undefined)).toEqual([])
    expect(effectiveLeadAssignees([], 'Ana')).toEqual([])
    expect(effectiveLeadAssignees(['Cy'], 'Ana')).toEqual(['Cy'])
  })
  it('the Google button follows the env flag until set, then the switch', () => {
    expect(effectiveGoogleSignIn(null, true)).toBe(true)
    expect(effectiveGoogleSignIn(null, false)).toBe(false)
    expect(effectiveGoogleSignIn(false, true)).toBe(false)
    expect(effectiveGoogleSignIn(true, false)).toBe(true)
  })
  it('phone codes need the switch and Twilio both', () => {
    expect(effectivePhoneVerification(true, true)).toBe(true)
    expect(effectivePhoneVerification(true, false)).toBe(false)
    expect(effectivePhoneVerification(false, true)).toBe(false)
  })
})

describe('list inputs', () => {
  it('normalizes and de-duplicates emails, and refuses a bad one or too many', () => {
    expect(emailList.parse([' A@Example.com', 'a@example.com', 'b@example.com'])).toEqual(['a@example.com', 'b@example.com'])
    expect(emailList.safeParse(['nope']).success).toBe(false)
    expect(emailList.safeParse(Array.from({ length: 11 }, (_, i) => `p${i}@example.com`)).success).toBe(false)
  })
  it('trims names, refuses empty or long ones', () => {
    expect(nameList.parse([' Ana ', 'Ana', 'Bo'])).toEqual(['Ana', 'Bo'])
    expect(nameList.safeParse(['  ']).success).toBe(false)
    expect(nameList.safeParse(['x'.repeat(61)]).success).toBe(false)
  })
  it('splits an env list', () => {
    expect(splitList(undefined)).toEqual([])
    expect(splitList('a, b,,a')).toEqual(['a', 'b'])
  })
})
