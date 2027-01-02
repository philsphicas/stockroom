import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { verifyAdmin } from '../access'
import { pairingNetwork } from '../worker'
import preview from '../preview-worker'
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler'
import { readFileSync, readdirSync } from 'node:fs'

test('private previews require a provisioned origin and allow setup only when ready', async t => {
  const local = await getPlatformProxy<{ DB: D1Database }>({ configPath: 'wrangler.jsonc', persist: false })
  t.after(() => local.dispose())
  const db = local.env.DB
  const origin = 'https://branch.example'
  const get = (path: string, host = origin, method = 'GET') =>
    preview.fetch(new Request(host + '/api/' + path, { method, headers: { Origin: host } }), { PREVIEW_DB: db })
  await db.exec(`CREATE TABLE preview_site(origin TEXT, ready INTEGER);
CREATE TABLE email_login(origin TEXT, issuer TEXT, audience TEXT);
CREATE TABLE admin_identity(origin TEXT,email TEXT);
INSERT INTO admin_identity VALUES ('https://branch.example','admin@example.invalid');
INSERT INTO preview_site VALUES ('https://branch.example',0);
INSERT INTO email_login VALUES ('https://branch.example','https://example.cloudflareaccess.com','test');`)
  assert.equal((await get('email-start', origin, 'POST')).status, 403)
  assert.equal((await get('pair/start', origin, 'POST')).status, 403)
  assert.equal((await get('state')).status, 401)
  await db.exec('UPDATE preview_site SET ready=1')
  assert.equal((await get('state', 'https://other.example')).status, 403)
  assert.equal((await get('state', 'http://branch.example')).status, 403)
  for (const path of ['join/start', 'join', 'invite', 'bootstrap', 'pair/cancel'])
    assert.equal((await get(path, origin, 'POST')).status, 403)
  for (const path of ['state', 'photos/' + crypto.randomUUID(), 'devices']) {
    const response = await get(path)
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { error: 'Enrollment required.', bootstrap: false, email: true })
  }
})

test('pairing groups equivalent IPv6 forms and privacy addresses within one network', () => {
  const network = pairingNetwork('2001:db8::1:2:3:192.0.2.1')
  assert.equal(network, pairingNetwork('2001:db8:0:1:2:3:c000:201'))
  assert.equal(network, pairingNetwork('2001:db8:0:1::7'))
  assert.notEqual(network, pairingNetwork('2001:db8:0:2::7'))
  assert.notEqual(pairingNetwork('192.0.2.1'), pairingNetwork('192.0.2.2'))
})

