import { createRemoteJWKSet, errors, jwtVerify } from 'jose'

export type AccessConfig = { issuer: string; audience: string; email: string }

export async function verifyAdmin(assertion: string, { issuer, audience, email }: AccessConfig) {
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) || !audience) return false
  const keys = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer))
  try {
    const { payload } = await jwtVerify(assertion, keys, {
      issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'sub'],
    })
    // Previously issued Access tokens can outlive a policy change.
    return payload.type === 'app' && typeof payload.email === 'string' && !!email.trim() &&
      payload.email.trim().toLowerCase() === email.trim().toLowerCase()
  } catch (error) {
    if (error instanceof errors.JOSEError) return false
    throw new Error('Access verification unavailable.')
  }
}
