import { useEffect, useState } from 'react'
import { QRCodeCanvas } from 'qrcode.react'
import { api, ApiError, privatePreview } from './sync'

type Pair = { approval: string; expires: number }

export function useAccessDelay() {
  const remaining = () => Math.max(0, Math.ceil((Number(localStorage.getItem('access-ready')) - Date.now()) / 1000))
  const [seconds, setSeconds] = useState(remaining)
  useEffect(() => {
    const tick = () => setSeconds(remaining())
    window.addEventListener('storage', tick)
    const timer = seconds ? setInterval(tick, 1000) : undefined
    return () => { clearInterval(timer); window.removeEventListener('storage', tick) }
  }, [!!seconds])
  return seconds
}

export async function joinHousehold(code: string, name?: string) {
  const { joined } = await api<{ joined: boolean }>('join/start', { code })
  if (joined) return
  try { await api('join', { code, name }) }
  catch (error) {
    if (error instanceof ApiError) throw error
    // A lost response may follow a committed enrollment. Check before asking for another invitation.
    try { await api('state') }
    catch { throw new Error('Reconnect and reload to check whether you joined before trying again.') }
  }
}

export function readApproval() {
  if (privatePreview) return ''
  const hash = location.hash
  if (!hash.startsWith('#approve=') && hash !== '#signed-in' && hash !== '#email-failed') return ''
  history.replaceState(null, '', location.pathname)
  if (hash.startsWith('#approve=')) return hash.slice(9)
  const pending = sessionStorage.getItem('approval') ?? ''
  if (hash === '#signed-in') sessionStorage.removeItem('approval')
  return pending
}

function matchCode(approval: string) {
  return <strong className="match-code">{approval.slice(0, 6).toUpperCase()}</strong>
}

export function Approve({ approval, device, close }: { approval: string; device: string; close: () => void }) {
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  async function approve(role: 'display' | 'member') {
    setBusy(true)
    try {
      await api('pair/approve', { approval, role }, device)
      setStatus('Approved. The other device will sign in automatically.')
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e))
    }
  }
  return <>
    <h2>Sign in another device?</h2>
    {status ? <p role="status">{status}</p> : <>
      <p>Only approve a device you can see. Check that it shows this same code:</p>
      {matchCode(approval)}
      <p>For HomeView, choose Requests only. Full access also allows stock changes, shopping and managing other devices.</p>
      <button className="primary" disabled={busy} onClick={() => approve('display')}>Approve Requests only</button>
      <button disabled={busy} onClick={() => approve('member')}>Approve Full access</button>
    </>}
    <button disabled={busy && !status} onClick={close}>{status ? 'Done' : 'Cancel'}</button>
  </>
}

function Waiting({ pair, close }: { pair: Pair; close: () => void }) {
  const [message, setMessage] = useState('')
  const [ended, setEnded] = useState(false)
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      if (stopped) return
      try {
        const result = await api<{ joined: boolean }>('pair/claim', { approval: pair.approval })
        if (result.joined) {
          sessionStorage.removeItem('pair')
          return location.reload()
        }
        setMessage('')
      } catch (e) {
        if (e instanceof ApiError && e.status === 410) {
          sessionStorage.removeItem('pair')
          return setEnded(true)
        }
        if (e instanceof ApiError && e.status === 409) return location.reload()
        setMessage('Waiting for a connection. Retrying…')
      }
      if (!stopped) timer = setTimeout(poll, 2500)
    }
    void poll()
    return () => { stopped = true; clearTimeout(timer) }
  }, [pair])
  async function cancel() {
    try {
      await api('pair/cancel', { approval: pair.approval })
      sessionStorage.removeItem('pair')
      close()
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        sessionStorage.removeItem('pair')
        return location.reload()
      }
      setMessage('Could not cancel. Reconnect and try again or wait for the code to expire.')
    }
  }
  if (ended) return <><p>This code has expired or was already used.</p><button onClick={close}>Start again</button></>
  return <div className="pair">
    <h2>Stockroom device approval</h2>
    <p>Ask a full member to scan this code with their phone camera, compare the codes and choose the access level for this device.</p>
    <QRCodeCanvas value={`${location.origin}/#approve=${pair.approval}`} size={245} minVersion={6} level="M" marginSize={4} aria-label="Device sign-in QR code" />
    {matchCode(pair.approval)}
    <p role="status">{message || `Waiting for approval until ${new Date(pair.expires).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`}</p>
    <button onClick={cancel}>Cancel</button>
  </div>
}

export function SignIn({ name, email, approval, cancel, report, invitation }: {
  name: string; email: boolean; approval: string; cancel: () => void; report: (e: unknown) => void; invitation: string
}) {
  const [pair, setPair] = useState<Pair | null>(() => privatePreview || invitation ? null : JSON.parse(sessionStorage.getItem('pair') ?? 'null'))
  const delay = useAccessDelay()
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const resume = () => setBusy(false)
    window.addEventListener('pageshow', resume)
    return () => window.removeEventListener('pageshow', resume)
  }, [])
  function saveApproval() {
    if (approval) sessionStorage.setItem('approval', approval)
    else sessionStorage.removeItem('approval')
  }
  async function start(useAccess: boolean) {
    setBusy(true)
    try {
      if (useAccess) {
        await api('email-start', { name })
        saveApproval()
        location.assign('/api/email')
      } else {
        const next = await api<Pair>('pair/start', { name })
        sessionStorage.setItem('pair', JSON.stringify(next))
        setPair(next)
        setBusy(false)
      }
    } catch (e) {
      report(e)
      setBusy(false)
    }
  }
  if (pair && !approval) return <Waiting pair={pair} close={() => setPair(null)} />
  return <>
    {privatePreview && <p><strong>Private preview.</strong> Changes here won’t affect your household inventory.</p>}
    {privatePreview && !email && <p>Sign-in isn’t available yet. Reload once the preview is ready.</p>}
    {approval && <p>Sign in as a full member to review this device. Signing in alone does not approve it.</p>}
    {email && <>
      {!approval && !privatePreview && <p>Signing in gives this browser <strong>full household access</strong>. If offered, choose a nearby phone in the passkey prompt.</p>}
      {delay > 0 && <p>Cloudflare is signing out. Sign in again in {delay} seconds.</p>}
      <button className={invitation ? '' : 'primary'} disabled={busy || delay > 0} onClick={() => start(true)}>Sign in with passkey or email</button>
    </>}
    {!privatePreview && (approval ? <button onClick={cancel}>Cancel</button> : <>
      <p>For a <strong>requests-only display</strong> or a browser that can’t sign in, ask a full member to approve this device in Stockroom.</p>
      <button disabled={busy} onClick={() => start(false)}>Show Stockroom approval QR code</button>
    </>)}
    {!privatePreview && <details open={!!invitation || !email}>
      <summary>Have an invitation code?</summary>
      <form onSubmit={async e => {
        e.preventDefault()
        const code = String(new FormData(e.currentTarget).get('code')).trim()
        setBusy(true)
        try {
          await joinHousehold(code, name)
          saveApproval()
          if (approval) history.replaceState(null, '', '/#signed-in')
          location.reload()
        } catch (e) {
          report(e)
          setBusy(false)
        }
      }}>
        <label>One-time invitation code<input key={invitation} name="code" required autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} defaultValue={invitation} /></label>
        <button disabled={busy} className={invitation ? 'primary' : ''}>Join household</button>
      </form>
    </details>}
  </>
}
