import { useState } from 'react'
import { baseUnit, factor, numeric, precision, totalUnits, type Item, type Level, type Precision } from './model'
import { quantity } from './ui'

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

export function Observation({ levels, onChange }: {
  levels: Level[]; onChange?: (n: number | null) => void
}) {
  const [kind, setKind] = useState<Precision>('exact')
  return <>
    <label>Count type<select name="precision" value={kind} onChange={e => {
      const next = precision.parse(e.target.value)
      if (numeric(kind) && !numeric(next)) onChange?.(null)
      setKind(next)
    }}>{precision.options.map(p =>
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