test('email enrollment requires a signed, current user identity for this Access application', async t => {
  const config = { issuer: 'https://example.cloudflareaccess.com', audience: 'stockroom-test', email: 'person@example.invalid' }
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const key = await exportJWK(publicKey)
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(String(url), config.issuer + '/cdn-cgi/access/certs')
    return Response.json({ keys: [key] })
  })
  const user = { iss: config.issuer, aud: config.audience, type: 'app', sub: 'test-user',
    email: 'person@example.invalid', exp: Math.floor(Date.now() / 1000) + 120 }
  const sign = (fields: object, signer = privateKey) =>
    new SignJWT({ ...user, ...fields }).setProtectedHeader({ alg: 'RS256' }).sign(signer)
  assert.equal(await verifyAdmin(await sign({}), config), true)
  for (const fields of [{ aud: 'other' }, { iss: 'other' }, { exp: 1 }, { email: null }, { email: 'other@example.invalid' }, { type: 'org' }])
    assert.equal(await verifyAdmin(await sign(fields), config), false)
  const other = await generateKeyPair('RS256')
  assert.equal(await verifyAdmin(await sign({}, other.privateKey), config), false)

  const local = await getPlatformProxy<{ DB: D1Database }>({ configPath: 'wrangler.jsonc', persist: false })
  t.after(() => local.dispose())
  const db = local.env.DB
  for (const file of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) {
    const queries = unstable_splitSqlQuery(readFileSync(`migrations/${file}`, 'utf8'))
    await db.batch(queries.map(q => db.prepare(q)))
  }
  const origin = 'https://branch.example'
  await db.exec(`CREATE TABLE preview_site(origin TEXT, ready INTEGER);
INSERT INTO preview_site VALUES ('https://branch.example',1);`)
  await db.prepare('INSERT INTO email_login VALUES (?,?,?)').bind(origin, config.issuer, config.audience).run()
  await db.prepare('INSERT INTO admin_identity VALUES (?,?)').bind(origin, config.email).run()
  const request = (path: string, cookie: string, data?: object, assertion = '') =>
    preview.fetch(new Request(`${origin}/api/${path}`, {
      method: data ? 'POST' : 'GET', headers: { Origin: origin, Cookie: cookie, 'Cf-Access-Jwt-Assertion': assertion },
      body: JSON.stringify(data),
    }), { PREVIEW_DB: db })
  const login = async (cookie: string, assertion: string) => {
    const start = await request('email-start', cookie, { name: 'Phone' })
    const cookies = start.headers.getSetCookie()
    if (cookie) assert.ok(cookies.some(c => c.startsWith(`${cookie};`) && c.includes('SameSite=Lax')))
    return request('email', cookies.map(c => c.split(';')[0]).join('; '), undefined, assertion)
  }
  assert.equal((await login('', await sign({ email: 'other@example.invalid' }))).headers.get('location'), '/#email-failed')
  const admin = await login('', await sign({}))
  assert.equal(admin.headers.get('location'), '/#signed-in')
  const cookie = admin.headers.getSetCookie().find(c => c.startsWith('stockroom='))!.split(';')[0]
  const start = await request('pair/start', '', {})
  const { approval } = await start.json<{ approval: string }>()
  const claim = start.headers.get('set-cookie')!.split(';')[0]
  assert.equal((await request('pair/approve', cookie, { approval, name: 'Kitchen' })).status, 200)
  assert.equal((await login(claim, await sign({ email: 'other@example.invalid' }))).headers.get('location'), '/#email-failed')
  const joined = await request('pair/claim', claim, { approval })
  assert.equal(joined.status, 200)
  assert.match(joined.headers.get('set-cookie')!, /SameSite=Strict/)
  assert.equal((await request('devices', claim)).status, 403)
  const before = await (await request('state', claim)).json<{ device: { id: string } }>()
  assert.equal((await login(claim, await sign({}))).headers.get('location'), '/#signed-in')
  const devices = await (await request('devices', claim)).json<{id: string; name: string}[]>()
  assert.equal(devices.length, 2)
  assert.equal(devices.find(d => d.id === before.device.id)?.name, 'Kitchen')

  await t.test('a shared network allows household setup and replaces a browser’s QR even at capacity', async () => {
    const first = await request('pair/start', '', {})
    const pending = first.headers.get('set-cookie')!.split(';')[0]
    const old = await first.json<{ approval: string }>()
    for (let i = 1; i < 16; i++) assert.equal((await request('pair/start', '', {})).status, 200)
    assert.equal((await request('pair/start', '', {})).status, 429)
    const replacement = await request('pair/start', pending, {})
    assert.equal(replacement.status, 200)
    assert.equal((await request('pair/claim', pending, old)).status, 410)
    const current = replacement.headers.get('set-cookie')!.split(';')[0]
    assert.equal((await request('pair/claim', current, await replacement.json<object>())).status, 200)
    assert.equal((await request('pair/start', '', {})).status, 429)
    assert.equal((await login(current, await sign({}))).headers.get('location'), '/#signed-in')
    assert.equal((await request('pair/start', '', {})).status, 200)
  })
  await t.test('a catalog replacement keeps admin access but rejects stale edits and photos', async () => {
    const catalogId = crypto.randomUUID()
    await db.prepare("UPDATE household SET revision=revision+1, data=json_set(data,'$.catalogId',?)").bind(catalogId).run()
    const write = (path: string, body: string | Uint8Array<ArrayBuffer>, catalog?: string) =>
      preview.fetch(new Request(`${origin}/api/${path}`, { method: 'POST', body, headers: {
        Origin: origin, Cookie: cookie, 'X-Stockroom-Snapshot': '3', 'Content-Length': String(body.length),
        ...(catalog ? { 'X-Stockroom-Catalog': catalog } : {}),
      } }), { PREVIEW_DB: db })
    const edit = JSON.stringify({ id: crypto.randomUUID(), action: { type: 'extra', name: 'Groceries' } })
    const jpeg = new Uint8Array([255, 216, 255, 217])
    assert.equal((await request('state', cookie)).status, 426)
    const refreshed = await preview.fetch(new Request(`${origin}/api/state`, {
      headers: { Cookie: cookie, 'X-Stockroom-Snapshot': '3' },
    }), { PREVIEW_DB: db })
    assert.equal((await refreshed.json<{ state: { catalogId: string } }>()).state.catalogId, catalogId)
    assert.equal((await request('devices', cookie)).status, 200)
    assert.equal((await write('actions', edit)).status, 412)
    assert.equal((await write('actions', edit, crypto.randomUUID())).status, 412)
    assert.equal((await write('photos', jpeg)).status, 412)
    assert.equal(await db.prepare('SELECT count(*) n FROM photos').first('n'), 0)
    assert.equal((await write('photos', jpeg, catalogId)).status, 200)
    assert.equal((await write('actions', edit, catalogId)).status, 200)
  })
})
