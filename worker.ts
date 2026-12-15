import { z } from 'zod'
import { verifyMember, type AccessConfig } from './access'
import { allowed, apply, command, Conflict, type Device, type State } from './src/model'

interface Env { DB: D1Database; PHOTOS?: R2Bucket; LOCAL_DEMO?: string; LAYOUT_TRIAL?: string; PHOTO_PREVIEW?: string }
const json = (body: unknown, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
const problem = (error: string, status = 400) => json({ error }, status)
const deviceName = z.string().trim().min(1).max(60)
const role = z.enum(['member', 'display'])
const pairUnavailable = () => problem('This code expired or was already used. Start again on the other device.', 410)
async function digest(token: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('')
}
export function pairingNetwork(address: string) {
  if (!address.includes(':')) return address
  // Count IPv6 privacy addresses from the same /64 together.
  const [left, right] = new URL(`https://[${address}]`).hostname.slice(1, -1).split('::')
  const prefix = left ? left.split(':') : []
  const suffix = right ? right.split(':') : []
  const groups = [...prefix, ...Array(8 - prefix.length - suffix.length).fill('0'), ...suffix]
  return groups.slice(0, 4).join(':')
}
class EnrollmentExpired extends Error {}
async function read(db: D1Database, device: Device) {
  const row = await db.prepare(`SELECT revision, data FROM household
    WHERE id=1 AND EXISTS (SELECT 1 FROM active_devices WHERE id=?)`).bind(device.id)
    .first<{ revision: number; data: string }>()
  if (!row && await db.prepare('SELECT 1 FROM household WHERE id=1').first()) throw new EnrollmentExpired()
  if (!row) throw new Error('Apply the local D1 migration first.')
  return { revision: row.revision, state: JSON.parse(row.data) as State }
}
async function route(req: Request, env: Env) {
  const url = new URL(req.url)
  if (!url.pathname.startsWith('/api/')) return problem('Unknown endpoint.', 404)
  const path = url.pathname.slice(5)
  const db = env.DB
  const post = req.method === 'POST'
  if (post && req.headers.get('Origin') !== url.origin) return problem('Same-origin requests only.', 403)
  const local = env.LOCAL_DEMO === 'true' && ['localhost', '127.0.0.1'].includes(url.hostname)
  // Cookies are shared across ports, unlike IndexedDB and service workers.
  const trial = local && env.LAYOUT_TRIAL === 'true'
  const cookieName = trial ? 'stockroom_trial' : local && env.PHOTO_PREVIEW === 'true' ? 'stockroom_photos' : 'stockroom'
  const session = (token: string) => `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${local ? '' : '; Secure'}`
  const cookie = (key: string) => req.headers.get('Cookie')?.split(/;\s*/).find(c => c.startsWith(key + '='))?.slice(key.length + 1)
  const access = () => db.prepare('SELECT issuer,audience FROM email_login WHERE origin=?').bind(url.origin).first<AccessConfig>()
  const hasAccess = async () => !local && url.protocol === 'https:' && !!await access()
  if (post && path === 'email-start') {
    if (!await access()) return problem('Passkey and email sign-in are not configured at this address.', 403)
    const { name } = z.object({ name: deviceName }).parse(await req.json())
    return json({}, 200, { 'Set-Cookie': `__Host-stockroom_login=${encodeURIComponent(name)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=900` })
  }
  if (req.method === 'GET' && path === 'email') {
    // Access may skip the chooser. Setup must never consume a pending sign-in.
    if (url.searchParams.has('setup')) return new Response(null, { status: 303,
      headers: { 'Cache-Control': 'no-store', Location: '/?passkey=returned' } })
    const config = await access()
    const assertion = req.headers.get('Cf-Access-Jwt-Assertion')
    const name = cookie('__Host-stockroom_login')
    const headers = new Headers({ 'Cache-Control': 'no-store', Location: '/#email-failed' })
    headers.append('Set-Cookie', '__Host-stockroom_login=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0')
    const verified = name && config && assertion && await verifyMember(assertion, config).catch(() => {
      console.error('Email identity verification unavailable.')
      return false
    })
    if (name && verified) {
      const token = crypto.randomUUID()
      await db.prepare("INSERT INTO devices VALUES (?,?,'member',?,NULL)")
        .bind(crypto.randomUUID(), deviceName.parse(decodeURIComponent(name)), await digest(token)).run()
      headers.append('Set-Cookie', session(token))
      headers.set('Location', '/#signed-in')
    }
    return new Response(null, { status: 303, headers })
  }
  const token = cookie(cookieName)
  const enrollment = token && await db.prepare('SELECT id,name,role,valid_until FROM active_devices WHERE secret=?')
    .bind(await digest(token)).first<Device & { valid_until: number }>()
  const device = enrollment && { id: enrollment.id, name: enrollment.name, role: enrollment.role }
  if (post && (path === 'join/start' || path === 'join')) {
    const { code, name } = z.object({ code: z.string().max(100), name: deviceName.default('Web browser') }).parse(await req.json())
    const invalid = () => problem('Use a new invitation from an enrolled member.', 403)
    if (device) return path === 'join/start' ? json({ joined: true }) : invalid()
    if (path === 'join/start') {
      const claim = crypto.randomUUID()
      if (code || !local) {
        const result = await db.prepare(`INSERT OR REPLACE INTO join_claims
          SELECT id,? FROM devices WHERE secret=? AND expires>?`)
          .bind(await digest(claim), await digest(code), Date.now()).run()
        if (!result.meta.changes) return invalid()
      }
      return json({ joined: false }, 200, { 'Set-Cookie': session(claim) })
    }
    if (!token || req.headers.get('X-Stockroom-Snapshot') !== '2')
      return problem('Close all Stockroom tabs and reopen online before using this invitation. Keep site data intact.', 403)
    const secret = await digest(token)
    const result = !code && local
      ? await db.prepare(`INSERT INTO devices SELECT ?, 'Local owner', 'member', ?, NULL
          WHERE NOT EXISTS (SELECT 1 FROM devices)`).bind(crypto.randomUUID(), secret).run()
      : await db.prepare(`UPDATE devices SET secret=?, expires=NULL, name=coalesce(nullif(name,''),?)
          WHERE secret=? AND expires>? AND id=(SELECT invitation FROM join_claims WHERE claim=?)`)
          .bind(secret, name, await digest(code), Date.now(), secret).run()
    if (!result.meta.changes) return invalid()
    return json({})
  }
  if (post && path === 'pair/start' && !device) {
    const { name } = z.object({ name: deviceName }).parse(await req.json())
    const approval = crypto.randomUUID()
    const claim = crypto.randomUUID()
    const expires = Date.now() + 600_000
    const client = await digest(pairingNetwork(req.headers.get('CF-Connecting-IP') ?? 'unknown'))
    const [, inserted] = await db.batch([
      db.prepare('DELETE FROM pairing WHERE expires<=?').bind(Date.now()),
      db.prepare(`INSERT INTO pairing (approval,claim,name,expires,client_hash)
        SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM pairing)<32
          AND (SELECT count(*) FROM pairing WHERE client_hash=?)<4`)
        .bind(await digest(approval), await digest(claim), name, expires, client, client),
    ])
    if (!inserted.meta.changes) return problem('Too many pending sign-ins. Try again in ten minutes.', 429)
    // Activate this cookie only after approval. Losing the final poll response
    // cannot strand an enrollment whose cookie never reached the browser.
    return json({ approval, expires }, 200, { 'Set-Cookie': session(claim) })
  }
  if (post && (path === 'pair/claim' || path === 'pair/cancel')) {
    const { approval } = z.object({ approval: z.string().uuid() }).parse(await req.json())
    if (!token) return pairUnavailable()
    const key = await digest(token)
    const code = await digest(approval)
    if (path === 'pair/cancel') {
      const canceled = await db.prepare('DELETE FROM pairing WHERE claim=? AND approval=?').bind(key, code).run()
      if (!canceled.meta.changes && await db.prepare('SELECT 1 FROM active_devices WHERE secret=?').bind(key).first())
        return problem('Sign-in already completed. Reload to see the enrolled device.', 409)
      return json({})
    }
    if (device) return problem('Already signed in. Reload this page.', 409)
    const row = await db.prepare('SELECT role FROM pairing WHERE claim=? AND approval=? AND expires>?')
      .bind(key, code, Date.now()).first()
    if (!row) return pairUnavailable()
    if (!row.role) return json({ joined: false })
    const [insert] = await db.batch([
      db.prepare(`INSERT INTO devices SELECT ?,name,role,claim,NULL FROM pairing
        WHERE claim=? AND expires>? AND role IS NOT NULL AND approver IN (SELECT id FROM active_devices WHERE role='member')`).bind(crypto.randomUUID(), key, Date.now()),
      db.prepare('DELETE FROM pairing WHERE claim=?').bind(key),
    ])
    if (!insert.meta.changes) return pairUnavailable()
    return json({ joined: true })
  }
  if (!device) {
    const bootstrap = local && !await db.prepare('SELECT id FROM devices LIMIT 1').first()
    return json({ error: 'Enrollment required.', bootstrap, email: !!await access() }, 401)
  }
  const expected = req.headers.get('X-Stockroom-Device')
  if (expected && expected !== device.id) return problem('Enrollment changed. Refresh before continuing.', 412)
  if (post && path === 'logout') {
    if (!expected) return problem('Refresh before logging out.', 412)
    const cloudflare = await hasAccess()
    const result = await db.prepare(`DELETE FROM devices WHERE id=? AND (
      role='display' OR EXISTS (SELECT 1 FROM email_login WHERE origin=?)
      OR EXISTS (SELECT 1 FROM active_devices WHERE role='member' AND id<>?)
    )`).bind(device.id, url.origin, device.id).run()
    if (!result.meta.changes) return problem('Add another full-access browser before logging out. This is the last one and email recovery is not configured.', 409)
    const headers = new Headers({ 'Cache-Control': 'no-store' })
    headers.append('Set-Cookie', `${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${local ? '' : '; Secure'}`)
    headers.append('Set-Cookie', '__Host-stockroom_login=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0')
    return Response.json({ cloudflare }, { headers })
  }
  const outdated = (state: State) => req.headers.get('X-Stockroom-Snapshot') !== '2' &&
    state.items.some(i => i.tracking || i.group || i.unitRevision || (i.precision && !['exact', 'out'].includes(i.precision)))
  const update = () => problem('Stockroom has changed. Close all Stockroom tabs and reopen online to sync pending work. Do not clear site data.', 426)
  if (!post && path === 'state') {
    const snapshot = await read(db, device)
    if (outdated(snapshot.state)) return update()
    if (trial && snapshot.revision === 0) {
      const id = crypto.randomUUID()
      const now = Date.now()
      const action = { type: 'demo', withRequests: true } as const
      const state = apply(snapshot.state, { id, action }, device, now)
      await db.prepare(`INSERT INTO events SELECT ?,?,?,?,1,? WHERE (SELECT revision FROM household WHERE id=1)=0`)
        .bind(id, device.id, now, JSON.stringify(action), JSON.stringify(state)).run()
      return json({ ...await read(db, device), device })
    }
    const cloudflare = await hasAccess()
    const until = Date.now() + 31536000000
    if (enrollment.valid_until < until - 86400000) {
      const renewed = await db.prepare(`UPDATE device_sessions SET valid_until=?
        WHERE device=? AND valid_until>?`).bind(until, device.id, Date.now()).run()
      if (!renewed.meta.changes) return problem('Enrollment expired. Sign in again.', 401)
      return json({ ...snapshot, device, cloudflare }, 200, { 'Set-Cookie': session(token!) })
    }
    return json({ ...snapshot, device, cloudflare })
  }
  if (!post && /^photos\/[a-fA-F0-9-]{36}$/.test(path)) {
    const legacy = await env.PHOTOS?.get(path)
    const jpeg = !legacy && await db.prepare('SELECT jpeg FROM photos WHERE id=?').bind(path.slice(7)).first<number[]>('jpeg')
    const body = legacy?.body ?? (jpeg && new Uint8Array(jpeg))
    if (!body) return problem('Missing photo.', 404)
    return new Response(body, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Stockroom-Photo': 'jpeg' } })
  }
  if (post && path === 'actions') {
    const cmd = command.parse(await req.json())
    if (!allowed(device.role, cmd.action) || (!local && cmd.action.type === 'demo')) return problem('Action unavailable.', 403)
    const serialized = JSON.stringify(cmd.action)
    const action = cmd.action.type === 'import' ? JSON.stringify({ type: 'import', digest: await digest(serialized) }) : serialized
    for (let attempt = 0; attempt < 5; attempt++) {
      const snapshot = await read(db, device)
      if (outdated(snapshot.state)) return update()
      const seen = await db.prepare('SELECT device,action FROM events WHERE id=?').bind(cmd.id)
        .first<{ device: string; action: string }>()
      if (seen) {
        if (seen.device !== device.id || seen.action !== action) return problem('Action ID already in use.', 409)
        const latest = await read(db, device)
        return outdated(latest.state) ? update() : json({ ...latest, device })
      }
      if (cmd.action.type === 'import') {
        if (cmd.action.revision !== snapshot.revision) return problem('Household changed. Preview the file again.', 409)
        const ids = [...new Set(cmd.action.rows.flatMap(r => r.photo ? [r.photo] : []))]
        if (ids.length) {
          const found = await db.prepare('SELECT count(*) AS n FROM photos WHERE id IN (SELECT value FROM json_each(?))')
            .bind(JSON.stringify(ids)).first<number>('n')
          if (found !== ids.length) return problem('Upload missing catalog photos before importing.')
        }
      }
      const now = Date.now()
      const state = apply(snapshot.state, cmd, device, now)
      if (outdated(state)) return update()
      const revision = snapshot.revision + 1
      const result = await db.prepare(`INSERT INTO events (id,device,created,action,revision,result)
        SELECT ?,?,?,?,?,? WHERE (SELECT revision FROM household WHERE id=1)=?
        AND EXISTS (SELECT 1 FROM active_devices WHERE id=?)`)
        .bind(cmd.id, device.id, now, action, revision, JSON.stringify(state), snapshot.revision, device.id).run()
      if (result.meta.changes) return json({ state, revision, device })
    }
    return problem('Busy. Retrying shortly.', 503)
  }
  if (device.role !== 'member') return problem('Members only.', 403)
  const member = `EXISTS (SELECT 1 FROM active_devices WHERE id=? AND role='member')`
  if (post && path === 'pair/approve') {
    const input = z.object({ approval: z.string().uuid(), role }).parse(await req.json())
    const result = await db.prepare(`UPDATE pairing SET role=?,approver=? WHERE approval=? AND role IS NULL AND expires>?
      AND ${member}`)
      .bind(input.role, device.id, await digest(input.approval), Date.now(), device.id).run()
    return result.meta.changes ? json({}) : pairUnavailable()
  }
  if (post && path === 'photos') {
    if (Number(req.headers.get('Content-Length') ?? Infinity) > 512000) return problem('Photo too large.')
    const bytes = new Uint8Array(await req.arrayBuffer())
    if (bytes.length > 512000 || bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217)
      return problem('Expected a compressed JPEG photo.')
    const id = z.string().uuid().parse(url.searchParams.get('id') ?? crypto.randomUUID())
    const [insert, active] = await db.batch([
      db.prepare(`INSERT OR IGNORE INTO photos (id,jpeg) SELECT ?,? WHERE ${member}`).bind(id, bytes.buffer, device.id),
      db.prepare(`SELECT 1 WHERE ${member}`).bind(device.id),
    ])
    if (!insert.meta.changes && !active.results.length) return problem('Enrollment expired. Sign in again.', 401)
    return json({ id })
  }
  if (!post && path === 'devices') return json((await db.prepare(`SELECT id,name,role,expires FROM active_devices
    UNION ALL SELECT id,name,role,expires FROM devices WHERE expires>?`).bind(Date.now()).all()).results)
  if (post && path === 'invite') {
    const { name, role, replace } = z.object({
      name: deviceName.optional(), role: z.enum(['member', 'display']), replace: z.string().uuid().optional(),
    }).parse(await req.json())
    const code = crypto.randomUUID()
    const id = replace ?? crypto.randomUUID()
    const expires = Date.now() + 900_000
    const secret = await digest(code)
    const issue = replace
      ? db.prepare(`UPDATE devices SET role=?,secret=?,expires=? WHERE id=? AND expires>? AND ${member}`)
          .bind(role, secret, expires, id, Date.now(), device.id)
      : db.prepare(`INSERT INTO devices SELECT ?,?,?,?,? WHERE ${member}`).bind(id, name ?? '', role, secret, expires, device.id)
    const [result] = await db.batch([issue, db.prepare(`INSERT OR REPLACE INTO invitation_issuers
      SELECT id,? FROM devices WHERE id=? AND secret=? AND expires IS NOT NULL`).bind(device.id, id, secret)])
    if (!result.meta.changes) return problem('Invitation already used, revoked or expired. Check the device list.', 409)
    return json({ id, code, expires })
  }
  if (post && path === 'rename') {
    const { id, name } = z.object({ id: z.string().uuid(), name: deviceName }).parse(await req.json())
    const result = await db.prepare(`UPDATE devices SET name=? WHERE id=? AND expires IS NULL AND ${member}`).bind(name, id, device.id).run()
    if (!result.meta.changes) return problem('Device no longer enrolled.', 409)
    return json({})
  }
  if (post && path === 'revoke') {
    const { id, pending } = z.object({ id: z.string().uuid(), pending: z.boolean().optional() }).parse(await req.json())
    if (id === device.id) return problem('Cannot revoke this browser.')
    const result = await db.prepare(`DELETE FROM devices WHERE id=? AND (?=0 OR expires IS NOT NULL) AND ${member}`).bind(id, pending ? 1 : 0, device.id).run()
    if (pending && !result.meta.changes) return problem('Invitation no longer pending. Check the device list.', 409)
    if (!result.meta.changes) return problem('Enrollment changed. Refresh the device list.', 409)
    return json({})
  }
  return problem('Unknown endpoint.', 404)
}
export default {
  async fetch(req: Request, env: Env) {
    try { return await route(req, env) }
    catch (e) {
      if (e instanceof EnrollmentExpired) return problem('Enrollment expired. Sign in again.', 401)
      if (e instanceof Conflict) return problem(e.message, 409)
      if (e instanceof z.ZodError) return problem(e.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '))
      if (e instanceof SyntaxError) return problem('Malformed JSON.')
      console.error(e)
      return problem('Storage error. Retry shortly.', 500)
    }
  },
}
