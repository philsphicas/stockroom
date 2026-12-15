import { useState } from 'react'
import { baseUnit, factor, totalUnits, type Item, type Level } from './model'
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

export function Inventory({ s, send, close }: Props & { close: () => void }) {
  const [skipped, setSkipped] = useState<string[]>([])
  const [draft, setDraft] = useState<{ id: string; version: string; amount: number }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const remaining = s.items.filter(i => i.stock === null)
  const i = remaining.find(i => !skipped.includes(i.id))
  const changed = draft && draft.id === i?.id && draft.version !== i.version
  const count = draft && draft.id === i?.id && !changed ? draft.amount : null
  const done = s.items.length - remaining.length
  async function record(amount: number) {
    if (!i || busy) return
    setBusy(true)
    try {
      await send({ type: 'count', item: i.id, previous: i.version, amount })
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
      const amount = formTotal(new FormData(e.currentTarget), packaging(i).levels)
      if (amount !== null && amount > 0) void record(amount)
    }}>
      <Picture i={i} /><h2>{i.name}</h2><p>{i.spec}</p>
      {changed && <p role="alert">The item changed. Check the units and enter the count again.</p>}
      <CountFields levels={packaging(i).levels} onChange={amount =>
        setDraft(amount === null ? undefined : { id: i.id, version: i.version, amount })} />
      {error && <p role="alert">{error}</p>}
      <button disabled={!count || busy} className="solid">Save & next</button>
      <div className="bar">
        <button type="button" disabled={busy || !!count} onClick={() => record(0)}>Count zero</button>
        <button type="button" disabled={busy} onClick={() => { setDraft(undefined); setError(''); setSkipped([...skipped, i.id]) }}>Skip</button>
      </div>
    </form> : <div className="empty">
      {remaining.length ? <button onClick={() => setSkipped([])}>Review skipped items</button> : <h3>All items counted</h3>}
      <button onClick={close}>Back to shelves</button>
    </div>}
  </div>
}
