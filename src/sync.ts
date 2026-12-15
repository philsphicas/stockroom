import { openDB, type DBSchema } from 'idb'
import { useEffect, useState } from 'react'
import { apply, command, empty, type Action, type Command, type Device, type State } from './model'

export const preview = import.meta.env.MODE === 'preview'

export class ApiError extends Error {
  constructor(message: string, public status: number, public bootstrap = false, public email = false) { super(message) }
}
export async function api<T>(path: string, data?: unknown): Promise<T> {
  const response = await fetch('/api/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    body: data instanceof Blob ? data : JSON.stringify(data),
    signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) {
    const body = await response.json<{ error: string; bootstrap?: boolean; email?: boolean }>()
    throw new ApiError(body.error, response.status, body.bootstrap, body.email)
  }
  return response.json<T>()
}
type Snapshot = { device: Device; state: State; revision: number; synced: number }
type Entry = { cmd: Command; device: string; time: number; error?: string; photo?: ArrayBuffer }
interface Store extends DBSchema {
  snapshot: { key: string; value: Snapshot }
  queue: { key: number; value: Entry }
}
const db = openDB<Store>(preview ? 'stockroom-preview' : 'stockroom', 1, {
  upgrade(store) {
    store.createObjectStore('snapshot')
    store.createObjectStore('queue', { autoIncrement: true })
  },
})
async function entries() {
  const tx = (await db).transaction('queue')
  const [values, keys] = await Promise.all([tx.store.getAll(), tx.store.getAllKeys()])
  return values.map((entry, n) => ({ ...entry, key: keys[n] }))
}
async function save(result: Snapshot, key?: number) {
  const tx = (await db).transaction(['snapshot', 'queue'], 'readwrite')
  const snapshots = tx.objectStore('snapshot')
  const prior = await snapshots.get('current')
  if (!prior || prior.revision <= result.revision || prior.device.id !== result.device.id)
    await snapshots.put({ ...result, synced: Date.now() }, 'current')
  if (key !== undefined) await tx.objectStore('queue').delete(key)
  await tx.done
}
async function warm(state: State, online: boolean) {
  if (!navigator.serviceWorker || !window.caches) return false
  await navigator.serviceWorker.ready
  const photos = await caches.open('photos')
  const urls = new Set(state.items.filter(i => i.photo).map(i => '/api/photos/' + i.photo))
  for (const url of urls) {
    const cached = await photos.match(url)
    if (cached?.headers.get('X-Stockroom-Photo') === 'jpeg') continue
    if (cached && online) await photos.delete(url)
    if (!online) {
      if (!cached) return false
      continue
    }
    await photos.add(url)
  }
  return true
}
export function useSync() {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [queue, setQueue] = useState<Awaited<ReturnType<typeof entries>>>([])
  const [recent, setRecent] = useState<Command>()
  useEffect(() => {
    if (!recent) return
    const timer = setTimeout(() => setRecent(undefined), 9000)
    return () => clearTimeout(timer)
  }, [recent])
  const [join, setJoin] = useState<boolean>()
  const [email, setEmail] = useState(false)
  const [error, setError] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const [ready, setReady] = useState(false)
  const [busy] = useState(() => ({ active: false, again: false }))
  async function renderLocal() {
    const cached = await (await db).get('snapshot', 'current')
    const rows = await entries()
    if (!cached) return
    let state = cached.state
    const local = rows.filter(r => r.device === cached.device.id)
    for (const r of local) {
      if (r.error || state.undo.some(u => u.event === r.cmd.id)) continue
      try { state = apply(state, r.cmd, cached.device, r.time) }
      catch (e) { r.error = String(e) }
    }
    const previous = cached.device.role === 'member' ? rows.filter(r => r.device !== cached.device.id).map(r => ({
      ...r, error: 'From a previous enrollment. Check what was saved and re-enter any missing work before dismissing. This will not sync automatically.',
    })) : []
    setQueue([...local, ...previous])
    setSnapshot({ ...cached, state })
  }
  async function sync() {
    if (busy.active) { busy.again = true; return }
    busy.active = true
    try {
      if (preview) {
        const tx = (await db).transaction('snapshot', 'readwrite')
        if (!await tx.store.get('current')) {
          const device: Device = { id: crypto.randomUUID(), name: 'Preview', role: 'member' }
          const state = apply(empty(), { id: crypto.randomUUID(), action: { type: 'demo', withRequests: true } }, device, Date.now())
          await tx.store.add({ device, state, revision: 0, synced: Date.now() }, 'current')
        }
        await tx.done
        await renderLocal()
        return
      }
      await renderLocal()
      if (!navigator.onLine) {
        setOnline(false)
        const snapshot = await (await db).get('snapshot', 'current')
        if (snapshot) void warm(snapshot.state, false).then(setReady).catch(() => setReady(false))
        return
      }
      let latest = await api<Snapshot>('state')
      setJoin(undefined)
      for (const row of await entries()) {
        if (row.device !== latest.device.id || row.error) continue
        try {
          if (row.photo && row.cmd.action.type === 'save') {
            await api('photos?id=' + row.cmd.action.item.photo, new Blob([row.photo], { type: 'image/jpeg' }))
          }
          latest = await api<Snapshot>('actions', row.cmd)
          await save(latest, row.key)
        } catch (e) {
          if (!(e instanceof ApiError) || ![400, 403, 409].includes(e.status)) throw e
          await (await db).put('queue', { ...row, error: e.message }, row.key)
        }
      }
      await save(latest)
      await renderLocal()
      setOnline(true)
      void warm(latest.state, true).then(setReady).catch(() => setReady(false))
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setEmail(e.email)
        setJoin(e.bootstrap)
        setSnapshot(undefined)
        setQueue([])
        await (await db).delete('snapshot', 'current')
        sessionStorage.removeItem('gaps')
        if (window.caches) await caches.delete('photos')
      } else {
        setOnline(false)
        if (!(e instanceof TypeError)) setError(String(e))
      }
    } finally {
      busy.active = false
      if (busy.again) { busy.again = false; void sync() }
    }
  }
  useEffect(() => {
    if (navigator.serviceWorker) navigator.serviceWorker.register('/sw.js').catch(e => setError(String(e)))
    const refresh = () => { if (!document.hidden) void sync() }
    const events = ['online', 'offline', 'focus', 'pageshow']
    events.forEach(name => window.addEventListener(name, refresh))
    document.addEventListener('visibilitychange', refresh)
    const timer = setInterval(refresh, 20000)
    refresh()
    return () => {
      clearInterval(timer)
      events.forEach(name => window.removeEventListener(name, refresh))
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  async function send(action: Action, photo?: Blob, id: string = crypto.randomUUID()) {
    if (!snapshot) return
    const cmd = command.parse({ id, action })
    const time = Date.now()
    if (preview) {
      if (photo) throw new Error('Photo uploads are unavailable in previews.')
      const tx = (await db).transaction('snapshot', 'readwrite')
      const current = await tx.store.get('current')
      if (!current) throw new Error('Reload the preview to restart.')
      const state = apply(current.state, cmd, current.device, time)
      await tx.store.put({ ...current, state, revision: current.revision + 1, synced: time }, 'current')
      await tx.done
      await renderLocal()
      setRecent(cmd)
      return
    }
    apply(snapshot.state, cmd, snapshot.device, time)
    if (photo && cmd.action.type === 'save' && cmd.action.item.photo && window.caches) {
      const cache = await caches.open('photos')
      await cache.put('/api/photos/' + cmd.action.item.photo, new Response(photo, { headers: { 'X-Stockroom-Photo': 'jpeg' } }))
    }
    await (await db).add('queue', { cmd, device: snapshot.device.id, time, photo: await photo?.arrayBuffer() })
    await renderLocal()
    setRecent(cmd)
    void sync()
  }
  async function discard(key: number) {
    await (await db).delete('queue', key)
    await renderLocal()
    void sync()
  }
  return { snapshot, send, queue, recent, online, ready, join, email, sync, error, setError, discard }
}
