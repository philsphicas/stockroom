import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { useEffect, useState } from 'react'
import { apply, command, empty, type Action, type Command, type Device, type State } from './model'
import { mergeCatalog } from './catalog'

export const preview = import.meta.env.MODE === 'preview'

export class ApiError extends Error {
  constructor(message: string, public status: number, public bootstrap = false, public email = false) { super(message) }
}
export async function api<T>(path: string, data?: unknown): Promise<T> {
  const response = await fetch('/api/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { 'X-Stockroom-Snapshot': '2' },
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
type Entry = { cmd: Command; device: string; time: number; error?: string; photo?: ArrayBuffer; unit?: string }
interface Store extends DBSchema {
  snapshot: { key: string; value: Snapshot }
  queue: { key: number; value: Entry }
}
const storageWarning = 'Browser storage is unavailable. Keep this tab open and retry before making changes.'
function storage(invalidate: () => void) {
  let connection: Promise<IDBPDatabase<Store>> | undefined
  function connect() {
    if (connection) return connection
    function reset() {
      if (connection !== opening) return
      connection = undefined
      invalidate()
    }
    const opening = openDB<Store>(preview ? 'stockroom-preview' : 'stockroom', 1, {
      upgrade(store) {
        store.createObjectStore('snapshot')
        store.createObjectStore('queue', { autoIncrement: true })
      },
      blocking() {
        reset()
        void opening.then(db => db.close())
      },
      terminated: reset,
    })
    connection = opening
    return opening
  }
  // WebKit can close a handle without firing close. Retry only transaction
  // creation, never a write, a network request or a whole sync.
  return async function begin<const Names extends readonly ('snapshot' | 'queue')[], Mode extends 'readonly' | 'readwrite'>(
    names: Names, mode: Mode,
  ) {
    for (let attempt = 0; ; attempt++) {
      const opening = connect()
      let db: IDBPDatabase<Store> | undefined
      try {
        db = await opening
        const tx = db.transaction(names, mode)
        void tx.done.catch(invalidate)
        return tx
      } catch (e) {
        if (connection === opening) {
          connection = undefined
          db?.close()
          invalidate()
        }
        if (attempt || !(e instanceof DOMException && e.name === 'InvalidStateError')) throw e
      }
    }
  }
}
type Begin = ReturnType<typeof storage>
async function entries(begin: Begin) {
  const tx = await begin(['queue'], 'readonly')
  const [values, keys] = await Promise.all([tx.store.getAll(), tx.store.getAllKeys()])
  return values.map((entry, n) => ({ ...entry, key: keys[n] }))
}
async function save(begin: Begin, result: Snapshot, key?: number) {
  const tx = await begin(['snapshot', 'queue'], 'readwrite')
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
    if (!online) return false
    const response = await fetch(url, { signal: AbortSignal.timeout(12000) })
    if (!response.ok || response.headers.get('X-Stockroom-Photo') !== 'jpeg') return false
    await photos.put(url, response)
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
  const [cache, setCache] = useState<'warming' | 'failed' | 'ready'>('warming')
  const [busy] = useState(() => ({ active: false, again: false, generation: 0, warming: '', verified: '' }))
  function invalidate() {
    busy.generation++
    busy.warming = ''
    busy.verified = ''
    setCache('failed')
  }
  const [begin] = useState(() => storage(invalidate))
  function storageRecovered() {
    setError(previous => previous === storageWarning ? '' : previous)
  }
  function checkCache(state: State, online: boolean) {
    const key = JSON.stringify([online, ...state.items.flatMap(i => i.photo ? [i.photo] : [])])
    if (busy.warming === key) return
    if (busy.verified !== key) setCache(current => current === 'failed' ? current : 'warming')
    busy.warming = key
    const generation = ++busy.generation
    void warm(state, online).catch(() => false).then(ok => {
      if (busy.generation !== generation) return
      busy.warming = ''
      busy.verified = ok ? key : ''
      setCache(ok ? 'ready' : 'failed')
    })
  }
  async function renderLocal() {
    if (!preview && localStorage.getItem('signed-out')) {
      invalidate()
      setSnapshot(undefined)
      setQueue([])
      return
    }
    const tx = await begin(['snapshot'], 'readonly')
    const cached = await tx.store.get('current')
    if (!cached) return
    const rows = await entries(begin)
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
    return state
  }
  async function sync() {
    if (busy.active) { busy.again = true; return }
    busy.active = true
    try {
      if (preview) {
        const tx = await begin(['snapshot'], 'readwrite')
        const prior = await tx.store.get('current')
        if (!prior) {
          const device: Device = { id: crypto.randomUUID(), name: 'Preview', role: 'member' }
          const state = apply(empty(), { id: crypto.randomUUID(), action: { type: 'demo', withRequests: true } }, device, Date.now())
          await tx.store.add({ device, state, revision: 0, synced: Date.now() }, 'current')
        }
        const sample = prior ?? await tx.store.get('current')
        if (sample && !sample.state.items.some(i => i.evidence)) {
          mergeCatalog(sample.state, [
            { costco: '', sourceId: 'sample:fruit', name: 'Dried pears', category: 'Pantry', shelf: 'Visible on the upper shelf', receipts: 4 },
            { costco: '', sourceId: 'sample:tea', name: 'Herbal tea', category: 'Drinks', lastPurchase: new Date().toISOString().slice(0, 10), receipts: 2 },
            { costco: '', sourceId: 'sample:cold', name: 'Frozen peas', category: 'Freezer', shelf: 'Freezer drawer' },
          ], crypto.randomUUID(), Date.now())
          await tx.store.put(sample, 'current')
        }
        await tx.done
        await renderLocal()
        return
      }
      if (!navigator.onLine) {
        setOnline(false)
        const state = await renderLocal()
        storageRecovered()
        if (state) checkCache(state, false)
        return
      }
      // A fresh browser must still reach the sign-in screen if local storage fails.
      try { await renderLocal() }
      catch (e) {
        if (!(e instanceof DOMException)) throw e
        invalidate()
        setError(storageWarning)
      }
      let latest = await api<Snapshot>('state')
      setJoin(undefined)
      for (const row of await entries(begin)) {
        if (row.device !== latest.device.id || row.error) continue
        try {
          if (row.photo && row.cmd.action.type === 'save') {
            await api('photos?id=' + row.cmd.action.item.photo, new Blob([row.photo], { type: 'image/jpeg' }))
          }
          latest = await api<Snapshot>('actions', row.cmd)
          await save(begin, latest, row.key)
        } catch (e) {
          if (!(e instanceof ApiError) || ![400, 403, 409].includes(e.status)) throw e
          const tx = await begin(['queue'], 'readwrite')
          await Promise.all([tx.store.put({ ...row, error: e.message }, row.key), tx.done])
        }
      }
      await save(begin, latest)
      localStorage.removeItem('signed-out')
      const state = await renderLocal()
      setOnline(true)
      storageRecovered()
      if (state) checkCache(state, true)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        invalidate()
        setCache('warming')
        setEmail(e.email)
        setJoin(e.bootstrap)
        setSnapshot(undefined)
        setQueue([])
        sessionStorage.removeItem('gaps')
        try {
          // A suspended tab may lose IndexedDB before the delete commits.
          localStorage.setItem('signed-out', '1')
          const tx = await begin(['snapshot'], 'readwrite')
          await Promise.all([tx.store.delete('current'), tx.done])
          storageRecovered()
        } catch (cleanupError) {
          setError(cleanupError instanceof DOMException ? storageWarning : String(cleanupError))
        }
        if (window.caches) await caches.delete('photos').catch(e => setError(String(e)))
      } else {
        setOnline(false)
        if (e instanceof DOMException && e.name !== 'TimeoutError') {
          invalidate()
          setError(storageWarning)
        } else if (!(e instanceof TypeError)) setError(String(e))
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
      const tx = await begin(['snapshot'], 'readwrite')
      const current = await tx.store.get('current')
      if (!current) throw new Error('Reload the preview to restart.')
      const state = apply(current.state, cmd, current.device, time)
      await tx.store.put({ ...current, state, revision: current.revision + 1, synced: time }, 'current')
      await tx.done
      await renderLocal()
      setRecent(cmd)
      return
    }
    const state = apply(snapshot.state, cmd, snapshot.device, time)
    if (photo && cmd.action.type === 'save' && cmd.action.item.photo && window.caches) {
      const cache = await caches.open('photos')
      await cache.put('/api/photos/' + cmd.action.item.photo, new Response(photo, { headers: { 'X-Stockroom-Photo': 'jpeg' } }))
    }
    const unit = action.type === 'request' || action.type === 'count' || action.type === 'take'
      ? snapshot.state.items.find(i => i.id === action.item)?.unit : undefined
    const entry = { cmd, device: snapshot.device.id, time, unit, photo: await photo?.arrayBuffer() }
    const tx = await begin(['queue'], 'readwrite')
    const [key] = await Promise.all([tx.store.add(entry), tx.done])
    // The change is durable. Never ask the user to repeat it if the subsequent
    // read fails; sync will rebuild the view from this same queued command.
    try { await renderLocal() }
    catch (e) {
      invalidate()
      setError(e instanceof DOMException ? storageWarning : String(e))
      setSnapshot(current => current === snapshot ? { ...snapshot, state } : current)
      setQueue(rows => rows.some(row => row.key === key) ? rows : [...rows, { ...entry, key }])
    }
    setRecent(cmd)
    void sync()
  }
  async function discard(key: number) {
    const tx = await begin(['queue'], 'readwrite')
    await Promise.all([tx.store.delete(key), tx.done])
    await renderLocal()
    void sync()
  }
  return { snapshot, send, queue, recent, online, cache, join, email, sync, error, setError, discard }
}
