import { useState } from 'react'
import { Check, Pencil, Plus } from 'lucide-react'
import { catalogFiles, catalogRows, mergeCatalog, tracked } from './catalog'
import type { Item, State } from './model'
import { guardUntracking, inLocalCart } from './shopping'
import { api, preview } from './sync'
import { Dialog, Picture, type Props } from './ui'

async function prepare(files: File[], state: State, revision: number) {
  const json = files.filter(f => /\.json$/i.test(f.name))
  if (json.length !== 1 || new Set(files.map(f => f.name)).size !== files.length)
    throw new Error('Select one JSON file and its uniquely named JPEGs.')
  const input = catalogFiles.parse(JSON.parse(await json[0].text()))
  const photos = new Map<string, File>()
  const rows = []
  for (const { photoFile, ...row } of input) {
    if (photoFile) {
      const file = files.find(f => f.name === photoFile)
      if (!file || file.size > 512000) throw new Error(`Missing JPEG or larger than 500 KB on row ${rows.length + 1}.`)
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217)
        throw new Error(`Invalid JPEG on row ${rows.length + 1}.`)
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      const hex = Array.from(digest, x => x.toString(16).padStart(2, '0')).join('')
      row.photo = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
      photos.set(row.photo, file)
    }
    rows.push(row)
  }
  const id = crypto.randomUUID()
  const next = structuredClone(state)
  const summary = mergeCatalog(next, catalogRows.parse(rows), id, Date.now())
  const removed = state.items.filter((i, n) => tracked(i) && !tracked(next.items[n])).map(i => i.id)
  if (removed.some(id => inLocalCart(id, state.catalogId))) throw new Error('Finish the cart before importing.')
  return { summary, photos, removed, cmd: { id, action: { type: 'import', rows, revision } } }
}

function Import({ s, device, revision, close, refresh, blocked }: {
  s: State; device: string; revision: number; close: () => void; refresh: () => Promise<void>; blocked: boolean
}) {
  const [batch, setBatch] = useState<Awaited<ReturnType<typeof prepare>>>()
  const [error, setError] = useState('')
  const stale = batch && batch.cmd.action.revision !== revision
  return <Dialog title="Import catalog" close={close} submit={async () => {
    if (!batch || stale || blocked || !(batch.summary.added + batch.summary.changed)) throw new Error('Sync and preview the file again.')
    for (const [id, file] of batch.photos) await api(`photos?id=${id}`, new Blob([file], { type: 'image/jpeg' }), device, s.catalogId)
    await guardUntracking(s.catalogId, batch.removed, async () => { await api('actions', batch.cmd, device, s.catalogId) })
    await refresh()
  }}>
    <p>Select the catalog JSON and any referenced JPEGs together. Previewing reads them locally. Import does not set stock and cannot be undone.</p>
    <label>Catalog files<input type="file" accept=".json,.jpg,.jpeg" multiple onChange={async e => {
      const input = e.currentTarget
      const files = input.files
      setBatch(undefined)
      setError('')
      if (!files?.length) return
      try {
        const result = await prepare(Array.from(files), s, revision)
        if (input.files === files) setBatch(result)
      } catch (e) { setError(String(e)) }
    }} /></label>
    {error && <p role="alert">{error}</p>}
    {blocked && <p role="alert">Connect and resolve pending changes first.</p>}
    {stale && <p role="alert">Household changed. Reopen the import and select files again.</p>}
    {batch && <>
      <p>{batch.summary.added} new · {batch.summary.changed} updated</p>
      <button className="primary" disabled={blocked || stale || !(batch.summary.added + batch.summary.changed)}>Apply import</button>
    </>}
  </Dialog>
}

function Product({ i, send, edit, catalogId }: { i: Item; send: Props['send']; edit: (i: Item) => void; catalogId?: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const tracking = tracked(i)
  async function change() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (i.archived) return await send({ type: 'archive', item: i.id, previous: i.version, archived: false })
      await guardUntracking(catalogId, tracking ? [i.id] : [], () =>
        send({ type: 'review', item: i.id, previous: i.version, decision: tracking ? 'catalog' : 'tracked' }))
    } catch (e) { setError(String(e)) }
    finally { setBusy(false) }
  }
  return <article className="catalog-card" aria-label={i.name}>
    <Picture i={i} lazy />
    {!i.archived && <button className="plain edit" aria-label={`Edit ${i.name}`} onClick={() => edit(i)}><Pencil size={18} /></button>}
    <h3>{i.name}</h3>
    {i.spec && <small>{i.spec}</small>}
    <small>{i.category ?? 'Other'}{i.costco && ` · #${i.costco}`}</small>
    {error && <p role="alert">{error}</p>}
    <div className="catalog-action">
      <span aria-live="polite">{tracking ? <><Check size={16} /> Tracked</> : i.archived ? 'Archived' : 'Catalog only'}</span>
      <button disabled={busy} className={tracking || i.archived ? '' : 'primary'} onClick={change}>
        {i.archived ? 'Restore' : tracking ? 'Untrack' : <><Plus size={16} /> Track</>}
      </button>
    </div>
  </article>
}

export function Catalog({ s, device, send, items, edit, revision, refresh, blocked }: Props & {
  items: Item[]; device: string; edit: (i: Item) => void; revision: number; refresh: () => Promise<void>; blocked: boolean
}) {
  const [importing, setImporting] = useState(false)
  return <>
    <div className="bar catalog-head">
      <p>{items.length === 0 ? 'No matching products' : `${items.length} product${items.length === 1 ? '' : 's'}`}</p>
      {!preview && <button onClick={() => setImporting(true)}>Import catalog</button>}
    </div>
    {importing && <Import s={s} device={device} revision={revision} close={() => setImporting(false)} refresh={refresh} blocked={blocked} />}
    <div className="catalog-grid">{[...items].sort((a, b) => a.name.localeCompare(b.name)).map(i =>
      <Product key={i.id} i={i} send={send} edit={edit} catalogId={s.catalogId} />)}</div>
  </>
}
