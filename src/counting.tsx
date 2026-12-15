import { useState } from 'react'
import { accuracy, baseUnit, factor, numeric, precision, totalUnits, type Item, type Level, type Precision } from './model'
import { Picture, quantity, type Props } from './ui'

export function packaging(i: Item) {
  if (i.packaging) return i.packaging
  const name = baseUnit(i)
  const levels = [{ name, per: 1 }]
  if (i.options[0].size > 1) levels.push({ name: name === 'pack' ? 'case' : 'pack', per: i.options[0].size })
  return { levels, pick: 0, buy: levels.length - 1 }
}

export function countBreakdown(levels: Level[], total: number) {
  const parts: string[] = []
  for (let j = levels.length - 1; j >= 0; j--) {
    const size = factor(levels, j)
    const amount = Math.floor(total / size)
    if (amount || (!j && !parts.length)) parts.push(quantity((j ? '' : 'loose ') + levels[j].name, amount))
    total %= size
  }
  return parts.join(' + ')
}

export function CountFields({ levels, onChange }: { levels: Level[]; onChange?: (n: number | null) => void }) {
  const [values, setValues] = useState<string[]>([])
  const amounts = levels.map((_, j) => values[j] ?? '')
  let total: number | null = null
  let warning = ''
  try { total = totalUnits(levels, amounts) } catch (e) { warning = String(e) }
  return <div className="counts">
    {levels.map(({ name }, j) => {
      const size = factor(levels, j)
      const label = j === levels.length - 1 ? 'Full' : j ? 'Additional' : 'Loose'
      return <label key={j}>
        <span>{levels.length > 1 && `${label} `}{quantity(name, 2).slice(2)}
          {!!j && <small>{quantity(levels[0].name, size)} each</small>}</span>
        <input name={`level${j}`} type="number" inputMode="numeric" min={0} max={1000000} placeholder="0"
          value={amounts[j]} onChange={e => {
            const next = [...amounts]
            next[j] = e.target.value
            setValues(next)
            if (onChange) {
              try { onChange(totalUnits(levels, next)) } catch { onChange(null) }
            }
          }} />
      </label>
    }).reverse()}
    <output>{warning || (total === null ? 'Not counted' : `Total: ${quantity(levels[0].name, total)}`)}</output>
  </div>
}
export const formTotal = (data: FormData, levels: Level[]) =>
  totalUnits(levels, levels.map((_, j) => String(data.get(`level${j}`) ?? '')))

export function Observation({ levels, onChange, onKind }: {
  levels: Level[]; onChange?: (n: number | null) => void; onKind?: (kind: Precision) => void
}) {
  const [kind, setKind] = useState<Precision>('exact')
  return <>
    <label>Count type<select name="precision" value={kind} onChange={e => {
      const next = precision.parse(e.target.value)
      if (numeric(kind) && !numeric(next)) onChange?.(null)
      setKind(next)
      onKind?.(next)
    }}>{precision.options.filter(p => !onKind || p !== 'unknown').map(p =>
      <option key={p} value={p}>{p === 'approx' ? 'Approximately' : p[0].toUpperCase() + p.slice(1)}</option>)}</select></label>
    {numeric(kind) && <CountFields levels={levels} onChange={onChange} />}
  </>
}

export function observation(data: FormData, levels: Level[], optional = false) {
  const kind = precision.parse(data.get('precision'))
  const amount = numeric(kind) ? formTotal(data, levels) : null
  if (amount === null && kind === 'exact' && optional) return { amount, precision: undefined }
  if (amount === null && numeric(kind)) throw new Error('Enter the count or choose a nonnumeric status.')
  return { amount, precision: kind }
}

export function Inventory({ s, send, close }: Props & { close: () => void }) {
  const [skipped, setSkipped] = useState<string[]>([])
  const [draft, setDraft] = useState<{ id: string; version: string; amount: number | null; kind: Precision }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const remaining = s.items.filter(i => accuracy(i) === 'unknown')
  const i = remaining.find(i => !skipped.includes(i.id))
  const changed = draft && draft.id === i?.id && draft.version !== i.version
  const current = draft && draft.id === i?.id && !changed ? draft : undefined
  const count = current?.amount ?? null
  const kind = current?.kind ?? 'exact'
  const done = s.items.length - remaining.length
  async function record(amount: number | null, precision: Precision) {
    if (!i || busy) return
    setBusy(true)
    try {
      await send({ type: 'count', item: i.id, previous: i.version, amount, precision })
      setDraft(undefined)
      setError('')
    } catch (e) { setError(String(e)) }
    finally { setBusy(false) }
  }
  return <div className="inventory">
    <p>{done} of {s.items.length} counted · {remaining.length} uncounted</p>
    <progress value={done} max={s.items.length || 1} />
    {i ? <form key={`${i.id}:${i.version}`} onSubmit={e => {
      e.preventDefault()
      if (current && (!numeric(kind) || count)) void record(count, kind)
    }}>
      <Picture i={i} /><h2>{i.name}</h2><p>{i.spec}</p>
      {changed && <p role="alert">The item changed. Check the units and enter the count again.</p>}
      <Observation levels={packaging(i).levels} onChange={amount =>
        setDraft({ id: i.id, version: i.version, amount, kind })} onKind={next =>
          setDraft({ id: i.id, version: i.version, amount: numeric(next) ? count : null, kind: next })} />
      {error && <p role="alert">{error}</p>}
      <button disabled={(numeric(kind) && !count) || busy} className="solid">Save & next</button>
      <div className="bar">
        <button type="button" disabled={busy || !!count || kind !== 'exact'} onClick={() => record(0, 'exact')}>Count zero</button>
        <button type="button" disabled={busy} onClick={() => { setDraft(undefined); setError(''); setSkipped([...skipped, i.id]) }}>Skip</button>
      </div>
    </form> : <div className="empty">
      {remaining.length ? <button onClick={() => setSkipped([])}>Review skipped items</button> : <h3>All items counted</h3>}
      <button onClick={close}>Back to shelves</button>
    </div>}
  </div>
}
