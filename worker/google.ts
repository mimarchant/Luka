import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { base64url, createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { loginPage } from './login.ts'

import type { Bindings } from './index.ts'

type RequestContext = Context<{ Bindings: Bindings }>
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))
const challengeCookie = '__Host-luka-challenge'
const sessionCookie = '__Host-luka-session'
const secure = { path: '/', secure: true, httpOnly: true, sameSite: 'Lax' } as const
const sessionSeconds = 24 * 60 * 60
const random = () => base64url.encode(crypto.getRandomValues(new Uint8Array(32)))
const valid = (value?: string): value is string => !!value && /^[\w-]{43}$/.test(value)

async function digest(value: string) {
  return base64url.encode(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
  )
}

export function configured(env: Bindings) {
  return (
    /^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(env.GOOGLE_CLIENT_ID ?? '') &&
    /^[^@\s]+@gmail\.com$/i.test(env.OWNER_EMAIL ?? '')
  )
}

export async function login(c: RequestContext) {
  const challenge = random()
  setCookie(c, challengeCookie, challenge, { ...secure, maxAge: 600 })
  return loginPage(c, c.env.GOOGLE_CLIENT_ID!, await digest(challenge), random())
}

// Bind a session to this installation. Replacing the owner or client invalidates old cookies.
function sessionHash(c: RequestContext, id: string) {
  return digest(JSON.stringify([c.env.GOOGLE_CLIENT_ID, c.env.OWNER_EMAIL.toLowerCase(), id]))
}

export async function signedIn(c: RequestContext) {
  const id = getCookie(c, sessionCookie)
  if (!valid(id)) return false
  return !!(await c.env.DB.prepare(
    'SELECT 1 FROM google_sessions WHERE id_hash = ? AND revoked = 0 AND expires_at > unixepoch()',
  )
    .bind(await sessionHash(c, id))
    .first())
}

export async function signIn(c: RequestContext, keys: JWTVerifyGetKey = googleKeys) {
  const challenge = getCookie(c, challengeCookie)
  if (!valid(challenge)) return c.body(null, 401)
  const input = await c.req.json<{ credential?: string }>().catch(() => null)
  if (typeof input?.credential !== 'string') return c.body(null, 400)
  const nonce = await digest(challenge)
  try {
    const { payload } = await jwtVerify(input.credential, keys, {
      algorithms: ['RS256'],
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: c.env.GOOGLE_CLIENT_ID!,
      maxTokenAge: '10m',
      requiredClaims: ['sub', 'email', 'email_verified', 'exp', 'nonce'],
    })
    if (
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      payload.nonce !== nonce ||
      payload.email_verified !== true ||
      typeof payload.email !== 'string' ||
      payload.email.toLowerCase() !== c.env.OWNER_EMAIL.toLowerCase() ||
      payload.aud !== c.env.GOOGLE_CLIENT_ID ||
      (payload.azp !== undefined && payload.azp !== c.env.GOOGLE_CLIENT_ID)
    ) {
      return c.body(null, 401)
    }
  } catch {
    return c.body(null, 401)
  }
  const id = random()
  const db = c.env.DB
  // The unique nonce prevents two simultaneous requests from using the same challenge.
  const [, insert] = await db.batch([
    db.prepare('DELETE FROM google_sessions WHERE expires_at <= unixepoch()'),
    db
      .prepare(
        'INSERT INTO google_sessions (id_hash, nonce, expires_at) VALUES (?, ?, unixepoch() + ?) ON CONFLICT(nonce) DO NOTHING',
      )
      .bind(await sessionHash(c, id), nonce, sessionSeconds),
  ])
  if (insert.meta.changes !== 1) return c.body(null, 401)
  setCookie(c, challengeCookie, '', { ...secure, maxAge: 0 })
  setCookie(c, sessionCookie, id, { ...secure, maxAge: sessionSeconds })
  return c.body(null, 204)
}

export async function signOut(c: RequestContext) {
  const id = getCookie(c, sessionCookie)
  if (valid(id)) {
    // Keep the spent nonce until expiry, even after a logout.
    await c.env.DB.prepare('UPDATE google_sessions SET revoked = 1 WHERE id_hash = ?')
      .bind(await sessionHash(c, id))
      .run()
  }
  setCookie(c, sessionCookie, '', { ...secure, maxAge: 0 })
  return c.redirect('/', 303)
}
