import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Check, ClipboardList, Minus, Pencil, Plus, RefreshCw, Search, Settings, ShoppingBasket, Undo2, Warehouse, X } from 'lucide-react'
import { categories, plan, requestFor, type Action, type Command, type Item, type Need, type State } from './model'
import { api, preview, useSync } from './sync'
import { Access, ItemForm } from './manage'
import { Approve, readApproval, SignIn } from './signin'
import { CountFields, formTotal, Inventory, packaging } from './counting'
import { PutAway, Shopping } from './shopping'
import { date, Dialog, matches, NumberField, Picture, pickup, stock, units, value } from './ui'
import './style.css'

function readInvite() {
  if (!location.hash.startsWith('#join=')) return ''
  const code = location.hash.slice(6)
  history.replaceState(null, '', location.pathname)
  return code
}
function browserName() {
  const ua = navigator.userAgent
  const platform = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad'
    : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  const browser = matchMedia('(display-mode: standalone)').matches ? 'Stockroom app'
    : /Edg(?:e|A|iOS)?\//.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Web browser'
  return platform ? `${browser} on ${platform}` : browser
}
const compact = matchMedia('(max-width: 1000px)')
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
    <div className="bar dialogHead"><h2>{title}</h2>
      <button className="plain" aria-label={`Close ${title}`} onClick={close}><X /></button>
    </div>
    <div className="pad">{children}</div>
  </dialog>
}
type Modal = { kind: 'item' | 'count' | 'take' | 'missing' | 'request' | 'access' | 'pending' | 'archived'; i?: Item; r?: Need }
  | { kind: 'clear'; requests: Need[]; i?: never; r?: never }
