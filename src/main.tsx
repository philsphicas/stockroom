import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Boxes, Check, ClipboardList, House, Pencil, Plus, RefreshCw, Search, Settings, ShoppingBasket, Undo2, Warehouse } from 'lucide-react'
import { requestFor, type Action, type Item, type Need, type State } from './model'
import { api, useSync } from './sync'
import { Access, CountFields, ItemForm, total } from './manage'
import { PutAway, Shopping } from './shopping'
import { date, Dialog, matches, NumberField, Picture, stock, units, value } from './ui'
import './style.css'

const tabs = [
  { key: 'inventory', label: 'Inventory', Icon: Boxes },
  { key: 'bring', label: 'Bring home', Icon: House },
  { key: 'shopping', label: 'Shopping', Icon: ShoppingBasket },
]
type Modal = { kind: 'item' | 'count' | 'take' | 'missing' | 'request' | 'access'; i?: Item; r?: Need }
const current = () => location.hash.slice(1) || localStorage.getItem('tab') || 'inventory'
function describe(s: State, a: Action) {
  if (a.type === 'buy') return 'Checkout: ' + a.lines.map(l =>
    `${l.packs} × ${l.size} ${s.items.find(i => i.id === l.item)?.name ?? 'one-off'} at ${l.store}`).join(', ')
  if (a.type === 'allocate') return `Put away ${a.rows.length} purchase(s)`
  if (a.type === 'save') return `Save ${a.item.name}`
  if (a.type === 'extra') return `Buy ${a.name}`
  if (a.type === 'edit') return a.amount ? `Change request to ${a.amount} ${a.note}` : 'Cancel request'
  if (a.type === 'remove') return 'Remove one-off'
  if (a.type === 'undo') return 'Undo change'
  if (a.type === 'demo') return 'Load samples'
  const i = s.items.find(i => i.id === a.item)
  if (!i && a.type === 'request') return `Errand: ${a.note}`
  return `${a.type === 'count' ? 'Count' : a.type === 'take' ? 'Take' : 'Request'} ${i?.name ?? 'item'}: ${a.amount ?? 'unsure'} ${i?.unit ?? ''}`
}
function App() {
  const { snapshot, send, queue, online, ready, join, sync, error, setError, discard } = useSync()
  const [tab, setTab] = useState(current)
  const [query, search] = useState('')
  const [modal, open] = useState<Modal>()
  const [filter, setFilter] = useState('All')
  const bar = useRef<HTMLInputElement>(null)
  const close = () => open(undefined)
  useEffect(() => {
    const change = () => { setTab(current()); localStorage.setItem('tab', current()); search(''); setFilter('All') }
    function key(e: KeyboardEvent) {
      if (e.key === '/' && !document.querySelector('dialog') && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault()
        bar.current?.focus()
      }
    }
    window.addEventListener('hashchange', change)
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('hashchange', change); window.removeEventListener('keydown', key) }
  }, [])
  const report = (e: unknown) => setError(e instanceof Error ? e.message : String(e))
  const alert = error && <div role="alert" className="row">{error}<button onClick={() => setError('')}>Dismiss</button></div>
  if (!snapshot || join !== undefined) return <main className="welcome">
    <Warehouse size={44} /><h1>Stockroom</h1>{alert}
    {join !== undefined ? <form onSubmit={async e => {
      e.preventDefault()
      try { await api('join', { code: value(new FormData(e.currentTarget), 'code') }); location.reload() }
      catch (e) { report(e) }
    }}>
      {join ? <p>Set up your first local browser. You can add fictional items or start with empty shelves.</p> :
        <label>One-time invitation code<input name="code" required autoComplete="off" /></label>}
      <button className="primary">{join ? 'Start local household' : 'Join household'}</button>
    </form> : <button onClick={sync}>{online ? 'Connecting…' : 'Offline · retry connection'}</button>}
  </main>
  const { device, state: s } = snapshot
  const display = device.role === 'display'
  const page = display ? tabs[0] : tabs.find(t => t.key === tab) ?? tabs[0]
  const action = (a: Action) => send(a).catch(report)
  const undo = [...s.undo].reverse().find(u => u.device === device.id)
  const items = s.items.filter(i => matches(i, query))
  const waiting = (i?: Item) => i && (i.stock === null || i.stock === 0 || i.check)
  function requests(trip: boolean) {
    const rows = s.requests.map(r => ({ r, i: s.items.find(i => i.id === r.item) }))
      .filter(({ r, i }) => !trip || (i ? matches(i, query) : r.note.toLowerCase().includes(query.toLowerCase())))
    return <aside className={trip ? 'trip' : 'panel'}>
      <div className="row"><h2><ClipboardList size={21} /> Requests <span className="badge">{s.requests.length}</span></h2>
        <button onClick={() => open({ kind: 'request' })}>+ Errand</button></div>
      {!rows.length && <p className="empty">{trip ? 'No matching requests.' : 'Tap an item to add it to your next trip.'}</p>}
      {[false, true].map(unavailable => {
        const group = rows.filter(({ i }) => !!waiting(i) === unavailable)
        if (!group.length) return null
        return <section key={String(unavailable)}>
          {unavailable && <h3>Waiting for stock or a count</h3>}
          {group.map(({ i, r }) => <div className="line" key={r.id}>
            {i && <Picture i={i} />}
            <div className="grow"><strong>{i?.name ?? r.note}</strong>
              {i && <><p>{units(i, r.amount)}</p><small>{r.note}</small></>}
              {i && (trip || unavailable) && <small>{stock(i)}{i.check && ' · verify'}</small>}
            </div>
            <button aria-label={`Edit ${i?.name ?? r.note} request`} className="icon"
              onClick={() => open({ kind: 'request', i, r })}><Pencil size={17} /></button>
            {trip && <div className="actions">
              {i ? <>
                {unavailable ? <button onClick={() => open({ kind: 'count', i })}>Count</button> : <>
                  <button onClick={() => open({ kind: 'take', r, i })}>Change quantity</button>
                  <button className="primary" onClick={() => action({ type: 'take', amount: Math.min(r.amount, i.stock!),
                    item: i.id, request: r.id, counted: i.counted })}><Check size={18} /> Take {Math.min(r.amount, i.stock!)}</button>
                </>}
                <button onClick={() => open({ kind: 'missing', i })}>Not found</button>
              </> : <button className="primary" onClick={() => action({ type: 'edit', request: r.id, previous: r.version, amount: 0, note: r.note })}>Done</button>}
            </div>}
          </div>)}
        </section>
      })}
      {!trip && !display && <a className="link" href="#bring">Open Bring home →</a>}
    </aside>
  }
  const i = modal?.i, r = modal?.r
  const filters = ['All', 'Requested', 'Check count', 'Out of stock']
  const shown = items.filter(x => filter === 'All' || (filter === 'Requested' ? requestFor(s, x) :
    filter === 'Check count' ? x.check || x.stock === null : x.stock === 0))
  return <div className={display ? 'display' : ''}>
    <header><div className="wrap">
      <div className="brand"><Warehouse /> Stockroom</div>
      {!display && <nav>{tabs.map(({ key, label, Icon }) => <a key={key} href={'#' + key} aria-current={page.key === key ? 'page' : undefined}>
        <Icon size={19} /> {label}</a>)}</nav>}
      <div className="actions">{display ? 'Display' : <button className="icon" aria-label="Household access" onClick={() => open({ kind: 'access' })}><Settings size={22} /></button>}</div>
    </div></header>
    <main className="wrap">
      <div className="status row">
        <button onClick={sync}><RefreshCw size={14} /> {online ? 'Synced' : 'Offline · last sync'} {date(snapshot.synced)}</button>
        <span>{queue.length} pending · {ready ? 'Saved offline' : 'Offline cache not confirmed'}</span>
        {undo && <button onClick={() => action({ type: 'undo', event: undo.event })}><Undo2 size={17} /> Undo</button>}
      </div>
      {!online && <p className="notice">Offline. You can’t see new purchases or changes from others until you reconnect.</p>}
      {alert}
      {queue.map(q => <div className="row notice" key={q.key}>
        <span>{describe(s, q.cmd.action)} · {date(q.time)} · {q.error || 'Waiting to sync'}</span>
        {q.error && <details><summary>Review conflict</summary>
          <p>Check the latest list and correct any physical count before dismissing this change.</p>
          <details><summary>Original action</summary><pre>{JSON.stringify(q.cmd.action, null, 2)}</pre></details>
          <button onClick={() => discard(q.key).catch(report)}>Dismiss unsent change</button></details>}
      </div>)}
      <div className="title row"><h1>{page.label}</h1>
        <label className="search"><Search size={19} /><input type="search" ref={bar} aria-label="Search" placeholder="Search items" value={query} onChange={e => search(e.target.value)} /></label>
        {!display && page.key === 'inventory' && <button className="primary" onClick={() => open({ kind: 'item' })}><Plus size={18} /> Add item</button>}
      </div>
      {!display && <PutAway s={s} send={send} report={report} />}
      {page.key === 'inventory' && <div className="layout">
        <div>
          <div className="toolbar filters">{filters.map(f => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}</div>
          {!s.items.length && !display && <section className="panel"><h2>Start your inventory</h2>
            <p>Add your first item or explore a fictional household with six sample items.</p>
            <button onClick={() => action({ type: 'demo' })}>Load sample items</button></section>}
          {!shown.length && !!s.items.length && <p>No matching items.</p>}
          <div className="grid">{shown.map(i => {
            const r = requestFor(s, i)
            return <article className={'tile' + (r ? ' selected' : '')} key={i.id}>
              <button className="product" onClick={() => r ? open({ kind: 'request', i, r }) :
                action({ type: 'request', item: i.id, amount: i.usual, note: '' })}>
                <Picture i={i} />
                <strong>{i.name}</strong><small>{stock(i)}{i.check && ' · verify'}</small>
                <span>{r ? <><Check size={16} /> Requested: {units(i, r.amount)}</> : <><Plus size={16} /> Request {units(i, i.usual)}</>}</span>
              </button>
              {!display && <div className="row">
                <button onClick={() => open({ kind: 'count', i })}>Count</button>
                <button aria-label={`Edit ${i.name}`} onClick={() => open({ kind: 'item', i })}><Pencil size={16} /> Edit</button>
              </div>}
            </article>
          })}</div>
        </div>
        {requests(false)}
      </div>}
      {page.key === 'bring' && <>
        {requests(true)}
        <h2>Verify on this trip</h2>
        {[...items].sort((a,b) => Number(b.check) - Number(a.check) || (a.verified ?? 0) - (b.verified ?? 0)).slice(0, 2).map(i =>
          <div className="line" key={i.id}><span className="grow">{i.name} · counted {date(i.verified)}</span><button onClick={() => open({ kind: 'count', i })}>Count</button></div>)}
        <details><summary>Take something else</summary>
          {items.filter(i => !requestFor(s, i) && !waiting(i)).map(i => <div className="line" key={i.id}>
            <span className="grow">{i.name} · {stock(i)}</span><button onClick={() => open({ kind: 'take', i })}>Take</button>
          </div>)}</details>
      </>}
      {page.key === 'shopping' && <Shopping s={s} send={send} query={query} />}
    </main>
    {modal?.kind === 'item' && <ItemForm s={s} send={send} close={close} i={i} />}
    {modal?.kind === 'access' && <Access s={s} device={device} close={close} />}
    {modal?.kind === 'request' && <Dialog title={i?.name ?? 'Errand'} close={close} submit={async data => {
      const note = value(data, 'note')
      if (r) await send({ type: 'edit', request: r.id, previous: r.version, note, amount: data.has('cancel') ? 0 : i ? Number(data.get('amount')) : 1 })
      else await send({ type: 'request', item: null, amount: 1, note })
    }}>
      {i && <NumberField name="amount" label={i.unit} initial={r?.amount} min={1} />}
      <label>{i ? 'Note' : 'What needs doing?'}<input name="note" defaultValue={r?.note} required={!i} /></label>
      <button className="primary">{r ? 'Save request' : 'Add errand'}</button>
      {r && <button name="cancel" formNoValidate>Cancel request</button>}
    </Dialog>}
    {modal?.kind === 'take' && i && <Dialog title={`Take ${i.name}`} close={close}
      submit={data => send({ type: 'take', item: i.id, amount: Number(data.get('amount')), counted: i.counted, request: r?.id ?? null })}>
      <NumberField name="amount" label={i.unit} initial={Math.min(r?.amount ?? i.usual, i.stock!)} min={1} max={i.stock!} />
      <button className="primary">Record retrieval</button>
    </Dialog>}
    {i && (modal?.kind === 'missing' || modal?.kind === 'count') && <Dialog title={i.name} close={close} submit={async data => {
      const amount = data.has('unsure') ? null : data.has('zero') ? 0 : total(data, i.options[0].size)
      if (amount === null && !data.has('unsure')) throw new Error('Enter the count, including 0 for an empty shelf.')
      await send({ type: 'count', item: i.id, previous: i.version, amount })
    }}>
      <small>{stock(i)} · Last counted {date(i.verified)}</small>
      {modal.kind === 'count' ? <><CountFields size={i.options[0].size} /><button className="primary">Save count</button></> :
        <><p>Keep the request open. Only a confirmed zero changes stock.</p><button name="zero">I counted zero</button></>}
      <button name="unsure">I’m not sure · check later</button>
    </Dialog>}
  </div>
}
createRoot(document.getElementById('root')!).render(<App />)
