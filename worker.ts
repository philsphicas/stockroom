import { z } from 'zod'
import { allowed, apply, command, Conflict, type Device, type State } from './src/model'

interface Env { DB: D1Database; PHOTOS?: R2Bucket; LOCAL_DEMO?: string; LAYOUT_TRIAL?: string; PHOTO_PREVIEW?: string }
const json = (body: unknown, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
const problem = (error: string, status = 400) => json({ error }, status)
const deviceName = z.string().trim().min(1).max(60)
async function digest(token: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('')
}
async function read(db: D1Database) {
  const row = await db.prepare('SELECT revision, data FROM household WHERE id=1')
    .first<{ revision: number; data: string }>()
  if (!row) throw new Error('Apply the local D1 migration first.')
  return { revision: row.revision, state: JSON.parse(row.data) as State }
}
async function route(req: Request, env: Env) {
  const url = new URL(req.url)
  const path = url.pathname.slice(5)
  const db = env.DB
  const post = req.method === 'POST'
  if (post && req.headers.get('Origin') !== url.origin) return problem('Same-origin requests only.', 403)
  const local = env.LOCAL_DEMO === 'true' && ['localhost', '127.0.0.1'].includes(url.hostname)
  // Cookies are shared across ports, unlike IndexedDB and service workers.
  const trial = local && env.LAYOUT_TRIAL === 'true'
  const cookieName = trial ? 'stockroom_trial' : local && env.PHOTO_PREVIEW === 'true' ? 'stockroom_photos' : 'stockroom'
  if (post && path === 'join') {
    const { code, name } = z.object({ code: z.string().max(100), name: deviceName.default('Web browser') }).parse(await req.json())
    const token = crypto.randomUUID()
    const secret = await digest(token)
    const result = !code && local
      ? await db.prepare(`INSERT INTO devices SELECT ?, 'Local owner', 'member', ?, NULL
          WHERE NOT EXISTS (SELECT 1 FROM devices)`).bind(crypto.randomUUID(), secret).run()
      : await db.prepare("UPDATE devices SET secret=?, expires=NULL, name=coalesce(nullif(name,''),?) WHERE secret=? AND expires>?")
          .bind(secret, name, await digest(code), Date.now()).run()
    if (!result.meta.changes) return problem('Use a new invitation from an enrolled member.', 403)
    return json({}, 200, { 'Set-Cookie': `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${local ? '' : '; Secure'}` })
  }
  const cookie = req.headers.get('Cookie')?.split(/;\s*/).find(c => c.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
  const device = cookie && await db.prepare('SELECT id,name,role FROM devices WHERE secret=? AND expires IS NULL')
    .bind(await digest(cookie)).first<Device>()
  if (!device) {
    const bootstrap = local && !await db.prepare('SELECT id FROM devices LIMIT 1').first()
    return json({ error: 'Enrollment required.', bootstrap }, 401)
  }
  if (!post && path === 'state') {
    const snapshot = await read(db)
    if (trial && snapshot.revision === 0) {
      const id = crypto.randomUUID()
      const now = Date.now()
      const action = { type: 'demo', withRequests: true } as const
      const state = apply(snapshot.state, { id, action }, device, now)
      await db.prepare(`INSERT INTO events SELECT ?,?,?,?,1,? WHERE (SELECT revision FROM household WHERE id=1)=0`)
        .bind(id, device.id, now, JSON.stringify(action), JSON.stringify(state)).run()
      return json({ ...await read(db), device })
    }
    return json({ ...snapshot, device })
  }
  if (!post && /^photos\/[a-f0-9-]{36}$/.test(path)) {
    const legacy = await env.PHOTOS?.get(path)
    const jpeg = !legacy && await db.prepare('SELECT jpeg FROM photos WHERE id=?').bind(path.slice(7)).first<number[]>('jpeg')
    const body = legacy?.body ?? (jpeg && new Uint8Array(jpeg))
    if (!body) return problem('Missing photo.', 404)
    return new Response(body, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Stockroom-Photo': 'jpeg' } })
  }
  if (post && path === 'actions') {
    const cmd = command.parse(await req.json())
    if (!allowed(device.role, cmd.action) || (!local && cmd.action.type === 'demo')) return problem('Action unavailable.', 403)
    for (let attempt = 0; attempt < 5; attempt++) {
      const snapshot = await read(db)
      const seen = await db.prepare('SELECT device,action FROM events WHERE id=?').bind(cmd.id)
        .first<{ device: string; action: string }>()
      const action = JSON.stringify(cmd.action)
      if (seen) return seen.device === device.id && seen.action === action
        ? json({ ...await read(db), device }) : problem('Action ID already in use.', 409)
      const now = Date.now()
      const state = apply(snapshot.state, cmd, device, now)
      const revision = snapshot.revision + 1
      const result = await db.prepare(`INSERT INTO events (id,device,created,action,revision,result)
        SELECT ?,?,?,?,?,? WHERE (SELECT revision FROM household WHERE id=1)=?
        AND EXISTS (SELECT 1 FROM devices WHERE id=?)`)
        .bind(cmd.id, device.id, now, action, revision, JSON.stringify(state), snapshot.revision, device.id).run()
      if (result.meta.changes) return json({ state, revision, device })
    }
    return problem('Busy. Retrying shortly.', 503)
  }
  if (device.role !== 'member') return problem('Members only.', 403)
  if (post && path === 'photos') {
    if (Number(req.headers.get('Content-Length') ?? Infinity) > 512000) return problem('Photo too large.')
    const bytes = new Uint8Array(await req.arrayBuffer())
    if (bytes.length > 512000 || bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217)
      return problem('Expected a compressed JPEG photo.')
    const id = z.string().uuid().parse(url.searchParams.get('id') ?? crypto.randomUUID())
    await db.prepare('INSERT OR IGNORE INTO photos (id,jpeg) VALUES (?,?)').bind(id, bytes.buffer).run()
    return json({ id })
  }
  if (!post && path === 'devices') return json((await db.prepare('SELECT id,name,role,expires FROM devices WHERE expires IS NULL OR expires>?').bind(Date.now()).all()).results)
  if (post && path === 'invite') {
    const { name, role, replace } = z.object({
      name: deviceName.optional(), role: z.enum(['member', 'display']), replace: z.string().uuid().optional(),
    }).parse(await req.json())
    const code = crypto.randomUUID()
    const id = replace ?? crypto.randomUUID()
    const expires = Date.now() + 900_000
    const secret = await digest(code)
    const result = replace
      ? await db.prepare('UPDATE devices SET role=?,secret=?,expires=? WHERE id=? AND expires>?')
          .bind(role, secret, expires, id, Date.now()).run()
      : await db.prepare('INSERT INTO devices VALUES (?,?,?,?,?)').bind(id, name ?? '', role, secret, expires).run()
    if (!result.meta.changes) return problem('Invitation already used, revoked or expired. Check the device list.', 409)
    return json({ id, code, expires })
  }
  if (post && path === 'rename') {
    const { id, name } = z.object({ id: z.string().uuid(), name: deviceName }).parse(await req.json())
    const result = await db.prepare('UPDATE devices SET name=? WHERE id=? AND expires IS NULL').bind(name, id).run()
    if (!result.meta.changes) return problem('Device no longer enrolled.', 409)
    return json({})
  }
  if (post && path === 'revoke') {
    const { id, pending } = z.object({ id: z.string().uuid(), pending: z.boolean().optional() }).parse(await req.json())
    if (id === device.id) return problem('Cannot revoke this browser.')
    const result = await db.prepare('DELETE FROM devices WHERE id=? AND (?=0 OR expires IS NOT NULL)').bind(id, pending ? 1 : 0).run()
    if (pending && !result.meta.changes) return problem('Invitation no longer pending. Check the device list.', 409)
    return json({})
  }
  return problem('Unknown endpoint.', 404)
}
export default {
  async fetch(req: Request, env: Env) {
    try { return await route(req, env) }
    catch (e) {
      if (e instanceof Conflict) return problem(e.message, 409)
      if (e instanceof z.ZodError) return problem(e.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '))
      if (e instanceof SyntaxError) return problem('Malformed JSON.')
      console.error(e)
      return problem('Storage error. Retry shortly.', 500)
    }
  },
}
