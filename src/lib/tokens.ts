/**
 * Secret link tokens (invites now; booking manage links and calendar feeds later). The raw token
 * goes in the link and is shown once; only its SHA-256 is stored, so a database leak can't be
 * replayed as working links.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/** 32 random bytes, URL-safe (43 characters, no padding). */
export function generateToken(): string {
  return randomBytes(32).toString('base64url')
}

/** Hex SHA-256 of a token, the form stored in `*_token_hash` columns. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** Tokens we issue are 43 base64url characters; anything else is rejected before a lookup. */
export function isWellFormedToken(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token)
}

/** Constant-time comparison of a token against a stored hash. */
export function tokenMatches(token: string, storedHash: string): boolean {
  const a = Buffer.from(hashToken(token), 'hex')
  const b = Buffer.from(storedHash, 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}
