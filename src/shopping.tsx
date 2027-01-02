import { useEffect, useRef, useState } from 'react'
import { localEdit } from './sync'
import { Check, Copy, ShoppingCart } from 'lucide-react'
import { batchLimit, plan, requestFor, type Item, type Line, type State } from './model'
import { date, Dialog, matches, NumberField, Picture, quantity, stock, units, value, type Props } from './ui'

function allocation(s: State, p: State['purchases'][number], direct = 0, other = 0) {
  const i = s.items.find(i => i.id === p.item)!
  return { purchase: p.id, counted: i.counted, request: requestFor(s, i)?.id ?? null, direct, other }
}
export function PutAway({ s, send, report }: Props & { report: (e: unknown) => void }) {
  const [selected, select] = useState<{ state: State; purchase: State['purchases'][number] }>()
  const p = selected?.purchase
  const i = selected?.state.items.find(i => i.id === p?.item)
  if (!s.purchases.length) return null
  const blocked = s.items.filter(i => i.check && s.purchases.some(p => p.item === i.id))
  const ready = s.purchases.filter(p => !blocked.some(i => i.id === p.item))
  return <section className="notice">
    <div className="row"><h2>Bought, not put away</h2>
      <button disabled={!ready.length} onClick={() => send({ type: 'allocate', rows: ready.slice(0, batchLimit).map(p => allocation(s, p)) }).catch(report)}>
        {ready.length > batchLimit ? `Put away first ${batchLimit}` : 'Put all away'}</button></div>
    {!!blocked.length && <p role="status">Verify the count before putting away: {blocked.map(i => i.name).join(', ')}.</p>}
    {s.purchases.map(p => {
      const i = s.items.find(i => i.id === p.item)!
      return <div className="row" key={p.id}><span>{i.name} · {units(i, p.amount)} from {p.store}</span>
        <button onClick={() => select({ state: s, purchase: p })}>Split / put away</button></div>
    })}
    {selected && p && i && <Dialog title={`Put away ${i.name}`} close={() => select(undefined)} submit={async data => {
      await send({ type: 'allocate', rows: [allocation(selected.state, p, Number(data.get('direct')), Number(data.get('other')))] })
    }}>
      <p>Of {p.amount} {i.unit}, how many went straight upstairs? The rest go into stock.</p>
      <NumberField name="direct" label={`For request (${requestFor(selected.state, i)?.amount ?? 0} open)`} initial={0}
        max={Math.min(p.amount, requestFor(selected.state, i)?.amount ?? 0)} />
      <NumberField name="other" label="Other apartment use" max={p.amount} initial={0} />
      <button className="primary">Confirm split</button>
    </Dialog>}
  </section>
}

