import { createRemoteJWKSet, errors, jwtVerify } from 'jose'

export type AccessConfig = { issuer: string; audience: string }

export async function verifyMember(assertion: string, { issuer, audience }: AccessConfig) {
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) || !audience) return false
  const keys = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer))
  try {
    const { payload } = await jwtVerify(assertion, keys, {
      issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'sub'],
    })
    // The app's only Access policy allows individual emails via one-time PIN.
    return payload.type === 'app' && typeof payload.email === 'string' && !!payload.email.trim()
  } catch (error) {
    if (error instanceof errors.JOSEError) return false
    throw new Error('Access verification unavailable.')
  }
}
