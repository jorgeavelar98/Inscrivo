import { describe, expect, it } from 'vitest'
import { generateToken, hashToken, isWellFormedToken, tokenMatches } from './tokens'

describe('tokens', () => {
  it('generates unique, well-formed URL-safe tokens', () => {
    const a = generateToken()
    const b = generateToken()
    expect(a).not.toBe(b)
    expect(isWellFormedToken(a)).toBe(true)
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('hashes deterministically to hex SHA-256', () => {
    expect(hashToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(hashToken('abc')).toBe(hashToken('abc'))
  })

  it('rejects malformed tokens', () => {
    for (const bad of [undefined, null, 42, '', 'short', `${generateToken()}x`, 'a'.repeat(42) + '!']) {
      expect(isWellFormedToken(bad)).toBe(false)
    }
  })

  it('matches a token only against its own hash', () => {
    const token = generateToken()
    expect(tokenMatches(token, hashToken(token))).toBe(true)
    expect(tokenMatches(generateToken(), hashToken(token))).toBe(false)
    expect(tokenMatches(token, 'not-hex')).toBe(false)
  })
})