type Cart = { id: string; lines: Line[] }
const gapKey = (i: Item) => i.unitRevision ? `${i.id}:${i.unitRevision}` : i.id
const cartKey = (catalogId?: string) => catalogId ? `cart:${catalogId}` : 'cart'
function storedCart(catalogId?: string): Cart | Line[] {
  return JSON.parse(localStorage.getItem(cartKey(catalogId)) ?? '[]')
}
export function inLocalCart(item: string, catalogId?: string) {
  const saved = storedCart(catalogId)
  return (Array.isArray(saved) ? saved : saved.lines).some(line => line.item === item)
}
function editCart(commit: () => Promise<void>) {
  return localEdit(() => navigator.locks.request('stockroom-cart', commit))
}
export async function guardUntracking(catalogId: string | undefined, ids: string[], commit: () => Promise<void>) {
  if (!ids.length) return commit()
  await editCart(async () => {
    if (ids.some(id => inLocalCart(id, catalogId))) throw new Error('Remove the affected product from your cart first.')
    await commit()
  })
}
function readCart(catalogId?: string): Cart {
  const saved = storedCart(catalogId)
  if (!Array.isArray(saved)) return saved
  const cart = { id: crypto.randomUUID(), lines: saved }
  localStorage.setItem(cartKey(catalogId), JSON.stringify(cart))
  return cart
}
export function Shopping({ s, send, query, cartSnapshot }: Props & {
  query: string; cartSnapshot: (id: string) => Promise<{ checkedOut: boolean; extras: Set<string> }>
}) {
  const [store, setStore] = useState('')
  const [revision, setCart] = useState(() => readCart(s.catalogId))
  const lastEdit = useRef<string | undefined>(undefined)
  const cart = revision.lines
  const [modal, setModal] = useState('')
  const [message, setMessage] = useState('')
  const [gaps, setGaps] = useState<Record<string, number>>(() => JSON.parse(sessionStorage.getItem('gaps') ?? '{}'))
  async function cartChanged(latest: Cart, editing = false) {
    if (latest.id !== revision.id && !(editing && latest.id === lastEdit.current)) {
      setCart(latest)
      setModal('')
      setMessage('Cart changed in another tab. Review the updated cart.')
      return true
    }
    if (!latest.lines.length) return false
    const { checkedOut, extras } = await cartSnapshot(latest.id)
    const remaining = latest.lines.filter(l => !l.extra || extras.has(l.extra))
    if (!checkedOut && remaining.length === latest.lines.length) return false
    setModal('')
    storeCart(checkedOut ? [] : remaining)
    setMessage(checkedOut ? 'This checkout was already submitted. Check pending changes before buying again.' :
      'Removed one-off purchases that are no longer on the shopping list. Review your cart.')
    return true
  }
  function storeCart(lines: Line[], editing = false) {
    const next = { id: crypto.randomUUID(), lines }
    localStorage.setItem(cartKey(s.catalogId), JSON.stringify(next))
    lastEdit.current = editing ? next.id : undefined
    setCart(next)
  }
  function update(line: Line, remove = false) {
    void editCart(async () => {
      const latest = readCart(s.catalogId)
      if (await cartChanged(latest, true)) return
      const matches = (l: Line) => l.item === line.item && l.extra === line.extra
      if (remove) return storeCart(latest.lines.filter(l => !matches(l)), true)
      if (latest.lines.some(matches)) return
      if (latest.lines.length >= batchLimit) {
        setMessage(`The cart holds ${batchLimit} lines. Check out or remove an entry before adding another.`)
        return
      }
      storeCart([...latest.lines, line], true)
    }).catch(e => setMessage(String(e)))
  }
  useEffect(() => {
    if (!cart.length) return
    void navigator.locks.request('stockroom-cart', async () => {
      const latest = readCart(s.catalogId)
      if (latest.id === revision.id) await cartChanged(latest)
    }).catch(e => setMessage(String(e)))
  }, [s.extras, revision])
  function saveGaps(next: Record<string, number>) {
    sessionStorage.setItem('gaps', JSON.stringify(next))
    setGaps(next)
  }
  useEffect(() => {
    const remaining = Object.fromEntries(Object.entries(gaps).filter(([id, goal]) => {
      const i = s.items.find(i => gapKey(i) === id)
      return i && (plan(s, i).reserve ?? goal) < goal
    }))
    if (Object.keys(remaining).length !== Object.keys(gaps).length) saveGaps(remaining)
  }, [s, gaps])
  const stores = [...new Set(s.items.flatMap(i => i.options.map(o => o.store)))]
  const items = s.items.filter(i => matches(i, query) && (!store || i.options.some(o => o.store === store)))
  const nameOf = (l: Line) => s.items.find(i => i.id === l.item)?.name ?? s.extras.find(e => e.id === l.extra)?.name ?? 'Removed entry'
  function product(i: Item) {
    const { pack, packs, reserve, minimum, group, requested, pending, multiple } = plan(s, i, store)
    const inCart = cart.find(l => l.item === i.id)
    const goal = gaps[gapKey(i)]
    const gap = multiple || reserve === null || !goal ? 0 : Math.max(0, goal - reserve)
    const amount = Math.max(packs, Math.ceil(gap / pack.size))
    const packageName = i.packaging && pack.store === i.options[0].store ? i.packaging.levels[i.packaging.buy].name : 'pack'
    return <div className="buy" key={i.id}>
      <div className="bar">
      <Picture i={i} />
      <div className="grow"><h3>{i.name}</h3>
        <p>{i.spec}</p>
        <small>{stock(i)} · {i.group && `${i.group} group: `}{requested} requested · {pending} bought</small>
        <small>{i.verified ? `Counted ${date(i.verified)}` : 'Never counted'} · {i.target === null ? 'No reorder rule' : `Reorder at ${i.threshold}, target ${i.target}`}</small>
        <p>{multiple ? 'Keep one reorder rule for this group before buying.' :
          reserve === null && group === 'Have enough' ? `Reserve at least ${minimum} · above reorder point` :
          reserve === null ? 'Verify before buying.' :
          `Reserve ${reserve}${amount ? ` → ${reserve + amount * pack.size} after ${amount} × ${pack.size}` : i.target === null ? '' : ' · above reorder point'}`}</p>
        <small>{pack.store} · {units(i, pack.size)} per {packageName}</small>
        {gap > 0 && <button onClick={() => saveGaps({ ...gaps, [gapKey(i)]: 0 })}>Still {gap} short · mark sufficient</button>}
        {i.costco ? <><a target="_blank" rel="noreferrer" href={i.url || `https://www.costco.com/s?keyword=${i.costco}`}>Costco #{i.costco} ↗</a>
          <button className="plain" aria-label="Copy item number" onClick={() => navigator.clipboard.writeText(i.costco).then(() => setMessage('Copied item number.'), e => setMessage(String(e)))}>
          <Copy size={15} /></button></> : i.url && <a target="_blank" rel="noreferrer" href={i.url}>Retailer page</a>}
      </div>
      </div>
      <button className={inCart ? '' : 'primary'} onClick={() => inCart ? setModal('cart') :
        update({ item: i.id, extra: null, store: pack.store, packs: amount || 1, size: pack.size, unitRevision: i.unitRevision })}>
        {inCart ? <><Check size={16} /> In cart</> : i.packaging ? `Add ${quantity(packageName, amount || 1)}` : `Add ${amount || 1} × ${pack.size}`}</button>
    </div>
  }
  return <>
    <div className="toolbar">
      <select aria-label="Store" value={store} onChange={e => setStore(e.target.value)}>
        <option value="">Preferred stores</option>{stores.map(x => <option key={x}>{x}</option>)}
      </select>
      <button onClick={() => setModal('extra')}>Add one-off</button>
      <button className="primary" onClick={() => setModal('cart')}><ShoppingCart size={18} /> Cart ({cart.length})</button>
    </div>
    {message && <p role="status">{message}</p>}
    {s.extras.map(e => <div className="line" key={e.id}><strong className="grow">{e.name}</strong>
      <button disabled={cart.some(l => l.extra === e.id)} onClick={() => send({ type: 'remove', extra: e.id }).catch(e => setMessage(String(e)))}>Remove</button>
      <button disabled={cart.some(l => l.extra === e.id)}
        onClick={() => update({ extra: e.id, item: null, packs: 1, size: 1, store: store || 'Other' })}>Add to cart</button>
    </div>)}
    {['Needed', 'Low', 'Restock', 'Finish this trip', 'Check group rules', 'Check count', 'Have enough', 'No reorder rule'].map(group => {
      const list = items.filter(i => {
        const { group: category, reserve, requested } = plan(s, i)
        if (category === 'No reorder rule' && !query.trim() && !requested) return false
        return (category === 'Have enough' && reserve !== null && gaps[gapKey(i)] > reserve ? 'Finish this trip' : category) === group
      })
      if (!list.length) return null
      return <section key={group}><h2>{group} <small>{list.length}</small></h2>{list.map(product)}</section>
    })}
    {modal === 'extra' && <Dialog title="One-off purchase" close={() => setModal('')}
      submit={data => send({ type: 'extra', name: value(data, 'name') })}>
      <label>What to buy<input name="name" required /></label><button className="primary">Add to list</button>
    </Dialog>}
    {modal === 'cart' && <Dialog title="Review cart" close={() => setModal('')} submit={async data => {
      const lines = cart.map((l, n) => ({ ...l, store: value(data, `store${n}`),
        packs: Number(data.get(`packs${n}`)), size: Number(data.get(`size${n}`)) }))
      const next = { ...gaps }
      for (const l of lines) {
        const i = s.items.find(i => i.id === l.item)
        if (!i && l.item) throw new Error('A product is no longer tracked. Restore it or remove the line before checkout.')
        if (!i) continue
        if (l.unitRevision !== i.unitRevision) throw new Error(`${i.name}: counting unit changed. Remove it and add it again.`)
        const { reserve, packs } = plan(s, i)
        if (reserve !== null && packs && i.target !== null && reserve + l.size * l.packs < i.target) next[gapKey(i)] = i.target
      }
      await editCart(async () => {
        if (await cartChanged(readCart(s.catalogId))) return
        await send({ type: 'buy', lines }, undefined, revision.id)
        storeCart([])
        saveGaps(next)
      })
    }}>
      <small>Only confirm what you actually bought. Adjust the store and pack size for substitutions.</small>
      {cart.map((l, n) => <section key={l.item ?? l.extra}>
        <div className="row"><strong>{nameOf(l)}</strong><button type="button" onClick={() => update(l, true)}>Remove</button></div>
        <label>Store<input name={`store${n}`} required defaultValue={l.store} /></label>
        <div className="columns"><NumberField name={`packs${n}`} label="Packs" min={1} initial={l.packs} />
          <NumberField name={`size${n}`} label="Units per pack" min={1} initial={l.size} /></div>
      </section>)}
      {cart.length > batchLimit ? <p role="alert">Remove {cart.length - batchLimit} lines to check out at most {batchLimit} at once.</p> :
        cart.length ? <button className="primary">Confirm checkout</button> : <p>Your cart is empty.</p>}
    </Dialog>}
  </>
}
