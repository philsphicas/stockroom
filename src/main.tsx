import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Check, ClipboardList, Pencil, Plus, RefreshCw, Search, Settings, ShoppingBasket, Undo2, Warehouse, X } from 'lucide-react'
import { requestFor, type Action, type Command, type Item, type Need, type State } from './model'
import { api, useSync } from './sync'
import { Access, CountFields, ItemForm, total } from './manage'
import { PutAway, Shopping } from './shopping'
import { date, Dialog, matches, NumberField, Picture, stock, units, value } from './ui'
import './style.css'

const compact = matchMedia('(max-width: 720px)')
function Sheet({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    const top = window.scrollY
    dialog.showModal()
    return () => {
      dialog.close()
      window.scrollTo(0, top)
    }
  }, [])
  return <dialog ref={ref} className="sheet" aria-label={title} onCancel={close}>
    <div className="row sheet-title"><h2>{title}</h2>
      <button className="icon" aria-label={`Close ${title}`} onClick={close}><X /></button>
    </div>
    {children}
  </dialog>
}
type Modal = { kind: 'item' | 'count' | 'take' | 'missing' | 'request' | 'access' | 'pending'; i?: Item; r?: Need }
  | { kind: 'clear'; requests: Need[]; i?: never; r?: never }
function describe(s: State, a: Action) {
  if (a.type === 'buy') return 'Checkout: ' + a.lines.map(l =>
    `${l.packs} × ${l.size} ${s.items.find(i => i.id === l.item)?.name ?? 'one-off'} at ${l.store}`).join(', ')
  if (a.type === 'allocate') return `Put away ${a.rows.length} purchase(s)`
  if (a.type === 'save') return `Save ${a.item.name}`
  if (a.type === 'extra') return `Buy ${a.name}`
  if (a.type === 'edit') return a.amount ? `Change request to ${a.amount} ${a.note}` : 'Cancel request'
  if (a.type === 'clear') return `Clear ${a.requests.length} requests`
  if (a.type === 'remove') return 'Remove one-off'
  if (a.type === 'undo') return 'Undo change'
  if (a.type === 'demo') return 'Load samples'
  const i = s.items.find(i => i.id === a.item)
  if (!i && a.type === 'request') return `Errand: ${a.note}`
  return `${a.type === 'count' ? 'Count' : a.type === 'take' ? 'Take' : 'Request'} ${i?.name ?? 'item'}: ${a.amount ?? 'unsure'} ${i?.unit ?? ''}`
}
function receipt(s: State, cmd: Command) {
  const a = cmd.action
  if (a.type === 'clear') return 'Requests cleared. Stock unchanged.'
  if (a.type === 'edit' && !a.amount) return 'Request canceled. Stock unchanged.'
  if (a.type !== 'take') return
  const i = s.items.find(i => i.id === a.item)
  if (!i) return
  const remaining = requestFor(s, i)
  const changed = s.undo.find(u => u.event === cmd.id)?.changes.some(c => c.list === 'requests')
  const result = !changed ? '' : remaining?.id === a.request
    ? ` ${units(i, remaining.amount)} still requested.` : ' Request fulfilled.'
  return `${i.name}: took ${units(i, a.amount)}. ${stock(i)}.${result}`
}
function App() {
  const { snapshot, send, queue, recent, online, ready, join, sync, error, setError, discard } = useSync()
  const [small, setSmall] = useState(compact.matches)
  const [sheet, setSheet] = useState(location.hash)
  const [shopQuery, searchShop] = useState('')
  const [query, search] = useState('')
  const [modal, open] = useState<Modal>()
  const [filter, setFilter] = useState('All')
  const bar = useRef<HTMLInputElement>(null)
  const close = () => open(undefined)
  function show(hash: string) {
    history.replaceState(null, '', location.pathname + location.search + hash)
    setSheet(hash)
  }
  useEffect(() => {
    const change = () => setSheet(location.hash)
    const resize = () => setSmall(compact.matches)
    function key(e: KeyboardEvent) {
      if (e.key === '/' && !document.querySelector('dialog') && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault()
        bar.current?.focus()
      }
    }
    window.addEventListener('hashchange', change)
    compact.addEventListener('change', resize)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('hashchange', change)
      window.removeEventListener('keydown', key)
      compact.removeEventListener('change', resize)
    }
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
  const shopping = !display && sheet === '#shopping'
  const showRequests = small && sheet === '#bring'
  const action = (a: Action) => send(a).catch(report)
  const undo = [...s.undo].reverse().find(u => u.device === device.id)
  const message = recent && undo?.event === recent.id && receipt(s, recent)
  const feedback = message && <div className="feedback" role="status">
    <span>{message}</span>
    <button aria-label="Undo last change" onClick={() => action({ type: 'undo', event: recent.id })}><Undo2 size={16} /> Undo</button>
  </div>
  const items = s.items.filter(i => matches(i, query))
  const waiting = (i?: Item) => i && (i.stock === null || i.stock === 0 || i.check)
  const putAway = !display && <PutAway s={s} send={send} report={report} />
  const clear = <button className="clear" disabled={!s.requests.length}
    onClick={() => open({ kind: 'clear', requests: s.requests })}>Clear requests</button>
  function requests() {
    const rows = s.requests.map(r => ({ r, i: s.items.find(i => i.id === r.item) }))
    return <>
      {small && <div className="row">{clear}</div>}
      {!shopping && putAway}
      {!rows.length && <p className="empty">Tap an item to add it to your next trip.</p>}
      {[false, true].map(unavailable => {
        const group = rows.filter(({ i }) => !!waiting(i) === unavailable)
        if (!group.length) return null
        return <section key={String(unavailable)}>
          {unavailable && <h3>Waiting for stock or a count</h3>}
          {group.map(({ i, r }) => <div className="line" role="group" aria-label={i?.name ?? r.note} key={r.id}>
            {i && <Picture i={i} />}
            <div className="grow"><strong>{i?.name ?? r.note}</strong>
              {i && <><p>{units(i, r.amount)}</p><small>{r.note}</small></>}
              {i && <small>{stock(i)}{i.check && ' · verify'}</small>}
            </div>
            <div className="request-controls">
              <button aria-label={`Edit ${i?.name ?? r.note} request`} className="icon"
                onClick={() => open({ kind: 'request', i, r })}><Pencil size={17} /></button>
              <button onClick={() => action({ type: 'edit', request: r.id, previous: r.version, amount: 0, note: r.note })}>Cancel</button>
            </div>
            {!display && <div className="actions">
              {i ? <>
                {unavailable ? <button onClick={() => open({ kind: 'count', i })}>Count</button> : <>
                  <button onClick={() => open({ kind: 'take', r, i })}>Quantity</button>
                  <button className="primary" onClick={() => action({ type: 'take', amount: Math.min(r.amount, i.stock!),
                    item: i.id, request: r.id, counted: i.counted })}>I took {units(i, Math.min(r.amount, i.stock!))}</button>
                </>}
                <button onClick={() => open({ kind: 'missing', i })}>Not found</button>
              </> : <button className="primary" onClick={() => action({ type: 'edit', request: r.id, previous: r.version, amount: 0, note: r.note })}>Done</button>}
            </div>}
            {!display && i && !unavailable && <small className="effect">
              Deducts {Math.min(r.amount, i.stock!)} from stock and {i.stock! >= r.amount ? 'fulfills this request.' : `leaves ${units(i, r.amount - i.stock!)} requested.`}
            </small>}
          </div>)}
        </section>
      })}
      {!display && <>
        <h3>Verify on this trip</h3>
        {[...s.items].sort((a,b) => Number(b.check) - Number(a.check) || (a.verified ?? 0) - (b.verified ?? 0)).slice(0, 2).map(i =>
          <div className="line" key={i.id}><span className="grow">{i.name}<small>Counted {date(i.verified)}</small></span><button onClick={() => open({ kind: 'count', i })}>Count</button></div>)}
        <details><summary>Take something else</summary>
          {s.items.filter(i => !requestFor(s, i) && !waiting(i)).map(i => <div className="line" key={i.id}>
            <span className="grow">{i.name} · {stock(i)}</span><button onClick={() => open({ kind: 'take', i })}>Take</button>
          </div>)}</details>
      </>}
    </>
  }
  const i = modal?.i, r = modal?.r
  const filters = ['All', 'Requested', 'Check count', 'Out of stock']
  const shown = items.filter(x => filter === 'All' || (filter === 'Requested' ? requestFor(s, x) :
    filter === 'Check count' ? x.check || x.stock === null : x.stock === 0))
  const status = <div className="status">
    <button className={!online || queue.length || !ready ? 'warning' : ''} onClick={() => queue.length ? open({ kind: 'pending' }) : sync()}
      title={`Last sync ${date(snapshot.synced)} · ${queue.length ? 'View pending changes' : 'Refresh'}`}>
      <RefreshCw size={14} /><span>{online ? 'Synced' : 'Offline'} {new Date(snapshot.synced).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        <span className="sync-detail">{queue.length} pending · {ready ? 'Saved offline' : 'Cache not ready'}</span></span>
    </button>
    <button aria-label="Undo" disabled={!undo} onClick={() => undo && action({ type: 'undo', event: undo.event })}><Undo2 size={18} /><span className="wide">Undo</span></button>
  </div>
  const notices = <>
      {!online && <p className="notice">Offline. You can’t see new purchases or changes from others until you reconnect.</p>}
      {alert}
      {queue.filter(q => q.error).map(q => <div className="row notice" key={q.key}>
        <span>{describe(s, q.cmd.action)} · {date(q.time)} · {q.error}</span>
        <details><summary>Review conflict</summary>
          <p>{q.cmd.action.type === 'clear' ? 'Dismiss this change and review the current requests before clearing again.' :
            'Check the latest list and correct any physical count before dismissing this change.'}</p>
          <details><summary>Original action</summary><pre>{JSON.stringify(q.cmd.action, null, 2)}</pre></details>
          <button onClick={() => discard(q.key).catch(report)}>Dismiss unsent change</button></details>
      </div>)}
  </>
  const searchBox = <label className="search"><Search size={18} /><input type="search" ref={bar} aria-label="Search" placeholder="Search items" value={query} onChange={e => {
    search(e.target.value); window.scrollTo(0, 0)
  }} /></label>
  const requestCount = <><ClipboardList size={19} /> Requests <span className="badge">{s.requests.length}</span></>
  return <div className={display ? 'display' : ''}>
    <header><div className="wrap">
      <h1 className="brand"><Warehouse /><span>Stockroom</span></h1>
      {!small && searchBox}
      {!shopping && !showRequests && status}
      {small && <button className="requests-button" aria-haspopup="dialog" onClick={() => show('#bring')}>{requestCount}</button>}
      {!display && <>
        <button className="shop-button" aria-label="Shopping" aria-haspopup="dialog" onClick={() => show('#shopping')}><ShoppingBasket size={21} /><span className="wide">Shopping</span></button>
        <button className="icon" aria-label="Household access" onClick={() => open({ kind: 'access' })}><Settings size={20} /></button>
      </>}
    </div></header>
    <main className="wrap">
      {!shopping && !showRequests && notices}
      {small && !display && !!s.purchases.length && <button className="notice" onClick={() => show('#bring')}>Bought, not put away ({s.purchases.length})</button>}
      <div className="layout">
        <div>
          <div className="tools">
            {small && searchBox}
            <div className="toolbar filters">{filters.map(f => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}</div>
            {!display && <button className="primary" onClick={() => open({ kind: 'item' })}><Plus size={18} /> Add item</button>}
          </div>
          {!s.items.length && !display && <section className="panel"><h2>Start your inventory</h2>
            <p>Add your first item or explore a fictional household with 30 sample items.</p>
            <button onClick={() => action({ type: 'demo', withRequests: true })}>Load sample items</button></section>}
          {!shown.length && !!s.items.length && <p>No matching items.</p>}
          <div className="grid">{shown.map(i => {
            const r = requestFor(s, i)
            return <article className={'tile' + (r ? ' selected' : '')} key={i.id}>
              <button className="product" onClick={() => r ? open({ kind: 'request', i, r }) :
                action({ type: 'request', item: i.id, amount: i.usual, note: '' })}>
                <Picture i={i} />
                <strong>{i.name}</strong><small>{stock(i)}{i.check && ' · verify'}</small>
                <span className="tile-action">
                  {r ? <Check size={16} /> : <Plus size={16} />}
                  <span className="tile-label" data-reserve={`Requested: ${units(i, i.usual)}`}>
                    <span>{r ? `Requested: ${units(i, r.amount)}` : `Request ${units(i, i.usual)}`}</span>
                  </span>
                </span>
              </button>
              {!display && <div className="row">
                <button onClick={() => open({ kind: 'count', i })}>Count</button>
                <button aria-label={`Edit ${i.name}`} onClick={() => open({ kind: 'item', i })}><Pencil size={16} /> Edit</button>
              </div>}
            </article>
          })}</div>
        </div>
        {!small && <aside className="panel" aria-label="Requests" tabIndex={0}>
          <div className="row request-title"><h2>{requestCount}</h2>{clear}</div>{requests()}
        </aside>}
      </div>
    </main>
    {!shopping && !showRequests && feedback}
    {(shopping || showRequests) && <Sheet title={shopping ? 'Shopping' : `Requests (${s.requests.length})`} close={() => show('')}>
      {status}{notices}
      {shopping ? <>
        {putAway}
        <label className="search"><Search size={18} /><input type="search" aria-label="Search shopping" placeholder="Search shopping" value={shopQuery} onChange={e => searchShop(e.target.value)} /></label>
        <Shopping s={s} send={send} query={shopQuery} />
      </> : <div className="request-list">{requests()}</div>}
      {feedback}
    </Sheet>}
    {modal?.kind === 'pending' && <Dialog title="Pending changes" close={close}>
      {queue.map(q => <p key={q.key}>{describe(s, q.cmd.action)} · {date(q.time)} · {q.error || 'Waiting to sync'}</p>)}
      {!queue.length && <p>All changes synced.</p>}
      <button type="button" onClick={() => { close(); void sync() }}>Refresh</button>
    </Dialog>}
    {modal?.kind === 'clear' && <Dialog title="Clear requests?" close={close} submit={() =>
      send({ type: 'clear', requests: modal.requests.map(({ id, version }) => ({ id, version })) })}>
      <p>This cancels {modal.requests.length === 1 ? 'the open request' : `all ${modal.requests.length} open requests`} for everyone. It does not change inventory, record a pickup or affect purchases.</p>
      <button type="button" onClick={close}>Keep requests</button>
      <button className="primary">Confirm clear</button>
    </Dialog>}
    {modal?.kind === 'item' && <ItemForm s={s} send={send} close={close} i={i} />}
    {modal?.kind === 'access' && <Access s={s} device={device} close={close} />}
    {modal?.kind === 'request' && r && <Dialog title={i?.name ?? 'Edit request'} close={close} submit={data =>
      send({ type: 'edit', request: r.id, previous: r.version, note: value(data, 'note'),
        amount: data.has('cancel') ? 0 : i ? Number(data.get('amount')) : r.amount })}>
      {i && <NumberField name="amount" label={i.unit} initial={r.amount} min={1} />}
      <label>Note<input name="note" defaultValue={r.note} required={!i} /></label>
      <button className="primary">Save request</button>
      <button name="cancel" formNoValidate>Cancel request</button>
    </Dialog>}
    {modal?.kind === 'take' && i && <Dialog title={`Take ${i.name}`} close={close}
      submit={data => send({ type: 'take', item: i.id, amount: Number(data.get('amount')), counted: i.counted, request: r?.id ?? null })}>
      <p>Enter what you took. This deducts it from stock{r ? ' and reduces the open request by the same amount' : ''}.</p>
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
