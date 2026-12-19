import { describe, expect, it } from 'vitest'
import { OPS_HOME, OPS_LOGIN_PATH, isOpsPath, normalizeOperatorEmail, operatorAccess, operatorChangeRefusal, operatorLookupFor, opsLoginUrl, opsNextPath, parseOperatorEmails } from './operator-access'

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
      root: true,
    })
  })

  it('lets in an operator added from /ops, as not permanent; unconfirmed, still not', () => {
    const added = new Set(['bo@example.com'])
    expect(operatorAccess({ email: 'Bo@example.com', email_confirmed_at: confirmed }, allowed, added)).toEqual({ status: 'operator', email: 'bo@example.com', root: false })
    expect(operatorAccess({ email: 'bo@example.com', email_confirmed_at: null }, allowed, added).status).toBe('forbidden')
    // A permanent operator is permanent even if also added
    expect(operatorAccess({ email: 'ana@example.com', email_confirmed_at: confirmed }, allowed, new Set(['ana@example.com']))).toMatchObject({ root: true })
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

describe('operatorLookupFor', () => {
  const roots = parseOperatorEmails('ana@example.com')
  it('asks the operators table only for a confirmed address that isn’t permanent', () => {
    expect(operatorLookupFor(null, roots)).toBeNull()
    expect(operatorLookupFor({ email: 'bo@example.com', email_confirmed_at: null }, roots)).toBeNull()
    expect(operatorLookupFor({ email: 'ANA@example.com', email_confirmed_at: confirmed }, roots)).toBeNull()
    expect(operatorLookupFor({ email: ' Bo@example.com', email_confirmed_at: confirmed }, roots)).toBe('bo@example.com')
  })
})

describe('operatorChangeRefusal', () => {
  const roots = parseOperatorEmails('ana@example.com')
  const added = new Set(['bo@example.com'])
  const root = { root: true }
  it('lets a permanent operator add a new address and remove an added one', () => {
    expect(operatorChangeRefusal({ kind: 'add', email: ' Cy@Example.com ' }, root, roots, added)).toBeNull()
    expect(operatorChangeRefusal({ kind: 'remove', email: 'bo@example.com' }, root, roots, added)).toBeNull()
  })
  it('refuses an added operator changing the list, whatever the change', () => {
    expect(operatorChangeRefusal({ kind: 'add', email: 'cy@example.com' }, { root: false }, roots, added)).toBe('not_root')
    expect(operatorChangeRefusal({ kind: 'remove', email: 'bo@example.com' }, { root: false }, roots, added)).toBe('not_root')
  })
  it('never touches a permanent operator, so nobody can lock everyone out', () => {
    expect(operatorChangeRefusal({ kind: 'remove', email: 'ANA@example.com' }, root, roots, added)).toBe('permanent')
    expect(operatorChangeRefusal({ kind: 'add', email: 'ana@example.com' }, root, roots, added)).toBe('permanent')
  })
  it('refuses a bad address, an operator twice, and removing someone who isn’t one', () => {
    for (const email of ['', 'nope', 'a@b', 42, null, `${'a'.repeat(250)}@b.co`]) expect(operatorChangeRefusal({ kind: 'add', email }, root, roots, added)).toBe('invalid_email')
    expect(operatorChangeRefusal({ kind: 'add', email: 'BO@example.com' }, root, roots, added)).toBe('already_operator')
    expect(operatorChangeRefusal({ kind: 'remove', email: 'cy@example.com' }, root, roots, added)).toBe('not_operator')
  })
  it('normalizes addresses the way the table keeps them', () => {
    expect(normalizeOperatorEmail(' Cy@Example.COM ')).toBe('cy@example.com')
    expect(normalizeOperatorEmail('two words@x.co')).toBeNull()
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
