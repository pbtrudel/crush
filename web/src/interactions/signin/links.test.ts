import { describe, expect, it } from 'vitest'

import { hostOf, webHref } from './links'

describe('webHref', () => {
  it('keeps web addresses and refuses every other scheme', () => {
    expect(webHref('https://github.com/login/device')).toBe('https://github.com/login/device')
    expect(webHref('http://127.0.0.1:1455/start')).toBe('http://127.0.0.1:1455/start')
    expect(webHref('javascript:alert(1)')).toBeNull()
    expect(webHref('mailto:a@b.c')).toBeNull()
    expect(webHref('//evil.example')).toBeNull()
    expect(webHref('')).toBeNull()
    expect(hostOf('https://github.com/login/device')).toBe('github.com')
  })

  it('canonicalises the address the parser hands back', () => {
    expect(webHref(' HTTPS://GitHub.com/login/device ')).toBe('https://github.com/login/device')
    expect(webHref('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(webHref('/login/device')).toBeNull()
  })

  it('keeps the port a loopback page listens on', () => {
    expect(hostOf(webHref('http://127.0.0.1:1455/start') ?? '')).toBe('127.0.0.1:1455')
  })
})