function describe(s: State, a: Action, originalUnit?: string) {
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
  if (a.type === 'archive') return `${a.archived ? 'Archive' : 'Restore'} ${i?.name ?? 'item'}`
  if (!i && a.type === 'request') return `Errand: ${a.note}`
  const changed = a.type === 'count' ? i?.version !== a.previous : i?.unitRevision !== a.unitRevision
  const unit = originalUnit ?? (changed ? 'in the previous counting unit' : i?.unit ?? '')
  return `${a.type === 'count' ? 'Count' : a.type === 'take' ? 'Take' : 'Request'} ${i?.name ?? 'item'}: ${a.amount ?? 'unsure'} ${unit}`
}
function receipt(s: State, cmd: Command) {
  const a = cmd.action
  if (a.type === 'archive') return a.archived ? 'Item archived. Restore it from Archived.' : 'Item restored to shelves.'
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
  const { snapshot, send, queue, recent, online, ready, join, email, sync, error, setError, discard } = useSync()
  const [small, setSmall] = useState(compact.matches)
  const [invitation, setInvitation] = useState(readInvite)
  const [emailFailed] = useState(location.hash === '#email-failed')
  const [approval, setApproval] = useState(readApproval)
  function cancelApproval() {
    sessionStorage.removeItem('approval')
    setApproval('')
  }
  useEffect(() => {
    if (snapshot && !preview) sessionStorage.removeItem('pair')
  }, [snapshot?.device.id])
  const [sheet, setSheet] = useState(location.hash)
  const [shopQuery, searchShop] = useState('')
  const [query, search] = useState('')
  const [modal, open] = useState<Modal>()
  const [filter, setFilter] = useState('All items')
  const bar = useRef<HTMLInputElement>(null)
  const taking = useRef(new Set<string>())
  const close = () => open(undefined)
  function show(hash: string) {
    history.replaceState(null, '', location.pathname + location.search + hash)
    setSheet(hash)
  }
  useEffect(() => {
    const change = () => {
      if (location.hash.startsWith('#join=')) setInvitation(readInvite())
      if (location.hash.startsWith('#approve=')) setApproval(readApproval())
      setSheet(location.hash)
    }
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
  if (!preview && approval && snapshot && join === undefined) return <main className="welcome">
    <Warehouse size={44} /><h1>Stockroom</h1>{alert}
    {snapshot.device.role === 'member' ? <Approve key={approval} approval={approval} close={cancelApproval} /> :
      <><p>Scan with a full member’s browser. This device can only make requests.</p><button onClick={cancelApproval}>Back</button></>}
  </main>
  if (!snapshot || join !== undefined) return <main className="welcome">
    <Warehouse size={44} /><h1>Stockroom</h1>{alert}
    {emailFailed && <p role="alert">Email sign-in could not be verified. Please try again.</p>}
    {join === undefined ? <button onClick={sync}>{online ? 'Connecting…' : 'Offline · retry connection'}</button> :
      join ? <><p>Set up your first local browser. You can add fictional items or start with empty shelves.</p>
        <button className="primary" onClick={() => api('join', { code: '' }).then(() => location.reload()).catch(report)}>Start local household</button></> :
      <SignIn name={browserName()} email={email} approval={approval} invitation={invitation}
        cancel={cancelApproval} report={report} />}
    {join === false && <small>Private tabs can lose access and unsynced changes. Use a regular tab or open Stockroom from your Home Screen.</small>}
  </main>
  const { device, state } = snapshot
  const archived = state.items.filter(i => i.archived)
  const s = { ...state, items: state.items.filter(i => !i.archived) }
  const display = device.role === 'display'
  const shopping = !display && sheet === '#shopping'
  const counting = !display && sheet === '#count'
  const showRequests = small && sheet === '#bring'
  const overlay = shopping || counting || showRequests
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
      <div className="tripHead"><div className="bar"><h2>Next pickup</h2><ShoppingBasket size={28} /></div>
        <p>Tap a picture to request an item. Stock changes only when you bring it home.</p></div>
      {!shopping && putAway}
      {!rows.length && <div className="empty"><h3>No requests yet</h3><p>Choose an item from the shelves to start your pickup.</p></div>}
      {[false, true].map(unavailable => {
        const group = rows.filter(({ i }) => !!waiting(i) === unavailable)
        if (!group.length) return null
        return <section key={String(unavailable)}>
          {unavailable && <h3>Waiting for stock or a count</h3>}
          {group.map(({ i, r }) => <div className="entry" role="group" aria-label={i?.name ?? r.note} key={r.id}>
            <div className="bar">
            {i && <Picture i={i} />}
            <div className="grow"><h3>{i?.name ?? r.note}</h3>
              {i && <>{i.packaging?.pick ? <p>{units(i, r.amount)} requested</p> : null}<small>{r.note}</small></>}
              {i && <small>{stock(i)}{i.check && ' · verify'}</small>}
            </div>
            <button className="plain" onClick={() => action({ type: 'edit', request: r.id, previous: r.version, amount: 0, note: r.note })}>Cancel</button>
            </div>
            <div className="bar actions">
              <div className="step">
                {i && <button aria-label={`Request fewer ${i.name}`} onClick={() => action({ type: 'edit', request: r.id, previous: r.version, amount: Math.max(0, r.amount - i.usual), note: r.note })}><Minus size={16} /></button>}
                <button aria-label={`Edit ${i?.name ?? r.note} request`} onClick={() => open({ kind: 'request', i, r })}>{i ? pickup(i,r.amount) : 'Edit'}</button>
                {i && <button aria-label={`Request more ${i.name}`} onClick={() => action({ type: 'edit', request: r.id, previous: r.version, amount: r.amount + i.usual, note: r.note })}><Plus size={16} /></button>}
              </div>
              {!display && (i ? unavailable ? <button onClick={() => open({ kind: 'count', i })}>Set count</button> :
                <button className="solid" onClick={async () => {
                  if (taking.current.has(r.id)) return
                  taking.current.add(r.id)
                  try { await action({ type: 'take', amount: Math.min(r.amount, i.stock!), item: i.id, request: r.id, counted: i.counted, unitRevision: i.unitRevision }) }
                  finally { taking.current.delete(r.id) }
                }}>I took {pickup(i, Math.min(r.amount, i.stock!))}</button>
                : <button className="solid" onClick={() => action({ type: 'edit', request: r.id, previous: r.version, amount: 0, note: r.note })}>Done</button>)}
            </div>
            {!display && i && !unavailable && <small className="effect">
              Deducts {Math.min(r.amount, i.stock!)} from stock and {i.stock! >= r.amount ? 'fulfills this request.' : `leaves ${units(i, r.amount - i.stock!)} requested.`}
            </small>}
            {!display && i && <div className="bar">
              {!unavailable && <button className="plain text" onClick={() => open({ kind: 'take', r, i })}>Quantity</button>}
              <button className="plain text" onClick={() => open({ kind: 'missing', i })}>Not found</button>
            </div>}
          </div>)}
        </section>
      })}
      {!!rows.length && <div className="bar foot"><span>{rows.length} requested</span>{clear}</div>}
      {!display && <div className="pad">
        <h3>Verify on this trip</h3>
        {[...s.items].sort((a,b) => Number(b.check) - Number(a.check) || (a.verified ?? 0) - (b.verified ?? 0)).slice(0, 2).map(i =>
          <div className="line" key={i.id}><span className="grow">{i.name}<small>{i.verified ? `Counted ${date(i.verified)}` : 'Never counted'}</small></span><button onClick={() => open({ kind: 'count', i })}>Count</button></div>)}
        <details><summary>Take something else</summary>
          {s.items.filter(i => !requestFor(s, i) && !waiting(i)).map(i => <div className="line" key={i.id}>
            <span className="grow">{i.name} · {stock(i)}</span><button onClick={() => open({ kind: 'take', i })}>Take</button>
          </div>)}</details>
      </div>}
    </>
  }
  const i = modal?.i, r = modal?.r
  const filters = ['All items', ...categories.filter(c => c !== 'Other' || s.items.some(i => (i.category ?? 'Other') === c)),
    ...(s.items.some(x => x.unfinished) ? ['Finish later'] : []), 'Requested', 'Check count', 'Out of stock']
  const shown = items.filter(x => filter === 'All items' || filter === (x.category ?? 'Other') ||
    (filter === 'Requested' && requestFor(s, x)) || (filter === 'Finish later' && x.unfinished) ||
    (filter === 'Check count' && (x.check || x.stock === null)) || (filter === 'Out of stock' && x.stock === 0))
  const status = <div className="status">
    {preview ? <span>Preview · Sample data in this browser only</span> : <button className={!online || queue.length || !ready ? 'warning' : ''} onClick={() => queue.length ? open({ kind: 'pending' }) : sync()}
      title={`Last sync ${date(snapshot.synced)} · ${queue.length ? 'View pending changes' : 'Refresh'}`}>
      <RefreshCw size={14} /><span>{online ? 'Synced' : 'Offline'} {new Date(snapshot.synced).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        <span className="sync-detail">{queue.length} pending · {ready ? 'Saved offline' : 'Cache not ready'}</span></span>
    </button>}
    <button aria-label="Undo" disabled={!undo} onClick={() => undo && action({ type: 'undo', event: undo.event })}><Undo2 size={18} /><span className="wide">Undo</span></button>
  </div>
  const notices = <>
      {!online && !counting && <p className="notice">Offline. You can’t see new purchases or changes from others until you reconnect.</p>}
      {alert}
      {queue.filter(q => q.error).map(q => <div className="row notice" key={q.key}>
        <span>{describe(state, q.cmd.action, q.unit)} · {date(q.time)} · {q.error}</span>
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
  const shopCount = s.items.filter(i => plan(s,i).packs > 0).length + s.extras.length
  return <div className={display ? 'display' : ''}>
    <header><div className="wrap bar">
      <div className="brand"><svg viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinejoin="round" strokeLinecap="round"><path d="M6 22V9h12v13m-6-13V5h8v4m4 12V8h9l3 13m-6-13V4m6 17 3-9h5l-2 10M3 21h42v7l-3 1-2 13H8L6 29l-3-1z" fill="#fff8db"/><path d="M3 28h42M15 33v4m9-4v4m9-4v4"/></svg>Stockroom</div>
      <div className="row">
        {!display && <button className="count-button" aria-label="Initial inventory" onClick={() => show('#count')}><ClipboardList size={19} /><span className="wide">Initial inventory</span><span className="short">Count</span></button>}
        {small && <button aria-haspopup="dialog" onClick={() => show('#bring')}>Requests {s.requests.length}</button>}
        {!display && <button className="solid" aria-label="Shopping" aria-haspopup="dialog" onClick={() => show('#shopping')}>
          <ShoppingBasket className="wide" size={21} /><span>Shop<span className="wide">ping list</span></span><span className="badge">{shopCount}</span></button>}
      </div>
    </div></header>
    <main className="wrap layout">
      <section>
      {!overlay && notices}
      {small && !display && !!s.purchases.length && <button className="notice" onClick={() => show('#bring')}>Bought, not put away ({s.purchases.length})</button>}
          <div className="bar tools">
            <h1>On the shelves</h1>{searchBox}
            {!display && <button aria-label="Add item" onClick={() => open({ kind: 'item' })}>+ Add item</button>}
            {!display && !preview && <button className="plain" aria-label="Household access" title="Household access" onClick={() => open({ kind: 'access' })}><Settings size={20} /></button>}
          </div>
          <div className="filters">{filters.map(f => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}
            {!display && !!archived.length && <button onClick={() => open({ kind: 'archived' })}>Archived ({archived.length})</button>}
          </div>
          {!state.items.length && !display && location.hostname === '127.0.0.1' && <section className="panel"><h2>Start your inventory</h2>
            <p>Add your first item or explore a fictional household with 30 sample items.</p>
            <button onClick={() => action({ type: 'demo', withRequests: true })}>Load sample items</button></section>}
          {!shown.length && !!s.items.length && <p>No matching items.</p>}
          <div className="grid" id="grid">{shown.map(i => {
            const r = requestFor(s, i)
            return <article className={'tile' + (r ? ' selected' : '')} key={i.id}>
              <button className="request" onClick={() => r ? open({ kind: 'request', i, r }) :
                action({ type: 'request', item: i.id, amount: i.usual, note: '', unitRevision: i.unitRevision })}>
                <Picture i={i} />
                {r && <span className="picked"><Check size={16} /></span>}
                <span className="itemName">{i.name}</span>
                {i.spec && <span className="spec">{i.spec}</span>}
                <span className={`stock ${!i.stock || i.check ? 'warn' : ''}`}>{stock(i)}{i.check && ' · verify'}{i.unfinished && ' · finish later'}</span>
                <span className="cta">
                  <Plus size={16} />
                  <span className="tile-label" data-reserve={`Requested: ${pickup(i, i.usual)}`}>
                    <span>{r ? `Requested: ${pickup(i, r.amount)}` : i.packaging?.pick ? `Request ${pickup(i, i.usual)}` : 'Request'}</span>
                  </span>
                </span>
              </button>
              {!display && <button className="plain edit" aria-label={`Edit ${i.name}`} onClick={() => open({ kind: 'item', i })}><Pencil size={18} /></button>}
            </article>
          })}</div>
      </section>
        {!small && <aside className="panel" aria-label="Requests" tabIndex={0}>
          {requests()}
        </aside>}
    </main>
    {!overlay && <div className="sync-bar">{status}</div>}
    {!overlay && feedback}
    {overlay && <Sheet title={shopping ? 'Shopping' : counting ? 'Initial inventory' : `Requests (${s.requests.length})`} close={() => show('')}>
      {counting && !online ? <details className="offline-count">
        <summary>Offline · {queue.length ? `${queue.length} ${queue.every(q => q.cmd.action.type === 'count') ? 'count' : 'change'}${queue.length === 1 ? '' : 's'} saved on this device` : 'Working on this device'} · Syncs when online</summary>
        <p>Last sync {date(snapshot.synced)}. Other people’s changes won’t appear until you reconnect.</p>
        {status}
      </details> : status}{notices}
      {counting ? <Inventory s={s} send={send} close={() => show('')} /> : shopping ? <>
        {putAway}
        <label className="search"><Search size={18} /><input type="search" aria-label="Search shopping" placeholder="Search shopping" value={shopQuery} onChange={e => searchShop(e.target.value)} /></label>
        <Shopping s={s} send={send} query={shopQuery} />
      </> : <div className="request-list">{requests()}</div>}
      {feedback}
    </Sheet>}
    {modal?.kind === 'pending' && <Dialog title="Pending changes" close={close}>
      {queue.map(q => <p key={q.key}>{describe(state, q.cmd.action, q.unit)} · {date(q.time)} · {q.error || 'Waiting to sync'}</p>)}
      {!queue.length && <p>All changes synced.</p>}
      <button type="button" onClick={() => { close(); void sync() }}>Refresh</button>
    </Dialog>}
    {modal?.kind === 'clear' && <Dialog title="Clear requests?" close={close} submit={() =>
      send({ type: 'clear', requests: modal.requests.map(({ id, version }) => ({ id, version })) })}>
      <p>This cancels {modal.requests.length === 1 ? 'the open request' : `all ${modal.requests.length} open requests`} for everyone. It does not change inventory, record a pickup or affect purchases.</p>
      <button type="button" onClick={close}>Keep requests</button>
      <button className="primary">Confirm clear</button>
    </Dialog>}
    {modal?.kind === 'archived' && <Dialog title="Archived items" close={close} submit={async data => {
      const item = archived.find(i => i.id === data.get('restore'))
      if (!item) throw new Error('This item is no longer archived.')
      await send({ type: 'archive', item: item.id, previous: item.version, archived: false })
      search('')
      setFilter('All items')
    }}>
      {!archived.length && <p>No archived items.</p>}
      {archived.map(i => <div className="line" key={i.id}>
        <span>{i.name}<small>{i.costco && `Costco #${i.costco} · `}{stock(i)}</small></span>
        <button name="restore" value={i.id}>Restore</button>
      </div>)}
    </Dialog>}
    {modal?.kind === 'item' && <ItemForm s={state} send={send} close={close} i={i} pending={!!queue.length} count={() => open({ kind: 'count', i })} />}
    {modal?.kind === 'access' && <Access s={state} device={device} close={close} />}
    {modal?.kind === 'request' && r && <Dialog title={i?.name ?? 'Edit request'} close={close} submit={data =>
      send({ type: 'edit', request: r.id, previous: r.version, note: value(data, 'note'),
        amount: data.has('cancel') ? 0 : i ? Number(data.get('amount')) : r.amount })}>
      {i && <NumberField name="amount" label={i.unit} initial={r.amount} min={1} />}
      <label>Note<input name="note" defaultValue={r.note} required={!i} /></label>
      <button className="primary">Save request</button>
      <button name="cancel" formNoValidate>Cancel request</button>
    </Dialog>}
    {modal?.kind === 'take' && i && <Dialog title={`Take ${i.name}`} close={close}
      submit={data => send({ type: 'take', item: i.id, amount: Number(data.get('amount')), counted: i.counted, request: r?.id ?? null, unitRevision: i.unitRevision })}>
      <p>Enter what you took. This deducts it from stock{r ? ' and reduces the open request by the same amount' : ''}.</p>
      <NumberField name="amount" label={i.unit} initial={Math.min(r?.amount ?? i.usual, i.stock!)} min={1} max={i.stock!} />
      <button className="primary">Record retrieval</button>
    </Dialog>}
    {i && (modal?.kind === 'missing' || modal?.kind === 'count') && <Dialog title={i.name} close={close} submit={async data => {
      const amount = data.has('unsure') ? null : data.has('zero') ? 0 : formTotal(data, packaging(i).levels)
      if (amount === null && !data.has('unsure')) throw new Error('Enter the count, including 0 for an empty shelf.')
      await send({ type: 'count', item: i.id, previous: i.version, amount })
    }}>
      <small>{stock(i)} · Last counted {date(i.verified)}</small>
      {modal.kind === 'count' ? <><CountFields levels={packaging(i).levels} /><button className="primary">Save count</button></> :
        <><p>Keep the request open. Only a confirmed zero changes stock.</p><button name="zero">I counted zero</button></>}
      <button name="unsure">I’m not sure · check later</button>
    </Dialog>}
  </div>
}
createRoot(document.getElementById('root')!).render(<App />)
