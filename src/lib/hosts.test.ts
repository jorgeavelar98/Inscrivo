import { describe, expect, it } from 'vitest'
import { classifyHost, slugify, slugProblem } from './hosts'

const legacy = ['preordy.com', 'www.preordy.com']

describe('classifyHost', () => {
  it.each([
    ['inscrivo.com', { kind: 'marketing' }],
    ['www.inscrivo.com', { kind: 'marketing' }],
    ['WWW.Inscrivo.com.', { kind: 'marketing' }],
    ['app.inscrivo.com', { kind: 'app' }],
    ['test-nails.inscrivo.com', { kind: 'tenant', slug: 'test-nails' }],
    ['api.inscrivo.com', { kind: 'marketing' }],
    ['a.b.inscrivo.com', { kind: 'marketing' }],
    ['preordy.com', { kind: 'legacy' }],
    ['www.preordy.com', { kind: 'legacy' }],
    ['bakery.example.com', { kind: 'custom', hostname: 'bakery.example.com' }],
    ['inscrivo-git-x.vercel.app', { kind: 'marketing' }],
  ])('%s', (host, expected) => {
    expect(classifyHost(host, 'inscrivo.com', legacy)).toEqual(expected)
  })

  it('handles local development hosts with ports', () => {
    expect(classifyHost('localhost:3000', 'localhost:3000')).toEqual({ kind: 'marketing' })
    expect(classifyHost('127.0.0.1:3000', 'localhost:3000')).toEqual({ kind: 'marketing' })
    expect(classifyHost('app.localhost:3000', 'localhost:3000')).toEqual({ kind: 'app' })
    expect(classifyHost('test-nails.localhost:3000', 'localhost:3000')).toEqual({ kind: 'tenant', slug: 'test-nails' })
    expect(classifyHost('mydomain.test:3000', 'localhost:3000')).toEqual({ kind: 'custom', hostname: 'mydomain.test' })
  })
})

describe('slugify', () => {
  it('makes URL-safe slugs', () => {
    expect(slugify('Test Nails & Spa')).toBe('test-nails-and-spa')
    expect(slugify('  Café Olé!! ')).toBe('cafe-ole')
    expect(slugify('---')).toBe('')
  })
})

describe('slugProblem', () => {
  it('rejects reserved and malformed slugs', () => {
    expect(slugProblem('app')).toBe('reserved')
    expect(slugProblem('-bad')).toBe('invalid')
    expect(slugProblem('Bad')).toBe('invalid')
    expect(slugProblem('good-slug')).toBeNull()
  })
})
