import { useEffect, useState } from 'react'
import { QRCodeCanvas } from 'qrcode.react'
import { api, ApiError } from './sync'

type Pair = { approval: string; expires: number }

export function readApproval() {
  const hash = location.hash
  if (!hash.startsWith('#approve=') && hash !== '#signed-in' && hash !== '#email-failed') return ''
  history.replaceState(null, '', location.pathname)
  const pending = sessionStorage.getItem('approval') ?? ''
  sessionStorage.removeItem('approval')
  return hash.startsWith('#approve=') ? hash.slice(9) : pending
}

export function AdminSignIn({ name, approval, device }: { name: string; approval?: string; device?: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const reset = () => setBusy(false)
    window.addEventListener('pageshow', reset)
    return () => window.removeEventListener('pageshow', reset)
  }, [])
  return <>
    {error && <p role="alert">{error}</p>}
    <button type="button" className={approval ? 'primary' : 'plain text admin-link'} disabled={busy} onClick={async () => {
      setBusy(true)
      try {
        await navigator.locks.request('stockroom-pair', async () => {
          await api('email-start', { name }, device)
          if (approval) sessionStorage.setItem('approval', approval)
          else sessionStorage.removeItem('approval')
          location.assign('/api/email')
        })
      } catch (e) {
        setError(String(e))
        setBusy(false)
      }
    }}>Admin sign-in</button>
  </>
}

function MatchCode({ approval }: { approval: string }) {
  return <strong className="match-code">{approval.slice(0, 6).toUpperCase()}</strong>
}

export function Approve({ approval, device, close }: { approval: string; device: string; close: () => void }) {
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (approved) return <><p role="status">Approved. Stockroom will open on the other device.</p>
    <button onClick={close}>Done</button></>
  return <form onSubmit={async e => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    const name = new FormData(e.currentTarget).get('name')
    try {
      await api('pair/approve', { approval, name }, device)
      setApproved(true)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }}>
    <h1>Approve this device?</h1>
    <p>Check that this code matches the one on the device you’re setting up.</p>
    <MatchCode approval={approval} />
    <label>Device name<input name="name" required maxLength={60} autoComplete="off" placeholder="Kitchen" /></label>
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} className="primary">Approve</button>
    <button disabled={busy} type="button" onClick={close}>Cancel</button>
  </form>
}

export function Setup({ name, email }: { name: string; email: boolean }) {
  const [pair, setPair] = useState<Pair>()
  const [message, setMessage] = useState('')
  useEffect(() => {
    let stopped = false
    let running = false
    let timer: ReturnType<typeof setTimeout>
    let expiry: ReturnType<typeof setTimeout>
    async function poll() {
      if (stopped || running || document.hidden) return
      running = true
      let delay = 2500
      try {
        // Tabs share a claim cookie, so they must also share one pending QR.
        await navigator.locks.request('stockroom-pair', async () => {
          if (stopped) return
          let next: Pair | null = JSON.parse(localStorage.getItem('pair') ?? 'null')
          if (!next || next.expires <= Date.now()) {
            const started = Date.now()
            const { approval, lifetime } = await api<{ approval: string; lifetime: number }>('pair/start', {})
            next = { approval, expires: started + lifetime }
            localStorage.setItem('pair', JSON.stringify(next))
          } else {
            const result = await api<{ joined: boolean }>('pair/claim', { approval: next.approval })
            if (result.joined) {
              localStorage.removeItem('pair')
              return location.reload()
            }
          }
          if (stopped || next.expires <= Date.now()) return
          setMessage('')
          setPair(next)
          clearTimeout(expiry)
          expiry = setTimeout(() => { setPair(undefined); void poll() }, next.expires - Date.now())
        })
      } catch (e) {
        if (stopped) return
        if (e instanceof ApiError && e.status === 409) return location.reload()
        if (e instanceof ApiError && e.status === 410) {
          localStorage.removeItem('pair')
          setPair(undefined)
          delay = 0
        } else {
          setMessage(e instanceof ApiError ? e.message : 'Waiting for a connection. Retrying…')
          delay = 10000
        }
      } finally {
        running = false
        clearTimeout(timer)
        if (!stopped) timer = setTimeout(poll, delay)
      }
    }
    function resume() {
      setPair(p => p && p.expires > Date.now() ? p : undefined)
      void poll()
    }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('pageshow', resume)
    window.addEventListener('online', resume)
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
      clearTimeout(expiry)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('pageshow', resume)
      window.removeEventListener('online', resume)
    }
  }, [])
  return <section className="pair">
    <h1>Set up this device</h1>
    {pair ? <>
      <QRCodeCanvas value={`${location.origin}/#approve=${pair.approval}`} size={245} minVersion={6} level="M" marginSize={4} aria-label="Device setup QR code" />
      <MatchCode approval={pair.approval} />
    </> : !message && <p role="status">Getting a new code…</p>}
    {message && <p role="status">{message}</p>}
    {email && <AdminSignIn name={name} />}
  </section>
}
