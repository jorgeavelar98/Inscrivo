import { describe, expect, it } from 'vitest'
import { OPS_HOME, OPS_LOGIN_PATH, isOpsPath, operatorAccess, opsLoginUrl, opsNextPath, parseOperatorEmails } from './operator-access'

const confirmed = '2026-12-12T00:00:00Z'

describe('parseOperatorEmails', () => {
  it('is empty when unset or blank, so nobody gets in', () => {
    expect(parseOperatorEmails(undefined).size).toBe(0)
    expect(parseOperatorEmails(null).size).toBe(0)
    expect(parseOperatorEmails('').size).toBe(0)
    expect(parseOperatorEmails('  ,  , ').size).toBe(0)
  })

  it('trims, lowercases and drops empty entries', () => {
    expect([...parseOperatorEmails(' Ana@Example.com ,bo@example.com,, ')]).toEqual(['ana@example.com', 'bo@example.com'])
  })

  it('keeps one entry per address', () => {
    expect([...parseOperatorEmails('ana@example.com,ANA@example.com, ana@example.com ')]).toEqual(['ana@example.com'])
  })
})

describe('operatorAccess', () => {
  const allowed = parseOperatorEmails('ana@example.com')

  it('is signed_out without a user', () => {
    expect(operatorAccess(null, allowed)).toEqual({ status: 'signed_out' })
  })

  it('lets in a confirmed, listed email whatever its case', () => {
    expect(operatorAccess({ email: ' ANA@example.com', email_confirmed_at: confirmed }, allowed)).toEqual({
      status: 'operator',
      email: 'ana@example.com',
    })
  })

  it('forbids an email that is not listed', () => {
    expect(operatorAccess({ email: 'owner@example.com', email_confirmed_at: confirmed }, allowed)).toEqual({
      status: 'forbidden',
      email: 'owner@example.com',
    })
  })

  it('forbids a listed email that is not confirmed', () => {
    expect(operatorAccess({ email: 'ana@example.com', email_confirmed_at: null }, allowed).status).toBe('forbidden')
    expect(operatorAccess({ email: 'ana@example.com' }, allowed).status).toBe('forbidden')
  })

  it('forbids a user with no email (phone sign-in)', () => {
    expect(operatorAccess({ email: null, email_confirmed_at: confirmed }, allowed)).toEqual({ status: 'forbidden', email: null })
    expect(operatorAccess({ email: '', email_confirmed_at: confirmed }, allowed)).toEqual({ status: 'forbidden', email: null })
  })

  it('forbids everyone when the list is empty', () => {
    expect(operatorAccess({ email: 'ana@example.com', email_confirmed_at: confirmed }, parseOperatorEmails('')).status).toBe('forbidden')
  })
})

describe('ops paths', () => {
  it('recognises console paths only', () => {
    expect(isOpsPath('/ops')).toBe(true)
    expect(isOpsPath('/ops/leads?page=2')).toBe(true)
    expect(isOpsPath('/ops?x=1')).toBe(true)
    expect(isOpsPath('/opsx')).toBe(false)
    expect(isOpsPath('/')).toBe(false)
  })

  it('opsNextPath keeps /ops paths and falls back to the console home', () => {
    expect(opsNextPath('/ops/leads?status=new')).toBe('/ops/leads?status=new')
    expect(opsNextPath('/pricing')).toBe(OPS_HOME)
    expect(opsNextPath('//evil.com/ops')).toBe(OPS_HOME)
    expect(opsNextPath('/\\evil.com')).toBe(OPS_HOME)
    expect(opsNextPath('https://evil.com/ops')).toBe(OPS_HOME)
    expect(opsNextPath(undefined)).toBe(OPS_HOME)
    expect(opsNextPath(['/ops/leads'])).toBe(OPS_HOME)
  })

  it('opsNextPath never returns the login page, which would loop', () => {
    expect(opsNextPath(OPS_LOGIN_PATH)).toBe(OPS_HOME)
    expect(opsNextPath(`${OPS_LOGIN_PATH}?next=/ops`)).toBe(OPS_HOME)
  })

  it('opsLoginUrl carries next, except for the home', () => {
    expect(opsLoginUrl('/ops')).toBe(OPS_LOGIN_PATH)
    expect(opsLoginUrl('/ops/leads?page=2')).toBe('/ops/login?next=%2Fops%2Fleads%3Fpage%3D2')
  })
})
