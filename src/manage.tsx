import { useEffect, useState } from 'react'
import { Camera, ScanBarcode, X } from 'lucide-react'
import { QRCodeCanvas } from 'qrcode.react'
import { baseUnit, categories, factor, type Device, type Item, type State } from './model'
import { countBreakdown, Observation, observation, packaging } from './counting'
import { tracked } from './catalog'
import { api, preview, privatePreview } from './sync'
import { inLocalCart } from './shopping'
import { date, Dialog, NumberField, Picture, quantity, stock, value, type Props } from './ui'

async function photo(file: File) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 960 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width * scale
  canvas.height = bitmap.height * scale
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const jpeg = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(b => b ? resolve(b) : reject(new Error('Cannot convert photo.')), 'image/jpeg', .84))
  if (jpeg.size > 512000) throw new Error('Use a smaller image (compressed photo limit: 500 KB).')
  return jpeg
}
const unitNames = ['bag','bar','bottle','box','bundle','can','carton','case','item','jar','jug','pack','pod','refill','roll','sleeve','sponge','tin']
const searchUrl = (number: string) => number ? `https://www.costco.com/s?keyword=${number}` : ''
export function costcoLink(input: string) {
  if (/^\d{1,30}$/.test(input)) return { costco: input, url: searchUrl(input) }
  if (!input) return { costco: '', url: '' }
  const url = new URL(input)
  if (url.protocol !== 'https:' || !/(^|\.)costco\.com$/.test(url.hostname) || url.username || url.password)
    throw new Error('Enter a Costco item number or HTTPS Costco product link.')
  const keyword = url.pathname === '/s' && url.searchParams.get('keyword')
  return { costco: keyword && /^\d{1,30}$/.test(keyword) ? keyword : '', url: url.href }
}
function sameLink(a: string, b: string) {
  if (!a || !b) return false
  if (a.includes('/s?') || b.includes('/s?')) return a === b
  return a.split('?')[0] === b.split('?')[0]
}
export function ItemForm({ i, close, send, s, count, pending }: Props & { i?: Item; close: () => void; count: () => void; pending: boolean }) {
  const [options, setOptions] = useState(i?.options ?? [{ store: 'Costco', size: 1 }])
  const [pack, setPack] = useState(i ? packaging(i) : { levels: [{ name: 'item', per: 1 }], pick: 0, buy: 0 })
  const { levels, pick, buy } = pack
  const [split, setSplit] = useState<{ original: typeof pack; depth: number }>()
  const [enteredCount, setEnteredCount] = useState(false)
  const changingUnit = i && (!!split || levels[0].name.trim() !== baseUnit(i))
  const rows = levels.map((level, index) => ({ level, index }))
  if (split || buy > 0) rows.reverse()
  const smallUnit = levels[0].name.trim()
  const unitLabel = changingUnit && smallUnit ? ` (${quantity(smallUnit, 2).slice(2)})` : ''
  const complete = levels.every(l => l.name.trim() && Number.isSafeInteger(l.per) && l.per > 0)
  function subdivide() {
    const [first, ...larger] = levels
    setSplit({ original: split?.original ?? pack, depth: (split?.depth ?? 0) + 1 })
    setPack({ levels: [{ name: '', per: 1 }, { ...first, per: 0 }, ...larger], pick: 0, buy: buy + 1 })
  }
  const [lookup, setLookup] = useState('')
  const [name, setName] = useState(i?.name ?? '')
  const [url, setUrl] = useState(i?.url ?? '')
  const [costco, setCostco] = useState(i?.costco ?? '')
  const [picture, setPicture] = useState<File>()
  const [photoUrl, setPhotoUrl] = useState('')
  useEffect(() => {
    if (!picture) return
    const src = URL.createObjectURL(picture)
    setPhotoUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [picture])
  const [upc, setUpc] = useState(i?.upc ?? '')
  const [status, setStatus] = useState('')
  const match = s.items.find(other => other.id !== i?.id && ((upc && other.upc === upc) ||
    (costco && other.costco === costco) || sameLink(url, other.url)))
  function identify() {
    try {
      const ref = costcoLink(lookup.trim())
      const found = s.items.find(x => (ref.costco && x.costco === ref.costco) ||
        (!ref.costco && sameLink(ref.url, x.url)))
      setCostco(found?.costco ?? ref.costco)
      setUrl(found?.url ?? ref.url)
      setStatus(found ? `Already in catalog: ${found.name} · ${found.spec ?? ''}` :
        'Link saved for review. Add a photo or name and check the package details. Product page IDs are not item numbers.')
    } catch (e) { setStatus(String(e)) }
  }
  function change(j: number, patch: Partial<{ name: string; per: number }>) {
    setPack({ ...pack, levels: levels.map((l, k) => k === j ? { ...l, ...patch } : l) })
  }
  function remove(j: number) {
    const adjust = (n: number) => n === j ? 0 : n > j ? n - 1 : n
    const next = levels.filter((_, k) => k !== j)
    if (next[j]) next[j] = { ...next[j], per: next[j].per * levels[j].per }
    setPack({ levels: next, pick: adjust(pick), buy: adjust(buy) })
  }
  async function scan(file: File) {
    const url = URL.createObjectURL(file)
    setStatus('Reading barcode…')
    try {
      const { BrowserMultiFormatReader } = await import('@zxing/browser')
      const result = await new BrowserMultiFormatReader().decodeFromImageUrl(url)
      if (!/^(?:\d{8}|\d{12,14})$/.test(result.getText())) throw new Error('Not a UPC or EAN')
      setUpc(result.getText())
      setStatus('Check the code and confirm pack size below.')
    } catch { setStatus('Could not read a product barcode. Try another picture or type it below.') }
    finally { URL.revokeObjectURL(url) }
  }
  return <Dialog title={i ? 'Edit item' : 'New item'} close={close} submit={async data => {
    if (i && data.has('archive')) return send({ type: 'archive', item: i.id, previous: i.version, archived: true })
    if (changingUnit && pending) throw new Error('Sync or resolve pending changes before changing the counting unit.')
    if (changingUnit && inLocalCart(i.id)) throw new Error('Remove this item from your cart before changing the counting unit.')
    if (changingUnit && !data.has('keepUnits')) throw new Error('Confirm the quantities in the new unit.')
    const jpeg = picture && await photo(picture)
    const link = !url && !costco && lookup ? costcoLink(lookup.trim()) : { costco, url }
    const title = name.trim() || (link.costco ? `Costco #${link.costco}` : upc ? `UPC ${upc}` : 'Unidentified item')
    if (!name.trim() && !jpeg && !i?.photo && !link.url && !link.costco && !upc) throw new Error('Add a name, photo, code or product link.')
    if (!levels.every(l => l.name.trim()) || new Set(levels.map(l => l.name.trim().toLowerCase())).size !== levels.length)
      throw new Error('Choose a different name for each unit.')
    const category = categories.find(c => c === data.get('category'))
    const initial = i ? null : observation(data, levels, true)
    await send({ type: 'save', keepUnits: changingUnit ? true : undefined, previous: i?.version ?? null, initial: initial?.amount ?? null, precision: initial?.precision, item: {
      id: i?.id ?? crypto.randomUUID(), name: title, unit: levels[0].name, packaging: pack,
      group: value(data, 'group'),
      category, spec: value(data, 'spec'), unfinished: !name.trim() || data.has('unfinished'),
      aliases: value(data, 'aliases'), photo: jpeg ? crypto.randomUUID() : i?.photo ?? null, upc, outer: data.has('outer'),
      ...link, options: [{ store: options[0].store, size: factor(levels, buy) }, ...options.slice(1)],
      usual: Number(data.get('usual')) * factor(levels, pick),
      threshold: data.get('threshold') ? Number(data.get('threshold')) : null,
      target: data.get('target') ? Number(data.get('target')) : null,
    } }, jpeg)
  }}>
    {i && <div className="buy"><div className="row"><Picture i={i} /><div><h3>{i.name}</h3><p>{i.spec}</p></div>{tracked(i) && <button type="button" onClick={count}>Count</button>}</div></div>}
    {i?.evidence?.shelf && <p>Shelf note: {i.evidence.shelf}</p>}
    {!i && <div className="row"><label>Costco URL or item number<input value={lookup} onChange={e => setLookup(e.target.value)} /></label>
      <button type="button" onClick={identify}>Use link or number</button></div>}
    {!preview && <label><Camera size={17} /> Product photo<input name="photo" type="file" accept="image/*" onChange={e => setPicture(e.target.files?.[0])} /></label>}
    {photoUrl && picture && <img className="product" src={photoUrl} alt="New product" />}
    <label><ScanBarcode size={18} /> Scan barcode photo<input type="file" accept="image/*" capture="environment"
      onChange={e => { if (e.target.files?.[0]) void scan(e.target.files[0]) }} /></label>
    {status && <p role="status">{status}</p>}
    {match && <label><input type="checkbox" required /> Matches {match.name}. Save separately anyway.</label>}
    <label>Item name<input name="name" value={name} onChange={e => setName(e.target.value)} placeholder="Optional with a photo or code" /></label>
    <label>Variety and package details<input name="spec" defaultValue={i?.spec} /></label>
    <label><input type="checkbox" name="unfinished" defaultChecked={i?.unfinished} /> Finish details later</label>
    <label>Category<select name="category" defaultValue={i?.category ?? 'Other'}>{categories.map(c => <option key={c}>{c}</option>)}</select></label>
    <label>Other names<input name="aliases" defaultValue={i?.aliases} /></label>
    <label>Interchangeable group (optional)<input name="group" list="groups" maxLength={60} defaultValue={i?.group} /></label>
    <datalist id="groups">{[...new Set(s.items.flatMap(x => x.group ? [x.group] : []))].map(g => <option key={g}>{g}</option>)}</datalist>
    <small>Use the same name only for substitutes with the same counting unit. Keep one reorder rule for the group. Each product keeps its own count and photo.</small>
    <div className="package">
      {rows.map(({ level: l, index: j }) => <div className={j ? 'level' : 'level base'} key={j}>
        <label>{split && j <= split.depth ? (j === split.depth ? 'Package' : j ? 'Inner package' : 'Smaller unit') : j ? 'Larger unit' : 'Count in'}<select value={unitNames.includes(l.name) ? l.name : '*'}
          onChange={e => change(j, { name: e.target.value === '*' ? '' : e.target.value })}>
          {unitNames.map(n => <option key={n}>{n}</option>)}<option value="*">Custom…</option></select></label>
        {!!j && <>
          <label>Contains{levels[j-1].name && ` (${quantity(levels[j-1].name, 2).slice(2)})`}<input type="number" min={split && j <= split.depth ? 2 : 1} inputMode="numeric" required value={l.per || ''}
            onChange={e => change(j, { per: Number(e.target.value) })} /></label>
          {!(split && j <= split.depth) && <button type="button" className="plain" disabled={enteredCount} aria-label={`Remove ${l.name || 'unit'}`} onClick={() => remove(j)}><X /></button>}
        </>}
        {!unitNames.includes(l.name) && <label className="custom">Unit name (singular)<input required maxLength={32} value={l.name}
          onChange={e => change(j, { name: e.target.value })} /></label>}
      </div>)}
      <div className="summary">
        <button className="primary" type="button" disabled={levels.length >= 10 || enteredCount || !complete} onClick={subdivide}>Subdivide unit</button>
        <button className="plain" type="button" disabled={levels.length >= 10 || enteredCount} onClick={() => setPack({ ...pack,
          levels: [...levels, { name: ['pack','case','bundle'].find(n => !levels.some(l => l.name === n)) ?? '', per: 1 }] })}>+ Add larger unit</button>
        {split && <button className="plain" type="button" disabled={enteredCount} onClick={() => {
          setPack(split.original)
          setSplit(undefined)
        }}>Reset units</button>}
        {enteredCount && <small>Clear the initial count before adding or removing units.</small>}
        <output>{levels.length > 1 && complete && `1 ${levels.at(-1)!.name} = ${quantity(smallUnit, factor(levels, levels.length-1))}`}</output>
      </div>
      <div className="row defaults">{(['pick','buy'] as const).map(key => <label key={key}>Usually {key === 'pick' ? 'request' : 'buy'}
        <select value={pack[key]} onChange={e => setPack({ ...pack, [key]: Number(e.target.value) })}>
          {levels.map((l, j) => <option key={j} value={j}>{l.name}</option>)}
        </select></label>)}</div>
      <NumberField name="usual" label={`Usual quantity (${levels[pick].name})`} min={1} initial={i ? i.usual / factor(packaging(i).levels, packaging(i).pick) : 1} />
    </div>
    <div className="columns">
      <NumberField optional name="threshold" label={'Reorder at' + unitLabel} initial={i ? i.threshold ?? undefined : 0} />
      <NumberField optional name="target" label={'Target' + unitLabel} min={1} initial={i ? i.target ?? undefined : 1} />
    </div>
    <small>Leave both blank to turn off automatic shopping suggestions.</small>
    {options.map((o, n) => <div className="columns" key={n}>
      <label>{n ? 'Alternate' : 'Preferred'} store<input required value={o.store}
        onChange={e => setOptions(options.map((x, j) => j === n ? { ...x, store: e.target.value } : x))} /></label>
      {n > 0 && <label>Units per pack{unitLabel}<input required min="1" type="number" inputMode="numeric" value={o.size || ''}
        onChange={e => setOptions(options.map((x, j) => j === n ? { ...x, size: Number(e.target.value) } : x))} /></label>}
      {n > 0 && <button type="button" onClick={() => setOptions(options.filter((_, j) => j !== n))}>Remove</button>}
    </div>)}
    {options.length < 10 && <button type="button" onClick={() => setOptions([...options, { store: '', size: 1 }])}>Add alternate store</button>}
    {i ? <small>{stock(i)} · Counted {date(i.verified)} · Updated {date(i.updated)}</small> :
      <><small>Leave blank for an unknown count. Enter 0 for an empty shelf.</small><Observation levels={levels} onChange={n => setEnteredCount(n !== null)} /></>}
    {changingUnit && complete && <div className="notice">
      <p>Keep the saved count: {stock({ ...i, unit: smallUnit, packaging: pack })}.</p>
      {split && i.stock !== null && <p>{i.precision === 'at least' ? 'At least ' : i.precision === 'approx' ? 'About ' : ''}{countBreakdown(levels, i.stock)}</p>}
      <label key={JSON.stringify([pack, options])}><input type="checkbox" name="keepUnits" required /> I confirm the count, request quantity, reorder settings and pack sizes shown. No counts will be multiplied.</label>
    </div>}
    <details open={!!upc || !!costco || !!url}>
      <summary>Barcode & retailer details</summary>
      <label>UPC / EAN<input inputMode="numeric" pattern="([0-9]{8}|[0-9]{12,14})" value={upc} onChange={e => setUpc(e.target.value)} /></label>
      <label><input type="checkbox" name="outer" defaultChecked={i?.outer} /> Code is for an outer case</label>
      <label>Costco item number<input name="costco" inputMode="numeric" pattern="[0-9]*" value={costco} onChange={e => {
        if (url === searchUrl(costco)) setUrl(searchUrl(e.target.value))
        setCostco(e.target.value)
        setLookup('')
      }} /></label>
      <label>Retailer link (HTTPS)<input name="url" type="url" pattern="https://.*" value={url} onChange={e => setUrl(e.target.value)} /></label>
    </details>
    <button className="primary">Save item</button>
    {i && <button name="archive" formNoValidate>Archive item</button>}
  </Dialog>
}

async function exportData(s: State) {
  const { strToU8, zipSync } = await import('fflate')
  const files: Record<string, Uint8Array> = { 'inventory.json': strToU8(JSON.stringify(s, null, 2)) }
  for (const i of s.items) if (i.photo) {
    const result = await fetch('/api/photos/' + i.photo)
    if (!result.ok) throw new Error(`Could not export ${i.name} photo.`)
    const bytes = new Uint8Array(await result.arrayBuffer())
    if (bytes[0] !== 255 || bytes[1] !== 216) throw new Error(`Invalid photo for ${i.name}. Reconnect and refresh before exporting.`)
    files[i.photo + '.jpg'] = bytes
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([new Uint8Array(zipSync(files))], { type: 'application/zip' }))
  a.download = 'stockroom.zip'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
type Invitation = { id: string; code: string; expires: number; role: Device['role'] }
export function Access({ s, device, close, logout, setup }: {
  s: State; device: Device; close: () => void; logout: () => void; setup?: () => void
}) {
  const [devices, setDevices] = useState<(Device & { expires: number | null })[]>([])
  const [invite, setInvite] = useState<Invitation>()
  const [editing, setEditing] = useState<Device>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function load() { setDevices(await api('devices', undefined, device.id)) }
  useEffect(() => {
    load().catch(e => setError(e instanceof TypeError ? 'Reconnect to manage devices or log out.' : String(e)))
  }, [])
  useEffect(() => {
    if (!invite) return
    let active = true
    const timer = setInterval(async () => {
      try {
        const list = await api<typeof devices>('devices', undefined, device.id)
        if (!active) return
        setDevices(list)
        if (!list.some(d => d.id === invite.id && d.expires === invite.expires)) setInvite(undefined)
      } catch (e) { if (active) setError(String(e)) }
    }, 4000)
    return () => { active = false; clearInterval(timer) }
  }, [invite])
  async function issue(role: Device['role']) {
    setBusy(true)
    setError('')
    setInvite(undefined)
    try {
      const result = await api<Invitation>('invite', { role, replace: invite?.id }, device.id)
      setInvite({ ...result, role })
    } catch (e) {
      setError(`${e} Check pending invitations and revoke any unused code before trying again.`)
    } finally {
      setBusy(false)
      load().catch(e => setError(String(e)))
    }
  }
  if (editing) return <Dialog key={editing.id} title="Rename device" close={() => setEditing(undefined)} submit={async data => {
    await api('rename', { id: editing.id, name: value(data, 'name') }, device.id)
    await load()
  }}>
    <label>Device name<input name="name" defaultValue={editing.name} maxLength={60} required /></label>
    <button className="primary">Save name</button>
  </Dialog>
  return <Dialog title="Household access" close={close}>
    {error && <p role="alert">{error}</p>}
    {!invite && <div className="row"><strong className="grow">{device.name}</strong><button type="button" disabled={busy} onClick={logout}>Log out</button></div>}
    {!invite && setup && <button type="button" disabled={busy} onClick={setup}>Set up a passkey</button>}
    {!privatePreview && !invite && <button type="button" className="primary" disabled={busy} onClick={() => issue('member')}>{busy ? 'Creating code…' : 'Add device'}</button>}
    {invite && <section className="pair">
      <label>Permissions<select value={invite.role} onChange={e => issue(e.target.value === 'display' ? 'display' : 'member')}>
        <option value="member">Full access</option><option value="display">Requests only (HomeView)</option>
      </select></label>
      <small>{invite.role === 'member' ? 'Can manage stock, shopping and household access.' : 'Can view items and manage requests, but cannot change stock.'} Changing permissions replaces this code.</small>
      <QRCodeCanvas value={`${location.origin}/#join=${invite.code}`} size={245} minVersion={6} marginSize={4} level="M" aria-label="One-time invitation QR code" />
      <p>Scan with iPhone Camera, tap the link and choose Join household. This code works once within 15 minutes.</p>
      <label>Or enter this code in the Home Screen app or at {location.host}
        <input readOnly value={invite.code} onFocus={e => e.target.select()} />
      </label>
    </section>}
    {devices.map(d => <div className="row device" key={d.id}><span>{d.name || 'Pending invitation'}
      <small>{d.role === 'member' ? 'Full access' : 'Requests only'}{d.id === device.id ? ' · This browser' : d.expires ? ` · Expires ${new Date(d.expires).toLocaleTimeString()}` : ''}</small></span>
      {!d.expires && <button type="button" onClick={() => setEditing(d)}>Rename</button>}
      {d.id !== device.id && <button type="button" disabled={busy} onClick={async () => {
        try {
          await api('revoke', { id: d.id, pending: !!d.expires }, device.id)
          if (invite?.id === d.id) setInvite(undefined)
          await load()
        } catch (e) { setError(String(e)) }
      }}>Revoke</button>}</div>)}
    <button type="button" onClick={() => exportData(s).catch(e => setError(String(e)))}>Export inventory & photos</button>
  </Dialog>
}
