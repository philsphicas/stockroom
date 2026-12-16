import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Check, ClipboardList, Minus, Pencil, Plus, RefreshCw, Search, Settings, ShoppingBasket, Undo2, Warehouse, X } from 'lucide-react'
import { available, categories, exact, plan, requestFor, substitutes, type Action, type Command, type Item, type Need, type State } from './model'
import { tracked, undecided } from './catalog'
import { Review } from './review'
import { preview, privatePreview, refreshAccess, useSync } from './sync'
import { Access, ItemForm } from './manage'
import { Approve, joinHousehold, readApproval, SignIn, useAccessDelay } from './signin'
import { Inventory, Observation, observation, packaging } from './counting'
import { PutAway, Shopping } from './shopping'
import { date, Dialog, matches, NumberField, Picture, pickup, stock, units, value } from './ui'
import './style.css'

function readInvite() {
  if (privatePreview) return ''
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
type Modal = { kind: 'item' | 'count' | 'take' | 'missing' | 'request' | 'access' | 'pending' | 'archived'; i?: Item; r?: Need } |
  { kind: 'logout'; device: string; i?: never; r?: never }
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
  if (a.type === 'import') return 'Import catalog'
  const i = s.items.find(i => i.id === a.item)
  if (a.type === 'review') return `${i?.name ?? 'Product'}: ${a.decision}`
  if (a.type === 'archive') return `${a.archived ? 'Archive' : 'Restore'} ${i?.name ?? 'item'}`
  if (!i && a.type === 'request') return `Errand: ${a.note}`
  const changed = a.type === 'count' ? i?.version !== a.previous : i?.unitRevision !== a.unitRevision
  const unit = originalUnit ?? (changed ? 'in the previous counting unit' : i?.unit ?? '')
  const kind = a.type === 'count' ? a.precision : undefined
  const amount = a.amount === null ? kind ?? 'unsure' : `${kind && kind !== 'exact' ? kind + ' ' : ''}${a.amount} ${unit}`
  return `${a.type === 'count' ? 'Count' : a.type === 'take' ? 'Take' : 'Request'} ${i?.name ?? 'item'}: ${amount}`
}
function receipt(s: State, cmd: Command) {
  const a = cmd.action
  if (a.type === 'review') return `Saved ${s.items.find(i => i.id === a.item)?.name ?? 'product'} in ${a.decision === 'catalog' ? 'Catalog only' : ['review', 'later'].includes(a.decision) ? 'Review' : 'Stockroom'}.`
  if (a.type === 'archive') return a.archived ? 'Item archived. Restore it from Archived.' : 'Item restored to shelves.'
  if (a.type === 'clear') return 'Requests cleared. Stock unchanged.'
  if (a.type === 'edit' && !a.amount) return 'Request canceled. Stock unchanged.'
  if (a.type !== 'take') return
  const i = s.items.find(i => i.id === a.item)
  if (!i) return
  const remaining = s.requests.find(r => r.id === a.request)
  const changed = s.undo.find(u => u.event === cmd.id)?.changes.some(c => c.list === 'requests')
  const result = !changed ? '' : remaining
    ? ` ${units(i, remaining.amount)} still requested.` : ' Request fulfilled.'
  return `${i.name}: took ${units(i, a.amount)}. ${stock(i)}.${result}`
}
function PasskeySetup({ stage, close, blocked }: {
  stage: 'start' | 'ready' | 'returned'; close: () => void; blocked: string
}) {
  const delay = useAccessDelay()
  return <Dialog title="Set up a passkey" close={close}>
    {stage === 'start' && <p>To show the sign-in choices, we’ll log you out of all Cloudflare Access apps. This browser stays signed in to Stockroom.</p>}
    {stage === 'returned' && <p>Stockroom can’t tell whether you saved a passkey. If Cloudflare skipped setup, try again.</p>}
    <p className="passkey-help">Before entering your email, choose <strong>Sign in with a passkey</strong>, then <strong>Don’t have a passkey? Set one up</strong>. Follow Cloudflare’s prompts and return to Stockroom.</p>
    {blocked ? <p role="alert">{blocked}</p> : stage === 'ready' ?
      <button type="button" className="primary" disabled={delay > 0} onClick={() => location.assign('/api/email?setup=1')}>
        {delay > 0 ? `Open Cloudflare in ${delay}s` : 'Open Cloudflare'}
      </button> :
      <button type="button" className="primary" onClick={() => refreshAccess(true)}>Refresh Cloudflare sign-in</button>}
    <button type="button" onClick={close}>{stage === 'returned' ? 'Done' : 'Cancel'}</button>
  </Dialog>
}
function App() {
  const { snapshot, send, queue, recent, online, cache, join, email, sync, error, setError, discard, cartSnapshot, logout } = useSync()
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
  const [view, setView] = useState('Stockroom')
  const [modal, open] = useState<Modal>()
  const [setup, setSetup] = useState<'start' | 'ready' | 'returned' | null>(() => {
    const step = new URLSearchParams(location.search).get('passkey')
    return step === 'ready' || step === 'returned' ? step : null
  })
  useEffect(() => {
    if (preview) return
    const params = new URLSearchParams(location.search)
    if (params.get('access') === 'logout' || params.get('passkey') === 'ready')
      localStorage.setItem('access-ready', String(Date.now() + 30_000))
    if (params.get('access') === 'logout' || params.has('passkey')) history.replaceState(null, '', '/')
  }, [])
  const [filter, setFilter] = useState('All items')
  const bar = useRef<HTMLInputElement>(null)
  const taking = useRef(new Set<string>())
  const requesting = useRef(new Set<string>())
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
    {snapshot.device.role === 'member' ? <Approve key={`${approval}:${snapshot.device.id}`} device={snapshot.device.id} approval={approval} close={cancelApproval} /> :
      <><p>Scan with a full member’s browser. This device can only make requests.</p><button onClick={cancelApproval}>Back</button></>}
  </main>
  if (!snapshot || join !== undefined) return <main className="welcome">
    <Warehouse size={44} /><h1>Stockroom</h1>{alert}
    {emailFailed && <p role="alert">Stockroom couldn’t verify your sign-in. Try again with a passkey or email PIN.</p>}
    {join === undefined ? <button onClick={sync}>{online ? 'Connecting…' : 'Offline · retry connection'}</button> :
      join ? <><p>Set up your first local browser. You can add fictional items or start with empty shelves.</p>
        <button className="primary" onClick={() => joinHousehold('').then(() => location.reload()).catch(report)}>Start local household</button></> :
      <SignIn name={browserName()} email={email} approval={approval} invitation={invitation}
        cancel={cancelApproval} report={report} />}
    {join === false && <small>Private tabs can lose access and unsynced changes. Use a regular tab or open Stockroom from your Home Screen.</small>}
  </main>
  const { device, state } = snapshot
  const archived = state.items.filter(i => i.archived)
  const s = { ...state, items: state.items.filter(tracked) }
  const display = device.role === 'display'
  const shelves = display || view === 'Stockroom'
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
  const items = (shelves ? s : state).items.filter(i => matches(i, query))
  const waiting = (i?: Item) => i && !available(i)
  const takeAmount = (i: Item, amount: number) => exact(i) ? Math.min(amount, i.stock!) : amount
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
                  try { await action({ type: 'take', amount: takeAmount(i, r.amount), item: i.id, request: r.id, counted: i.counted, unitRevision: i.unitRevision }) }
                  finally { taking.current.delete(r.id) }
                }}>I took {pickup(i, takeAmount(i, r.amount))}</button>
                : <button className="solid" onClick={() => action({ type: 'edit', request: r.id, previous: r.version, amount: 0, note: r.note })}>Done</button>)}
            </div>
            {!display && i && !unavailable && <small className="effect">
              {exact(i) ? `Deducts ${takeAmount(i, r.amount)} from stock and ${i.stock! >= r.amount ? 'fulfills this request.' : `leaves ${units(i, r.amount - i.stock!)} requested.`}` :
                'Record only what you took. Remaining stock may need a count.'}
            </small>}
            {!display && i && <div className="bar">
              {!unavailable && <button className="plain text" onClick={() => open({ kind: 'take', r, i })}>Quantity</button>}
              {substitutes(s, i).some(x => x !== i && available(x)) &&
                <button className="plain text" onClick={() => open({ kind: 'take', r, i })}>Use substitute</button>}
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
  const filters = ['All items', ...categories.filter(c => c !== 'Other' || !shelves || s.items.some(i => (i.category ?? 'Other') === c)),
    ...(s.items.some(x => x.unfinished) ? ['Finish later'] : []), 'Requested', 'Check count', 'Out of stock']
  const shown = items.filter(x => filter === 'All items' || filter === (x.category ?? 'Other') ||
    (filter === 'Requested' && requestFor(s, x)) || (filter === 'Finish later' && x.unfinished) ||
    (filter === 'Check count' && !exact(x)) || (filter === 'Out of stock' && x.stock === 0))
  const status = <div className="status">
    {preview ? <span>Preview · Sample data in this browser only</span> : <button className={!online || queue.length || cache === 'failed' ? 'warning' : ''} onClick={() => queue.length ? open({ kind: 'pending' }) : sync()}
      title={`Last sync ${date(snapshot.synced)} · ${queue.length ? 'View pending changes' : 'Refresh'}`}>
      <RefreshCw size={14} /><span>{online ? 'Synced' : 'Offline'} {new Date(snapshot.synced).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        <span className="sync-detail">{queue.length} pending · {cache === 'ready' ? 'Saved offline' : cache === 'failed' ? 'Cache not ready · retry' : 'Preparing offline access…'}</span></span>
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
    </div>{privatePreview && <div className="wrap preview-label">Private preview · Changes stay here</div>}</header>
    <main className={`wrap layout${shelves ? '' : ' browse'}`}>
      <section>
      {!overlay && notices}
      {small && !display && !!s.purchases.length && <button className="notice" onClick={() => show('#bring')}>Bought, not put away ({s.purchases.length})</button>}
          {!display && <div role="group" aria-label="Inventory views" className="views">
            {['Stockroom', 'Catalog', 'Review'].map(name => <button key={name} aria-pressed={view === name} onClick={() => {
              setView(name); setFilter('All items'); window.scrollTo(0, 0)
            }}>{name}{name === 'Review' && ` (${state.items.filter(undecided).length})`}</button>)}
          </div>}
          <div className="bar tools">
            <h1>{shelves ? 'On the shelves' : view}</h1>{searchBox}
            <div className="row manage-tools">
            {!display && <button aria-label="Add item" onClick={() => open({ kind: 'item' })}>+ Add item</button>}
            {!display && !preview && <button className="plain" aria-label="Household access" title="Household access" onClick={() => open({ kind: 'access' })}><Settings size={20} /></button>}
            {display && <button onClick={() => open({ kind: 'logout', device: device.id })}>Log out</button>}
            </div>
          </div>
          <div className="filters">{filters.map(f => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}
            {!display && !!archived.length && <button onClick={() => open({ kind: 'archived' })}>Archived ({archived.length})</button>}
          </div>
          {!state.items.length && !display && location.hostname === '127.0.0.1' && <section className="panel"><h2>Start your inventory</h2>
            <p>Add your first item or explore a fictional household with 30 sample items.</p>
            <button onClick={() => action({ type: 'demo', withRequests: true })}>Load sample items</button></section>}
          {!shelves ? <Review key={`${view}:${device.id}`} device={device.id} s={state} items={shown} catalog={view === 'Catalog'} edit={i => open({ kind: 'item', i })}
            send={send} revision={snapshot.revision} refresh={sync} blocked={!online || !!queue.length} /> : <>
          {!shown.length && !!state.items.length && <p>No matching items. {!display && 'Try searching Catalog.'}</p>}
          <div className="grid" id="grid">{shown.map(i => {
            const r = requestFor(s, i)
            return <article className={'tile' + (r ? ' selected' : '')} key={i.id}>
              <button className="request" onClick={async () => {
                if (r) return open({ kind: 'request', i, r })
                if (requesting.current.has(i.id)) return
                requesting.current.add(i.id)
                try { await action({ type: 'request', item: i.id, amount: i.usual, note: '', unitRevision: i.unitRevision }) }
                finally { requesting.current.delete(i.id) }
              }}>
                <Picture i={i} />
                {r && <span className="picked"><Check size={16} /></span>}
                <span className="itemName">{i.name}</span>
                {i.spec && <span className="spec">{i.spec}</span>}
                {i.group && <span className="spec">{i.group}</span>}
                <span className={`stock ${waiting(i) || i.precision === 'low' ? 'warn' : ''}`}>{stock(i)}{i.check && ' · verify'}{i.unfinished && ' · finish later'}</span>
                <span className="cta">
                  <Plus size={16} />
                  <span className="tile-label" data-reserve={`Requested: ${pickup(i, i.usual)}`}>
                    <span>{r ? `Requested: ${pickup(i, r.amount)}` : i.packaging?.pick ? `Request ${pickup(i, i.usual)}` : 'Request'}</span>
                  </span>
                </span>
              </button>
              {!display && <button className="plain edit" aria-label={`Edit ${i.name}`} onClick={() => open({ kind: 'item', i })}><Pencil size={18} /></button>}
            </article>
          })}</div></>}
      </section>
        {!small && shelves && <aside className="panel" aria-label="Requests" tabIndex={0}>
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
        <Shopping s={s} send={send} query={shopQuery} cartSnapshot={cartSnapshot} />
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
    {modal?.kind === 'access' && !display && <Access key={device.id} s={state} device={device} close={close}
      setup={snapshot.cloudflare ? () => { close(); setSetup('start') } : undefined}
      logout={() => open({ kind: 'logout', device: device.id })} />}
    {setup && !display && !preview && snapshot.cloudflare && <PasskeySetup stage={setup} close={() => {
      history.replaceState(null, '', '/')
      setSetup(null)
    }} blocked={!online ? 'Reconnect to set up a passkey.' : queue.some(row => row.device === device.id) ?
      'Sync or resolve pending changes before setting up a passkey.' : ''} />}
    {modal?.kind === 'logout' && modal.device === device.id && <Dialog title="Log out of this browser?" close={close} submit={logout}>
      <p>All Stockroom tabs in this browser will log out. Other Stockroom devices stay connected.
        {snapshot.cloudflare && ' You’ll also log out of all Cloudflare Access apps.'}</p>
      {queue.some(row => row.device === device.id) ? <p role="alert">Sync or resolve pending changes before logging out.</p> :
        !online ? <p role="alert">Reconnect to log out of this browser.</p> :
          <button className="primary">Log out</button>}
      <button type="button" onClick={close}>Cancel</button>
    </Dialog>}
    {modal?.kind === 'request' && r && <Dialog title={i?.name ?? 'Edit request'} close={close} submit={data =>
      send({ type: 'edit', request: r.id, previous: r.version, note: value(data, 'note'),
        amount: data.has('cancel') ? 0 : i ? Number(data.get('amount')) : r.amount })}>
      {i && <NumberField name="amount" label={i.unit} initial={r.amount} min={1} />}
      <label>Note<input name="note" defaultValue={r.note} required={!i} /></label>
      <button className="primary">Save request</button>
      <button name="cancel" formNoValidate>Cancel request</button>
    </Dialog>}
    {modal?.kind === 'take' && i && <Retrieval i={i} r={r} s={s} send={send} close={close} />}
    {i && (modal?.kind === 'missing' || modal?.kind === 'count') && <Dialog title={i.name} close={close} submit={async data => {
      const result = data.has('unsure') ? { amount: null } : data.has('zero') ? { amount: 0 } : observation(data, packaging(i).levels)
      await send({ type: 'count', item: i.id, previous: i.version, ...result })
    }}>
      <small>{stock(i)} · Last counted {date(i.verified)}</small>
      {modal.kind === 'count' ? <><Observation levels={packaging(i).levels} /><button className="primary">Save count</button></> :
        <><p>Keep the request open. Only a confirmed zero changes stock.</p><button name="zero">I counted zero</button></>}
      <button name="unsure" formNoValidate>I’m not sure · check later</button>
    </Dialog>}
  </div>
}
function Retrieval({ i, r, s, send, close }: { i: Item; r?: Need; s: State; send: (a: Action) => Promise<void>; close: () => void }) {
  const [choices] = useState(() => (r ? substitutes(s, i) : [i]).filter(available))
  const [source, select] = useState(choices.find(x => x.id === i.id) ?? choices[0])
  const amount = r?.amount ?? i.usual
  return <Dialog title={`Take ${i.name}`} close={close} submit={data => send({
    type: 'take', item: source.id, amount: Number(data.get('amount')), counted: source.counted, request: r?.id ?? null,
    unitRevision: source.unitRevision, substituteFor: source.id === i.id ? undefined : { item: i.id, group: i.group!, unitRevision: i.unitRevision },
  })}>
    <p>Enter what you took. This deducts it from stock{r ? ' and reduces the open request by the same amount' : ''}.</p>
    {(choices.length > 1 || source.id !== i.id) && <label>Product taken<select value={source.id}
      onChange={e => select(choices.find(x => x.id === e.target.value)!)}>
      {choices.map(x => <option key={x.id} value={x.id}>{x.name} · {stock(x)}</option>)}</select></label>}
    <NumberField key={source.id} name="amount" label={source.unit} initial={exact(source) ? Math.min(amount, source.stock!) : amount} min={1} max={exact(source) ? source.stock! : undefined} />
    <button className="primary">Record retrieval</button>
  </Dialog>
}
createRoot(document.getElementById('root')!).render(<App />)
