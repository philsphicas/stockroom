import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { byEvidence, catalogFiles, catalogRows, mergeCatalog, priority, tracked, undecided } from './catalog'
import type { Action, Item, State } from './model'
import { inLocalCart } from './shopping'
import { api, preview } from './sync'
import { Dialog, Picture, stock, type Props } from './ui'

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
  for (const i of next.items) if (!tracked(i) && inLocalCart(i.id)) throw new Error('Finish the cart before importing.')
  return { summary, photos, cmd: { id, action: { type: 'import', rows, revision } } }
}

function Import({ s, device, revision, close, refresh, blocked }: {
  s: State; device: string; revision: number; close: () => void; refresh: () => Promise<void>; blocked: boolean
}) {
  const [batch, setBatch] = useState<Awaited<ReturnType<typeof prepare>>>()
  const [error, setError] = useState('')
  const stale = batch && batch.cmd.action.revision !== revision
  return <Dialog title="Import catalog" close={close} submit={async () => {
    if (!batch || stale || blocked || !(batch.summary.added + batch.summary.changed)) throw new Error('Sync and preview the file again.')
    for (const [id, file] of batch.photos) await api(`photos?id=${id}`, new Blob([file], { type: 'image/jpeg' }), device)
    await api('actions', batch.cmd, device)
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
      <p>{batch.summary.added} new · {batch.summary.changed} updated · {batch.summary.review} entering Review</p>
      <button className="primary" disabled={blocked || stale || !(batch.summary.added + batch.summary.changed)}>Apply import</button>
    </>}
  </Dialog>
}

type Decision = Extract<Action, { type: 'review' }>['decision']
export function Review({ s, device, send, items, catalog, edit, revision, refresh, blocked }: Props & {
  items: Item[]; device: string; catalog: boolean; edit: (i: Item) => void; revision: number; refresh: () => Promise<void>; blocked: boolean
}) {
  const [all, setAll] = useState(false)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState('')
  const today = new Date()
  const list = catalog ? items : items.filter(i => undecided(i) && (all || priority(i, today))).sort(byEvidence)
  async function decide(i: Item, decision: Decision) {
    setError('')
    try {
      if (decision === 'catalog' && inLocalCart(i.id)) throw new Error('Remove this item from your cart first.')
      await send({ type: 'review', item: i.id, previous: i.version, decision })
    } catch (e) { setError(String(e)) }
  }
  return <>
    <div className="bar review-head">
      {catalog ? <><p>All products, including those not on the shelves.</p>
        {!preview && <button onClick={() => setImporting(true)}>Import catalog</button>}</> :
        <><p>{all ? 'All undecided products, including cold storage and deferred items.' :
          'Shelf evidence or purchases in the last six months, excluding cold storage.'}</p>
          <button onClick={() => setAll(!all)}>{all ? 'Show priority' : 'Show all undecided'}</button></>}
    </div>
    {importing && <Import s={s} device={device} revision={revision} close={() => setImporting(false)} refresh={refresh} blocked={blocked} />}
    {error && <p role="alert">{error}</p>}
    {!list.length && <p>No matching products{!catalog && !all ? ' in priority review' : ''}.</p>}
    <div className="review-grid">{list.map(i => {
      const e = i.evidence
      return <article key={i.id} className="review-card" aria-label={i.name}>
        <Picture i={i} />
        <h3>{i.name}</h3>
        {i.spec && <small>{i.spec}</small>}
        <small>{i.category ?? 'Other'}{i.costco && ` · #${i.costco}`}</small>
        <p>{e?.lastPurchase ? `Last bought ${e.lastPurchase}` : 'No purchase date'}
          {e?.receipts !== undefined && ` · ${e.receipts} receipt${e.receipts === 1 ? '' : 's'}`}</p>
        {e?.shelf && <p className="evidence">Shelf: {e.shelf}</p>}
        {i.archived ? <button onClick={() => send({ type: 'archive', item: i.id, previous: i.version, archived: false }).catch(e => setError(String(e)))}>Restore archived item</button> :
          <><button className="plain edit" aria-label={`Edit ${i.name}`} onClick={() => edit(i)}><Pencil size={18} /></button>
          {undecided(i) ? <>
            {i.tracking === 'later' && <small>Deferred</small>}
            <div className="decisions">
              <button className="solid" onClick={() => decide(i, 'have')}>We have this</button>
              <button onClick={() => decide(i, 'out')}>We're out of this</button>
              <button onClick={() => decide(i, 'catalog')}>Don't track this</button>
              <button disabled={i.tracking === 'later'} onClick={() => decide(i, 'later')}>Not sure</button>
            </div></> :
            <><p>{tracked(i) ? 'Tracked' : 'Catalog only'} · {stock(i)}</p>
              <button onClick={() => decide(i, tracked(i) ? 'catalog' : 'tracked')}>{tracked(i) ? "Don't track this" : 'Track in Stockroom'}</button>
              {!tracked(i) && !i.counted && !i.check && i.stock === null && !i.group && i.target === null &&
                <button onClick={() => decide(i, 'review')}>Return to Review</button>}
            </>}
          </>}
      </article>
    })}</div>
  </>
}
