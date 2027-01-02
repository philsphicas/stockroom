import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { useEffect, useState } from 'react'
import { apply, command, empty, type Action, type Command, type Device, type State } from './model'
import { mergeCatalog, tracked } from './catalog'

export const preview = import.meta.env.MODE === 'preview'
export const privatePreview = import.meta.env.MODE === 'private-preview'

let editing = 0
export async function localEdit(commit: () => Promise<unknown>) {
  editing++
  try { await commit() }
  finally { editing-- }
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public bootstrap = false, public email = false) { super(message) }
}
export async function api<T>(path: string, data?: unknown, device?: string, catalogId?: string): Promise<T> {
  try {
    const response = await fetch('/api/' + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { 'X-Stockroom-Snapshot': '3', ...(device ? { 'X-Stockroom-Device': device } : {}),
        ...(catalogId ? { 'X-Stockroom-Catalog': catalogId } : {}) },
      body: data instanceof Blob ? data : JSON.stringify(data),
      signal: AbortSignal.timeout(12000),
    })
    if (!response.ok) {
      if (response.status === 426) window.dispatchEvent(new Event('stockroom-update'))
      const body = await response.json<{ error?: string; bootstrap?: boolean; email?: boolean }>().catch(e => {
        if (e instanceof SyntaxError || (e instanceof DOMException && e.name === 'SyntaxError')) return null
        throw e
      })
      const message = typeof body?.error === 'string' ? body.error : `Stockroom could not complete the request (${response.status}). Try again shortly.`
      throw new ApiError(message, response.status, body?.bootstrap, body?.email)
    }
    return await response.json<T>()
  } catch (e) {
    if (e instanceof DOMException && ['TimeoutError', 'AbortError'].includes(e.name))
      throw new TypeError('Connection interrupted. Reconnect and try again.')
    throw e
  }
}
type Snapshot = { device: Device; state: State; revision: number; synced: number; lastCheckout?: string; cloudflare?: boolean }
type Entry = { cmd: Command; device: string; catalogId?: string; time: number; error?: string; photo?: ArrayBuffer; unit?: string }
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
function returnToSignIn() {
  for (const key of ['gaps', 'pair', 'approval']) sessionStorage.removeItem(key)
  history.replaceState(null, '', location.pathname)
  location.reload()
}
async function localData(begin: Begin) {
  const tx = await begin(['snapshot', 'queue'], 'readonly')
  const queue = tx.objectStore('queue')
  const [cached, values, keys] = await Promise.all([
    tx.objectStore('snapshot').get('current'), queue.getAll(), queue.getAllKeys(), tx.done,
  ])
  return { cached, rows: values.map((entry, n) => ({ ...entry, key: keys[n] })) }
}
function projection() {
  // Queue records are immutable except for server errors. A removed or
  // newly rejected record anywhere in the prefix requires a fresh replay.
  let prior: { device: string; revision: number; state: State; prefix: { key: number; error?: string; conflict?: string }[] } | undefined
  return (cached: Snapshot, rows: (Entry & { key: number })[]) => {
    const reuse = prior && prior.device === cached.device.id && prior.revision === cached.revision &&
      prior.prefix.every((p, n) => p.key === rows[n]?.key && p.error === rows[n].error) ? prior : undefined
    let state = reuse?.state ?? cached.state
    const prefix = reuse?.prefix ?? []
    for (const [n, r] of rows.entries()) {
      if (n < prefix.length) {
        if (prefix[n].conflict) r.error = prefix[n].conflict
        continue
      }
      prefix.push({ key: r.key, error: r.error })
      if (r.catalogId !== cached.state.catalogId || r.device !== cached.device.id || r.error || state.undo.some(u => u.event === r.cmd.id)) continue
      try { state = apply(state, r.cmd, cached.device, r.time) }
      catch (e) { prefix[n].conflict = r.error = String(e) }
    }
    prior = { device: cached.device.id, revision: cached.revision, state, prefix }
    return state
  }
}
async function save(begin: Begin, result: Snapshot, row?: Entry & { key: number }) {
  const tx = await begin(['snapshot', 'queue'], 'readwrite')
  const snapshots = tx.objectStore('snapshot')
  const prior = await snapshots.get('current')
  let discarded = false
  if (!prior || prior.revision <= result.revision || prior.device.id !== result.device.id) {
    const lastCheckout = row?.cmd.action.type === 'buy' ? row.cmd.id :
      prior?.state.catalogId === result.state.catalogId ? prior?.lastCheckout : undefined
    await snapshots.put({ ...result, synced: Date.now(), lastCheckout }, 'current')
    // A concurrent edit either precedes this transaction or sees the new catalog.
    if (!row && result.state.catalogId) {
      let cursor = await tx.objectStore('queue').openCursor()
      while (cursor) {
        if (cursor.value.catalogId !== result.state.catalogId) {
          await cursor.delete()
          discarded = true
        }
        cursor = await cursor.continue()
      }
    }
  }
  if (row) await tx.objectStore('queue').delete(row.key)
  await tx.done
  return discarded
}
async function warm(urls: Set<string>, online: boolean) {
  if (!navigator.serviceWorker || !window.caches) return false
  await navigator.serviceWorker.ready
  const photos = await caches.open('photos')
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
  const [replay] = useState(projection)
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [queue, setQueue] = useState<Awaited<ReturnType<typeof localData>>['rows']>([])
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
    const urls = new Set(state.items.flatMap(i => tracked(i) && i.photo ? ['/api/photos/' + i.photo] : []))
    const key = JSON.stringify([online, ...urls])
    if (busy.warming === key) return
    if (busy.verified !== key) setCache(current => current === 'failed' ? current : 'warming')
    busy.warming = key
    const generation = ++busy.generation
    void warm(urls, online).catch(() => false).then(ok => {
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
    const { cached, rows } = await localData(begin)
    if (!cached) return
    const state = replay(cached, rows)
    const local = rows.filter(r => r.device === cached.device.id)
    const previous = rows.filter(r => r.device !== cached.device.id).map(r => ({
      ...r, error: 'From a previous enrollment. Check what was saved and re-enter any missing work before dismissing. This will not sync automatically.',
    }))
    if (!preview) checkCache(state, navigator.onLine)
    setQueue([...local, ...previous])
    setSnapshot({ ...cached, state })
    return state
  }
  async function syncOnce() {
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
        await renderLocal()
        storageRecovered()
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
      if (sessionStorage.getItem('check-logout')) {
        sessionStorage.removeItem('check-logout')
        setError('This device is still connected. Try removing it again.')
      }
      setJoin(undefined)
      const { rows, cached } = await localData(begin)
      for (const row of rows) {
        if (row.catalogId !== latest.state.catalogId) continue
        if (row.device !== latest.device.id || row.error) continue
        try {
          if (row.photo && row.cmd.action.type === 'save') {
            await api('photos?id=' + row.cmd.action.item.photo, new Blob([row.photo], { type: 'image/jpeg' }), row.device, row.catalogId)
          }
          latest = { ...await api<Snapshot>('actions', { ...row.cmd, observedAt: row.time }, row.device, row.catalogId), cloudflare: latest.cloudflare }
          await save(begin, latest, row)
        } catch (e) {
          if (e instanceof ApiError && e.status === 412) {
            latest = await api<Snapshot>('state')
            break
          }
          if (!(e instanceof ApiError) || ![400, 403, 409].includes(e.status)) throw e
          const tx = await begin(['queue'], 'readwrite')
          if (await tx.store.getKey(row.key) !== undefined) await tx.store.put({ ...row, error: e.message }, row.key)
          await tx.done
          if (e.status === 409) {
            latest = await api<Snapshot>('state')
            if (latest.device.id !== row.device) break
          }
        }
      }
      if (await save(begin, latest)) setError('The catalog was replaced. Pending changes from the old catalog were discarded.')
      if (cached && cached.state.catalogId !== latest.state.catalogId) {
        invalidate()
        setRecent(undefined)
        sessionStorage.removeItem('gaps')
        if (window.caches) await caches.delete('photos').catch(e => setError(String(e)))
      }
      localStorage.removeItem('signed-out')
      await renderLocal()
      setOnline(true)
      storageRecovered()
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
        if (sessionStorage.getItem('check-logout')) {
          sessionStorage.removeItem('check-logout')
        }
      } else {
        setOnline(false)
        if (e instanceof DOMException) {
          invalidate()
          setError(storageWarning)
        } else if (e instanceof ApiError && e.status === 426) setError(e.message)
        else if (!(e instanceof TypeError)) setError(String(e))
      }
    }
  }
  async function sync() {
    if (busy.active) { busy.again = true; return }
    busy.active = true
    try {
      // Serialize state reads through commit so an old tab cannot restore the
      // previous enrollment after another tab saved a new one or signed out.
      if (preview || !navigator.onLine) await syncOnce()
      else await navigator.locks.request('stockroom-sync', syncOnce)
    } catch (e) {
      invalidate()
      setError(String(e))
    } finally {
      busy.active = false
      if (busy.again) { busy.again = false; void sync() }
    }
  }
  useEffect(() => {
    const workers = navigator.serviceWorker
    const registration = workers?.register('/sw.js', { updateViaCache: 'none' })
    registration?.catch(e => setError(String(e)))
    let reloadTimer: number | undefined
    let stopped = false
    function reloadWhenReady() {
      if (stopped) return
      // Saved queue entries survive navigation, but a draft or pending IDB write does not.
      if (busy.active || editing || document.querySelector('form, input:focus, select:focus')) {
        reloadTimer = window.setTimeout(reloadWhenReady, 500)
        return
      }
      location.reload()
    }
    async function checkShell() {
      try {
        // Read through the active controller. First installation and repeated 426s
        // must not reload a page that's already running the available bundle.
        const response = await fetch('/', { cache: 'no-store' })
        if (!response.ok) throw new Error('Could not load the Stockroom update. Reload when online.')
        const html = new DOMParser().parseFromString(await response.text(), 'text/html')
        const entry = 'script[type="module"][src]'
        const next = html.querySelector(entry)?.getAttribute('src')
        if (next && next !== document.querySelector(entry)?.getAttribute('src') && reloadTimer === undefined)
          reloadWhenReady()
      } catch (e) { setError(String(e)) }
    }
    async function update() {
      try { await (await registration)?.update() }
      catch (e) { setError(String(e)) }
      await checkShell()
    }
    workers?.addEventListener('controllerchange', checkShell)
    if (workers?.controller) void checkShell()
    window.addEventListener('stockroom-update', update)
    const signedOut = (event: StorageEvent) => {
      if (!preview && event.key === 'signed-out' && event.newValue?.startsWith('logout:')) returnToSignIn()
    }
    window.addEventListener('storage', signedOut)
    const refresh = () => { if (!document.hidden) void sync() }
    const events = ['online', 'offline', 'focus', 'pageshow']
    events.forEach(name => window.addEventListener(name, refresh))
    document.addEventListener('visibilitychange', refresh)
    const timer = setInterval(refresh, 20000)
    refresh()
    return () => {
      stopped = true
      clearTimeout(reloadTimer)
      workers?.removeEventListener('controllerchange', checkShell)
      window.removeEventListener('stockroom-update', update)
      clearInterval(timer)
      window.removeEventListener('storage', signedOut)
      events.forEach(name => window.removeEventListener(name, refresh))
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  async function logout() {
    if (!snapshot || preview) throw new Error('Refresh before logging out.')
    if (!navigator.onLine) throw new Error('Reconnect to log out of this browser.')
    const id = snapshot.device.id
    await navigator.locks.request('stockroom-sync', () => navigator.locks.request('stockroom-edits', async () => {
      const { cached, rows } = await localData(begin)
      if (cached?.device.id !== id || localStorage.getItem('signed-out')) throw new Error('Enrollment changed. Refresh before logging out.')
      if (rows.some(row => row.device === id)) throw new Error('Sync or resolve pending changes before logging out.')
      // Older tabs check this marker inside their queue transaction but don't
      // participate in the edits lock. Drain those transactions before logout.
      localStorage.setItem('signed-out', `pending:${id}`)
      try {
        if ((await localData(begin)).rows.some(row => row.device === id))
          throw new Error('Sync or resolve pending changes before logging out.')
      } catch (e) {
        localStorage.removeItem('signed-out')
        throw e
      }
      try {
        await api('logout', {}, id)
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          localStorage.removeItem('signed-out')
          throw e
        }
        // A lost response may follow a committed logout. Only an online
        // state check may restore the local snapshot in that case.
        sessionStorage.setItem('check-logout', '1')
        localStorage.setItem('signed-out', `logout:${id}`)
        returnToSignIn()
        return
      }
      localStorage.setItem('signed-out', `logout:${id}`)
      invalidate()
      setSnapshot(undefined)
      setQueue([])
      try {
        const tx = await begin(['snapshot'], 'readwrite')
        await Promise.all([tx.store.delete('current'), tx.done])
        if (window.caches) await caches.delete('photos')
      } catch {
        setError('Device removed, but offline data could not be cleared. Reconnect and reload to retry cleanup.')
        setEmail(!!snapshot.cloudflare)
        setJoin(false)
        return
      }
      returnToSignIn()
    }))
  }
  function send(action: Action, photo?: Blob, id: string = crypto.randomUUID()) {
    return localEdit(() => preview ? enqueue(action, photo, id) :
      navigator.locks.request('stockroom-edits', { mode: 'shared' }, () => enqueue(action, photo, id)))
  }
  async function enqueue(action: Action, photo: Blob | undefined, id: string) {
    if (!snapshot) return
    const parsed = command.safeParse({ id, action })
    if (!parsed.success) throw new Error(parsed.error.issues.map(i => i.message).join(' '))
    const cmd = parsed.data
    const time = Date.now()
    if (preview) {
      if (photo) throw new Error('Photo uploads are unavailable in previews.')
      const tx = await begin(['snapshot'], 'readwrite')
      const current = await tx.store.get('current')
      if (!current) throw new Error('Reload the preview to restart.')
      const state = apply(current.state, cmd, current.device, time)
      const lastCheckout = action.type === 'buy' ? id : current.lastCheckout
      await tx.store.put({ ...current, state, revision: current.revision + 1, synced: time, lastCheckout }, 'current')
      await tx.done
      await renderLocal()
      setRecent(cmd)
      return
    }
    const unit = action.type === 'request' || action.type === 'count' || action.type === 'take'
      ? snapshot.state.items.find(i => i.id === action.item)?.unit : undefined
    const entry = { cmd, device: snapshot.device.id, catalogId: snapshot.state.catalogId, time, unit, photo: await photo?.arrayBuffer() }
    const tx = await begin(['snapshot', 'queue'], 'readwrite')
    const pending = tx.objectStore('queue')
    const [cached, rows, keys] = await Promise.all([tx.objectStore('snapshot').get('current'), pending.getAll(), pending.getAllKeys()])
    if (!cached || cached.device.id !== entry.device || localStorage.getItem('signed-out'))
      throw new Error('Enrollment changed. Refresh before making changes.')
    if (cached.state.catalogId !== entry.catalogId) throw new Error('The catalog was replaced. Refresh before making changes.')
    const state = apply(replay(cached, rows.map((row, n) => ({ ...row, key: keys[n] }))), cmd, cached.device, time)
    const [key] = await Promise.all([pending.add(entry), tx.done])
    if (photo && cmd.action.type === 'save' && cmd.action.item.photo && window.caches) {
      try {
        const cache = await caches.open('photos')
        await cache.put('/api/photos/' + cmd.action.item.photo, new Response(photo, { headers: { 'X-Stockroom-Photo': 'jpeg' } }))
      } catch {
        invalidate()
        setError('Photo saved for sync, but its offline preview is unavailable. Reconnect to refresh it.')
      }
    }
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
  async function cartSnapshot(id: string) {
    const { cached, rows } = await localData(begin)
    if (!cached || cached.device.id !== snapshot?.device.id || localStorage.getItem('signed-out'))
      throw new Error('Refresh before reviewing this cart.')
    const checkedOut = cached.lastCheckout === id || rows.some(r => r.cmd.id === id) || cached.state.undo.some(u => u.event === id)
    return { checkedOut, extras: new Set(replay(cached, rows).extras.map(e => e.id)) }
  }
  return { snapshot, send, queue, recent, online, cache, join, email, sync, error, setError, discard, cartSnapshot, logout }
}
