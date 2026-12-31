import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'

export interface AccessConfig {
  ACCESS_TEAM?: string
  ACCESS_AUD?: string
  OWNER_EMAIL: string
}

const sets = new Map<string, JWTVerifyGetKey>()
function keys(issuer: string) {
  let resolver = sets.get(issuer)
  if (!resolver) {
    resolver = createRemoteJWKSet(new URL(issuer + '/cdn-cgi/access/certs'))
    sets.set(issuer, resolver)
  }
  return resolver
}

export async function authorized(env: AccessConfig, token?: string, resolve = keys) {
  if (
    !token ||
    !env.OWNER_EMAIL ||
    !env.ACCESS_AUD ||
    !env.ACCESS_TEAM ||
    !/^[a-z0-9-]+$/.test(env.ACCESS_TEAM)
  )
    return false
  const issuer = 'https://' + env.ACCESS_TEAM + '.cloudflareaccess.com'
  try {
    const { payload } = await jwtVerify(token, resolve(issuer), {
      issuer,
      audience: env.ACCESS_AUD,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'email', 'sub'],
    })
    return (
      typeof payload.email === 'string' && payload.email.toLowerCase() === env.OWNER_EMAIL.toLowerCase()
    )
  } catch {
    return false
  }
}
