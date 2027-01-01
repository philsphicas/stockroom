import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Box, X } from 'lucide-react'
import { accuracy, factor, type Action, type Item, type State } from './model'

export type Send = (action: Action, photo?: Blob, id?: string) => Promise<void>
export type Props = { s: State; send: Send }
export const date = (time: number | null) => time ? new Date(time).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) : 'never'
export function matches(i: Item, query: string) {
  const text = [i.name, i.aliases, i.upc, i.costco, i.spec, i.group].join(' ').toLowerCase()
  return query.trim().toLowerCase().split(/\s+/).every(word => text.includes(word))
}
export function quantity(name: string, n: number) {
  const plural = /[^aeiou]y$/i.test(name) ? name.slice(0, -1) + 'ies' : name + (/(s|x|z|ch|sh)$/i.test(name) ? 'es' : 's')
  return `${n} ${n === 1 ? name : plural}`
}
export function pickup(i: Item, n: number) {
  if (!i.packaging) return units(i, n)
  const { levels, pick } = i.packaging
  const step = factor(levels, pick)
  return n % step ? units(i, n) : quantity(levels[pick].name, n / step)
}
export function units(i: Item, amount: number) {
  if (i.packaging || i.unit === 'item') return quantity(i.unit, amount)
  const singular = /^(rolls|cans|bottles|bags|pieces|jars|cells|bars|bulbs|cartons|pairs|packs)$/.test(i.unit)
    ? i.unit.slice(0, -1) : i.unit === 'boxes' ? 'box' : i.unit
  return `${amount} ${amount === 1 ? singular : i.unit}`
}
export function stock(i: Item) {
  const kind = accuracy(i)
  if (i.stock === null) return kind === 'unknown' ? 'Count unknown' : kind[0].toUpperCase() + kind.slice(1)
  const prefix = kind === 'at least' ? 'At least ' : kind === 'approx' ? 'About ' : ''
  return `${prefix}${units(i, i.stock)} in stock`
}
export const value = (data: FormData, name: string) => String(data.get(name) ?? '').trim()
export function NumberField({ label, name, initial, min = 0, max = 1_000_000, optional = false }:
  { label: string; name: string; initial?: number; min?: number; max?: number; optional?: boolean }) {
  return <label>{label}<input type="number" inputMode="numeric" name={name} defaultValue={initial}
    required={!optional} min={min} max={max} /></label>
}
export function Dialog({ title, close, children, submit }: {
  title: string; close: () => void; children: ReactNode; submit?: (data: FormData) => Promise<void>
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} aria-label={title} onCancel={close}>
    <div className="bar dialogHead"><h2>{title}</h2><button aria-label="Close" className="plain" onClick={close}><X /></button></div>
    <form className="pad" autoCorrect="off" autoCapitalize="none" autoComplete="off" spellCheck={false} onSubmit={async e => {
      e.preventDefault()
      if (!submit || busy) return
      const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter)
      setBusy(true)
      try { await submit(data); close() }
      catch (e) { setError(String(e)); setBusy(false) }
    }}>
      <fieldset disabled={busy}>{children}</fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  </dialog>
}

const colors: Record<string, [string, string]> = {
  'Paper towels': ['#dae9ec', '#25748b'], Chickpeas: ['#f7e5bd', '#b74d30'],
  'Olive oil': ['#e3e8cb', '#52612b'], Coffee: ['#ecd7ca', '#773920'],
  'Dish soap': ['#d1e9df', '#167b70'], Pasta: ['#f8debd', '#c85e22'],
}
const illustrations = new Map(Object.entries({
  'Dried pears': '🍐', 'Herbal tea': '🍵', 'Frozen peas': '🫛',
  Honey: '🍯', Batteries: '🔋', Rice: '🍚', 'Green tea': '🍵', Sponges: '🧽', Peanuts: '🥜',
  'Bar soap': '🧼', 'Toilet paper': '🧻', Chocolate: '🍫', 'Canned tomatoes': '🥫',
  Toothbrushes: '🪥', Crackers: '🥨', 'Sparkling water': '🥤', Popcorn: '🍿',
  'Light bulbs': '💡', Salt: '🧂', 'Laundry baskets': '🧺', Cookies: '🍪', Candles: '🕯️',
  'Oat milk': '🥛', 'Cleaning gloves': '🧤', Noodles: '🍜', 'Adhesive bandages': '🩹', Potatoes: '🥔',
}))
export function Picture({ i, lazy }: { i: Item; lazy?: boolean }) {
  if (i.photo) return <img className="picture product" loading={lazy ? 'lazy' : 'eager'} src={'/api/photos/' + i.photo} alt="" />
  const illustration = illustrations.get(i.name)
  if (illustration) return <span className="picture sample" aria-hidden="true"
    style={{ background: `hsl(${illustration.codePointAt(0)! * 47 % 360} 48% 89%)` }}>{illustration}</span>
  const palette = Object.hasOwn(colors, i.name) ? colors[i.name] : undefined
  if (!palette) return <span className="picture"><Box size={58} strokeWidth={1.2} /></span>
  const [bg, ink] = palette
  return <svg className="picture" viewBox="0 0 200 135" style={{ background: bg }} aria-hidden="true">
    <ellipse cx="103" cy="116" rx="48" ry="7" fill="#332414" opacity=".12" />
    {i.name === 'Paper towels' ? [74, 117].map((x, n) =>
      <g key={x} transform={`translate(${x} ${n ? 33 : 20})`}>
        <path d="M-25 0v77a25 9 0 0 0 50 0V0" fill={n ? '#fdfbf2' : '#eeeade'} />
        <ellipse rx="25" ry="9" fill="#fff" /><ellipse rx="9" ry="4" fill="#ad8662" />
        <path d="M-25 39q25 14 50 0v22q-25 14-50 0" fill={ink} />
        <path d="M-9 54l8 5 10-10" stroke="white" strokeWidth="3" fill="none" />
      </g>) :
      <g fill={ink}>
        {i.name === 'Olive oil' || i.name === 'Dish soap' ? <>
          <rect x="90" y="12" width="20" height="25" rx="4" />
          <rect x="85" y="10" width="30" height="9" rx="3" fill="#433934" />
          <rect x="71" y="32" width="58" height="84" rx="16" />
        </> : i.name === 'Chickpeas' ? <>
          <rect x="61" y="29" width="78" height="83" rx="7" />
          <ellipse cx="100" cy="29" rx="39" ry="7" fill="#a6aaa6" />
          <path d="M61 105q39 10 78 0" fill="none" stroke="#c6c9bd" strokeWidth="5" />
        </> : <path d="M67 17h66l-4 12 10 86H61l10-86z" />}
        <rect x="75" y="48" width="50" height="48" rx="4" fill="#fff5de" />
        {i.name === 'Pasta' ? [84,92,100,108,116].map(x => <path key={x} d={`M${x} 55v34`} stroke="#e9ad29" strokeWidth="5" />) :
          <><ellipse cx="100" cy="67" rx="9" ry="12" transform="rotate(35 100 67)" />
            <path d="M84 85h32" stroke={ink} strokeWidth="3" /></>}
      </g>}
  </svg>
}
