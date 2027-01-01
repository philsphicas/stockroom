import stockroom from './worker'

// Only the trusted provisioning step creates preview_site. Never forward other bindings.
export default {
  async fetch(req: Request, { PREVIEW_DB: db }: { PREVIEW_DB?: D1Database }) {
    const { origin, protocol, pathname } = new URL(req.url)
    const denied = () => Response.json({ error: 'Private preview unavailable.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } })
    if (!db || protocol !== 'https:' ||
        !/^\/api\/(state|actions|photos(?:\/[\da-fA-F-]{36})?|email-start|email|pair\/(?:start|claim|approve)|logout|devices|rename|revoke)$/.test(pathname))
      return denied()
    const site = await db.prepare(`SELECT ready FROM preview_site JOIN email_login USING(origin)
      WHERE origin=?`).bind(origin).first<{ ready: number }>()
    if (!site) return denied()
    if (!site.ready) {
      if (pathname !== '/api/state') return denied()
      return Response.json({ error: 'Enrollment required.', bootstrap: false, email: false },
        { status: 401, headers: { 'Cache-Control': 'no-store' } })
    }
    return stockroom.fetch(req, { DB: db })
  },
}
