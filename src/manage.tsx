import { useEffect, useState } from 'react'
import { Camera, ScanBarcode } from 'lucide-react'
import { type Device, type Item, type State } from './model'
import { api } from './sync'
import { date, Dialog, NumberField, stock, value, type Props } from './ui'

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
  return (await api<{ id: string }>('photos', jpeg)).id
}
export function CountFields({ size }: { size: number }) {
  return <div className="columns">
    <NumberField name="full" label={`Full packs (×${size})`} optional />
    <NumberField name="loose" label="Loose units" optional />
  </div>
}
export function total(data: FormData, size: number) {
  const full = value(data, 'full'), loose = value(data, 'loose')
  return full || loose ? Number(full) * size + Number(loose) : null
}
export function ItemForm({ i, close, send, s }: Props & { i?: Item; close: () => void }) {
  const [options, setOptions] = useState(i?.options ?? [{ store: '', size: 1 }])
  const [upc, setUpc] = useState(i?.upc ?? '')
  const [status, setStatus] = useState('')
  const match = s.items.find(other => upc && other.id !== i?.id && other.upc === upc)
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
    const file = data.get('photo')
    const picture = file instanceof File && file.size ? await photo(file) : i?.photo ?? null
    await send({ type: 'save', previous: i?.version ?? null, initial: total(data, options[0].size), item: {
      id: i?.id ?? crypto.randomUUID(), name: value(data, 'name'), unit: value(data, 'unit'),
      aliases: value(data, 'aliases'), photo: picture, upc, outer: data.has('outer'),
      costco: value(data, 'costco'), url: value(data, 'url'), options,
      usual: Number(data.get('usual')), threshold: Number(data.get('threshold')), target: Number(data.get('target')),
    } })
  }}>
    <label>Item name<input name="name" required defaultValue={i?.name} /></label>
    <label>Other names<input name="aliases" defaultValue={i?.aliases} /></label>
    <div className="columns">
      <label>Unit (e.g. rolls)<input name="unit" required defaultValue={i?.unit} /></label>
      <NumberField name="usual" label="Usual request" min={1} initial={i?.usual ?? 1} />
    </div>
    <div className="columns">
      <NumberField name="threshold" label="Reorder at" initial={i?.threshold ?? 0} />
      <NumberField name="target" label="Target" min={1} initial={i?.target ?? 1} />
    </div>
    {options.map((o, n) => <div className="columns" key={n}>
      <label>{n ? 'Alternate' : 'Preferred'} store<input required value={o.store}
        onChange={e => setOptions(options.map((x, j) => j === n ? { ...x, store: e.target.value } : x))} /></label>
      <label>Units per pack<input required min="1" type="number" inputMode="numeric" value={o.size || ''}
        onChange={e => setOptions(options.map((x, j) => j === n ? { ...x, size: Number(e.target.value) } : x))} /></label>
      {n > 0 && <button type="button" onClick={() => setOptions(options.filter((_, j) => j !== n))}>Remove</button>}
    </div>)}
    {options.length < 10 && <button type="button" onClick={() => setOptions([...options, { store: '', size: 1 }])}>Add alternate store</button>}
    {i ? <small>{stock(i)} · Counted {date(i.verified)} · Updated {date(i.updated)}</small> :
      <><small>Leave both blank for an unknown count. Enter 0 for an empty shelf.</small><CountFields size={options[0].size} /></>}
    <label><span><Camera size={17} /> Product photo</span><input name="photo" type="file" accept="image/*" /></label>
    <details open={!!upc || !!i?.costco || !!i?.url}>
      <summary>Barcode & retailer details</summary>
      <label><span><ScanBarcode size={18} /> Scan barcode photo</span><input type="file" accept="image/*" capture="environment"
        onChange={e => { if (e.target.files?.[0]) void scan(e.target.files[0]) }} /></label>
      {status && <p role="status">{status}</p>}
      <label>UPC / EAN<input inputMode="numeric" pattern="([0-9]{8}|[0-9]{12,14})" value={upc} onChange={e => setUpc(e.target.value)} /></label>
      <label><input type="checkbox" name="outer" defaultChecked={i?.outer} /> Code is for an outer case</label>
      {match && <label><input type="checkbox" required /> Also used by {match.name}. Save separately anyway.</label>}
      <label>Costco item number<input name="costco" inputMode="numeric" pattern="[0-9]*" defaultValue={i?.costco} /></label>
      <label>Retailer link (HTTPS)<input name="url" type="url" pattern="https://.*" defaultValue={i?.url} /></label>
    </details>
    <button className="primary">Save item</button>
  </Dialog>
}

async function exportData(s: State) {
  const { strToU8, zipSync } = await import('fflate')
  const files: Record<string, Uint8Array> = { 'inventory.json': strToU8(JSON.stringify(s, null, 2)) }
  for (const i of s.items) if (i.photo) {
    const result = await fetch('/api/photos/' + i.photo)
    if (!result.ok) throw new Error(`Could not export ${i.name} photo.`)
    files[i.photo + '.jpg'] = new Uint8Array(await result.arrayBuffer())
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([new Uint8Array(zipSync(files))], { type: 'application/zip' }))
  a.download = 'stockroom.zip'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
export function Access({ s, device, close }: { s: State; device: Device; close: () => void }) {
  const [devices, setDevices] = useState<(Device & { expires: number | null })[]>([])
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  async function load() { setDevices(await api('devices')) }
  useEffect(() => { load().catch(e => setError(String(e))) }, [])
  return <Dialog title="Household access" close={close}>
    {devices.map(d => <div className="row" key={d.id}><span>{d.name} · {d.role} {d.expires ? '(invited)' : ''}</span>
      {d.id === device.id ? <small>This browser</small> : <button type="button" onClick={async () => {
        try { await api('revoke', { id: d.id }); await load(); setCode('') } catch (e) { setError(String(e)) }
      }}>Revoke</button>}</div>)}
    <label>New device name<input name="name" required maxLength={60} /></label>
    <label>Permissions<select name="role"><option value="display">Display · requests only</option><option value="member">Member · full access</option></select></label>
    <button type="button" onClick={async e => {
      const data = new FormData(e.currentTarget.form!)
      try {
        setCode((await api<{ code: string }>('invite', Object.fromEntries(data))).code)
        await load()
      } catch (e) { setError(String(e)) }
    }}>Create one-time code</button>
    {code && <label>Use within 15 minutes<input readOnly value={code} onFocus={e => e.target.select()} /></label>}
    <button type="button" onClick={() => exportData(s).catch(e => setError(String(e)))}>Export inventory & photos</button>
    {error && <p role="alert">{error}</p>}
  </Dialog>
}
