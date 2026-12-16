import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { verifyMember } from '../access'
import { pairingNetwork } from '../worker'
import preview from '../preview-worker'
import { getPlatformProxy } from 'wrangler'

test('private previews require a provisioned origin and never accept invitation or pairing routes', async t => {
  const local = await getPlatformProxy<{ DB: D1Database }>({ configPath: 'wrangler.jsonc', persist: false })
  t.after(() => local.dispose())
  const db = local.env.DB
  const origin = 'https://branch.example'
  const get = (path: string, host = origin, method = 'GET') =>
    preview.fetch(new Request(host + '/api/' + path, { method, headers: { Origin: host } }), { PREVIEW_DB: db })
  await db.exec(`CREATE TABLE preview_site(origin TEXT, ready INTEGER);
CREATE TABLE email_login(origin TEXT, issuer TEXT, audience TEXT);
INSERT INTO preview_site VALUES ('https://branch.example',0);
INSERT INTO email_login VALUES ('https://branch.example','https://example.cloudflareaccess.com','test');`)
  assert.equal((await get('email-start', origin, 'POST')).status, 403)
  assert.equal((await get('state')).status, 401)
  await db.exec('UPDATE preview_site SET ready=1')
  assert.equal((await get('state', 'https://other.example')).status, 403)
  assert.equal((await get('state', 'http://branch.example')).status, 403)
  for (const path of ['join/start', 'join', 'invite', 'pair/start', 'pair/claim', 'pair/approve', 'pair/cancel'])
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
  const config = { issuer: 'https://example.cloudflareaccess.com', audience: 'stockroom-test' }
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
  assert.equal(await verifyMember(await sign({}), config), true)
  for (const fields of [{ aud: 'other' }, { iss: 'other' }, { exp: 1 }, { email: null }, { type: 'org' }])
    assert.equal(await verifyMember(await sign(fields), config), false)
  const other = await generateKeyPair('RS256')
  assert.equal(await verifyMember(await sign({}, other.privateKey), config), false)
})
