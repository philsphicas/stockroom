import { z } from 'zod'

const id = z.string().uuid()
const text = z.string().trim().min(1).max(100)
const note = z.string().trim().max(400)
const count = z.number().int().min(0).max(1_000_000)
const qty = count.min(1)
const option = z.object({ store: text, size: qty })
const level = z.object({ name: text.max(32), per: qty })
export type Level = z.infer<typeof level>
export function factor(levels: Level[], index: number) {
  return levels.slice(0, index + 1).reduce((n, l) => n * l.per, 1)
}
export function totalUnits(levels: Level[], amounts: string[]) {
  if (!amounts.some(a => a.trim())) return null
  const values = amounts.map(Number)
  if (values.length !== levels.length || values.some(n => !Number.isSafeInteger(n) || n < 0))
    throw new Error('Enter whole, nonnegative counts.')
  const total = values.reduce((sum, n, j) => sum + n * factor(levels, j), 0)
  if (total > 1_000_000) throw new Error('Count exceeds 1,000,000 units.')
  return total
}
export const categories = ['Pantry', 'Refrigerator', 'Freezer', 'Drinks', 'Household', 'Personal care', 'Other'] as const
const item = z.object({
  id, name: text, unit: text, aliases: note, photo: id.nullable(),
  category: z.enum(categories).optional(), spec: note.optional(), unfinished: z.boolean().optional(),
  packaging: z.object({ levels: z.array(level).min(1).max(10), pick: count, buy: count }).optional(),
  upc: z.string().regex(/^(?:\d{8}|\d{12,14})?$/), costco: z.string().regex(/^\d{0,30}$/),
  outer: z.boolean(), url: z.union([z.literal(''), z.string().url().max(500).regex(/^https:\/\//)]),
  usual: qty, threshold: count.nullable(), target: qty.nullable(), options: z.array(option).min(1).max(10),
}).refine(i => i.threshold === null ? i.target === null : i.target !== null && i.target > i.threshold,
  'Enter both stocking levels or neither. Target must exceed reorder point.')
  .refine(i => {
    if (!i.packaging) return true
    const { levels, pick, buy } = i.packaging
    return levels[0].name === i.unit && levels[0].per === 1 && pick < levels.length && buy < levels.length &&
      new Set(levels.map(l => l.name.toLowerCase())).size === levels.length &&
      factor(levels, levels.length - 1) <= 1_000_000 && i.usual % factor(levels, pick) === 0 &&
      i.options[0].size === factor(levels, buy)
  }, 'Check unit names, sizes and default packages.')
  .refine(i => new Set(i.options.map(o => o.store.toLowerCase())).size === i.options.length, 'Duplicate store')
const allocation = z.object({ purchase: id, counted: id.nullable(), direct: count, other: count, request: id.nullable() })
const line = z.object({ item: id.nullable(), extra: id.nullable(), store: text, size: qty, packs: qty, unitRevision: id.optional() })
export const command = z.object({
  id, action: z.discriminatedUnion('type', [
    z.object({ type: z.literal('save'), item, previous: id.nullable(), initial: count.nullable(), keepUnits: z.literal(true).optional() }),
    z.object({ type: z.literal('archive'), item: id, previous: id, archived: z.boolean() }),
    z.object({ type: z.literal('count'), item: id, previous: id, amount: count.nullable() }),
    z.object({ type: z.literal('request'), item: id.nullable(), amount: qty, note, unitRevision: id.optional() }),
    z.object({ type: z.literal('edit'), request: id, previous: id, amount: count, note }),
    z.object({ type: z.literal('clear'), requests: z.array(z.object({ id, version: id })).min(1) }),
    z.object({ type: z.literal('take'), item: id, request: id.nullable(), counted: id.nullable(), amount: qty, unitRevision: id.optional() }),
    z.object({ type: z.literal('extra'), name: text }),
    z.object({ type: z.literal('remove'), extra: id }),
    z.object({ type: z.literal('buy'), lines: z.array(line).min(1).max(200) }),
    z.object({ type: z.literal('allocate'), rows: z.array(allocation).min(1).max(200) }),
    z.object({ type: z.literal('undo'), event: id }),
    z.object({ type: z.literal('demo'), withRequests: z.boolean().optional() }),
  ]),
})
export type Command = z.infer<typeof command>
export type Action = Command['action']
export type Line = z.infer<typeof line>
export type Item = z.infer<typeof item> & {
  archived?: boolean
  unitRevision?: string
  stock: number | null; counted: string | null; verified: number | null; check: boolean; updated: number; version: string
}
export function baseUnit(i: Item) {
  return i.packaging ? i.unit : i.unit.replace(/boxes$/i, 'box').replace(/s$/, '')
}
export type Need = { id: string; item: string | null; amount: number; note: string; version: string; unitRevision?: string }
type Purchase = { id: string; item: string; amount: number; store: string; unitRevision?: string }
type Lists = { items: Item[]; requests: Need[]; purchases: Purchase[]; extras: { id: string; name: string }[] }
type Change = { list: keyof Lists; id: string; before?: Lists[keyof Lists][number]; after?: Lists[keyof Lists][number] }
export type State = Lists & { undo: { event: string; device: string; changes: Change[] }[] }
export type Device = { id: string; role: 'member' | 'display'; name: string }
export const empty = (): State => ({ items: [], requests: [], purchases: [], extras: [], undo: [] })
export const requestFor = (s: State, i: Item) => s.requests.find(r => r.item === i.id)
export function plan(s: State, i: Item, store = '') {
  const pack = i.options.find(o => o.store === store) ?? i.options[0]
  const requested = requestFor(s, i)?.amount ?? 0
  const pending = s.purchases.filter(p => p.item === i.id).reduce((n, p) => n + p.amount, 0)
  const reserve = i.stock === null || i.check ? null : i.stock - requested + pending
  const packs = !i.archived && reserve !== null && i.threshold !== null && i.target !== null && reserve <= i.threshold
    ? Math.ceil((i.target - reserve) / pack.size) : 0
  return { pack, pending, requested, reserve, packs,
    group: i.target === null ? 'No reorder rule' : reserve === null ? 'Check count' : reserve < 0 ? 'Needed' : packs ? 'Restock' : 'Have enough' }
}

export class Conflict extends Error {}
function requireThat(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Conflict(message)
}
function find<T extends { id: string }>(rows: T[], key: string) {
  const row = rows.find(r => r.id === key)
  requireThat(row, 'Entry changed or no longer exists.')
  return row
}
function diff(before: Lists, after: Lists) {
  const changes: Change[] = []
  for (const list of ['items', 'requests', 'purchases', 'extras'] as const) {
    const prior = new Map(before[list].map(r => [r.id, r]))
    const next = new Map(after[list].map(r => [r.id, r]))
    const ids = new Set([...prior.keys(), ...next.keys()])
    for (const id of ids) {
      const a = prior.get(id)
      const b = next.get(id)
      if (JSON.stringify(a) !== JSON.stringify(b)) changes.push({ list, id, before: a, after: b })
    }
  }
  return changes
}
export function allowed(role: Device['role'], a: Action) {
  return role === 'member' || ['request', 'edit', 'clear', 'undo'].includes(a.type)
}
export function apply(base: State, cmd: Command, device: Device, now: number): State {
  const { action: a, id } = cmd
  requireThat(allowed(device.role, a), 'This display can only manage requests.')
  const s = structuredClone(base)
  function active(key: string) {
    const i = find(s.items, key)
    requireThat(!i.archived, 'Restore the archived item first.')
    return i
  }
  function currentUnit(key: string, revision?: string) {
    const i = active(key)
    requireThat(i.unitRevision === revision, 'Counting unit changed. Review quantities in the new unit.')
    return i
  }
  function touch(i: Item) { i.version = id; i.updated = now }
  function fulfill(i: Item, key: string | null, amount: number) {
    const r = requestFor(s, i)
    if (r && r.id === key) {
      r.amount -= amount
      r.version = id
      if (r.amount <= 0) s.requests.splice(s.requests.indexOf(r), 1)
    }
  }
  switch (a.type) {
    case 'demo':
      requireThat(!s.items.length, 'Demo needs an empty inventory.')
      for (const [n, [name, unit, stock, size, threshold, target, usual]] of examples.entries()) {
        s.items.push({ id: derivedId(id, n), name, unit, stock, usual, threshold, target, photo: null,
          aliases: '', url: '', upc: '', costco: '', outer: false, check: false, version: id, updated: now,
          counted: stock === null ? null : id, verified: stock === null ? null : now,
          options: [{ store: 'Club Market', size }, { store: 'Corner Grocer', size: 1 }] })
        if (a.withRequests && sampleRequests.has(name)) {
          const key = derivedId(id, examples.length + n)
          s.requests.push({ id: key, item: derivedId(id, n), amount: usual, note: '', version: key })
        }
      }
      return s
    case 'archive': {
      const i = find(s.items, a.item)
      requireThat(i.version === a.previous && !!i.archived !== a.archived, 'Item changed. Review the latest details.')
      requireThat(!requestFor(s, i) && !s.purchases.some(p => p.item === i.id),
        'Resolve open requests and put away purchases before archiving.')
      i.archived = a.archived
      touch(i)
      break
    }
    case 'save': {
      const old = s.items.find(i => i.id === a.item.id)
      requireThat((old?.version ?? null) === a.previous, 'Item changed. Review the latest details.')
      if (old) {
        requireThat(!old.archived, 'Restore the archived item first.')
        if (a.keepUnits || (a.item.unit !== old.unit && a.item.unit !== baseUnit(old))) {
          requireThat(a.keepUnits, 'Confirm the saved quantities in the new counting unit.')
          requireThat(!requestFor(s, old) && !s.purchases.some(p => p.item === old.id),
            'Resolve open requests and put away purchases before changing the counting unit.')
          old.unitRevision = id
        }
        Object.assign(old, a.item)
        touch(old)
      } else s.items.push({ ...a.item, stock: a.initial, counted: a.initial === null ? null : id,
        verified: a.initial === null ? null : now, updated: now, check: false, version: id })
      break
    }
    case 'count': {
      const i = active(a.item)
      requireThat(i.version === a.previous, 'Stock changed. Count again before correcting it.')
      i.check = a.amount === null
      if (!i.check) { i.stock = a.amount; i.verified = now; i.counted = id }
      touch(i)
      break
    }
    case 'request':
      if (a.item) {
        const i = currentUnit(a.item, a.unitRevision)
        requireThat(!requestFor(s, i), 'Already requested. Edit the existing request instead.')
      } else requireThat(a.note, 'Enter an errand.')
      s.requests.push({ id, item: a.item, note: a.note, amount: a.amount, version: id, unitRevision: a.unitRevision })
      break
    case 'edit': {
      const r = find(s.requests, a.request)
      requireThat(r.version === a.previous, 'Request changed. Review the current quantity.')
      if (!a.amount) s.requests.splice(s.requests.indexOf(r), 1)
      else {
        requireThat(r.item || a.note, 'Enter an errand.')
        Object.assign(r, { amount: a.amount, note: a.note, version: id })
      }
      break
    }
    case 'clear': {
      const confirmed = new Map(a.requests.map(r => [r.id, r.version]))
      requireThat(confirmed.size === s.requests.length && s.requests.every(r => confirmed.get(r.id) === r.version),
        'Requests changed. Nothing was cleared. Review the list and try again.')
      s.requests = []
      break
    }
    case 'take': {
      const i = currentUnit(a.item, a.unitRevision)
      requireThat(i.counted === a.counted, 'A newer count may already include this retrieval.')
      requireThat(i.stock !== null && i.stock >= a.amount, 'Verify stock before deducting these units.')
      i.stock -= a.amount
      touch(i)
      fulfill(i, a.request, a.amount)
      break
    }
    case 'extra':
      s.extras.push({ id, name: a.name })
      break
    case 'remove':
      s.extras.splice(s.extras.indexOf(find(s.extras, a.extra)), 1)
      break
    case 'buy':
      for (const [n, l] of a.lines.entries()) {
        requireThat(!!l.extra !== !!l.item, 'Choose a product or a one-off.')
        if (l.extra) s.extras.splice(s.extras.indexOf(find(s.extras, l.extra)), 1)
        if (l.item) {
          currentUnit(l.item, l.unitRevision)
          requireThat(l.size * l.packs <= 1_000_000, 'Purchase too large.')
          s.purchases.push({ id: derivedId(id, n), item: l.item, amount: l.size * l.packs, store: l.store, unitRevision: l.unitRevision })
        }
      }
      break
    case 'allocate':
      for (const row of a.rows) {
        const p = find(s.purchases, row.purchase)
        const i = find(s.items, p.item)
        const shelve = p.amount - row.direct - row.other
        requireThat(shelve >= 0, 'Cannot allocate more than purchased.')
        if (row.direct) {
          const r = requestFor(s, i)
          requireThat(r && r.id === row.request && r.amount >= row.direct, 'Review the current request before allocating.')
          fulfill(i, row.request, row.direct)
        }
        if (shelve) {
          requireThat(i.stock !== null && i.counted === row.counted, 'Verify the count before shelving.')
          i.stock += shelve
          touch(i)
        }
        s.purchases.splice(s.purchases.indexOf(p), 1)
      }
      break
    case 'undo': {
      const u = s.undo.find(u => u.event === a.event && u.device === device.id)
      requireThat(u, 'This change is no longer available to undo.')
      for (const c of u.changes) {
        const rows: Change['before'][] = s[c.list]
        const index = rows.findIndex(r => r?.id === c.id)
        requireThat(JSON.stringify(rows[index]) === JSON.stringify(c.after), 'A later change supersedes this one. Reconcile manually.')
        if (index >= 0 && c.before) rows[index] = c.before
        else if (index >= 0) rows.splice(index, 1)
        else if (c.before) rows.push(c.before)
      }
      for (const r of s.requests) if (r.item) {
        currentUnit(r.item, r.unitRevision)
        requireThat(s.requests.filter(x => x.item === r.item).length === 1, 'A replacement request exists.')
      }
      for (const p of s.purchases) currentUnit(p.item, p.unitRevision)
      s.undo.splice(s.undo.indexOf(u), 1)
      return s
    }
  }
  s.undo.push({ event: id, device: device.id, changes: structuredClone(diff(base, s)) })
  s.undo = s.undo.slice(-25)
  return s
}

// Keep child IDs stable when replaying a queued checkout offline.
function derivedId(event: string, n: number) {
  return event.slice(0, -4) + n.toString(16).padStart(4, '0')
}
const sampleRequests = new Set(['Olive oil', 'Coffee', 'Pasta', 'Honey', 'Batteries', 'Rice', 'Sponges', 'Peanuts', 'Bar soap'])
const examples = [
  ['Paper towels', 'rolls', 4, 12, 3, 12, 2],
  ['Chickpeas', 'cans', 2, 8, 2, 10, 1],
  ['Olive oil', 'bottles', 0, 2, 1, 3, 1],
  ['Coffee', 'bags', 5, 2, 1, 4, 1],
  ['Dish soap', 'bottles', null, 3, 1, 3, 1],
  ['Pasta', 'boxes', 6, 6, 2, 8, 2],
  ['Honey', 'jars', 3, 2, 1, 4, 1],
  ['Batteries', 'cells', 14, 16, 4, 20, 4],
  ['Rice', 'bags', 4, 2, 1, 5, 1],
  ['Green tea', 'boxes', 0, 3, 1, 3, 1],
  ['Sponges', 'pieces', 7, 6, 2, 8, 2],
  ['Peanuts', 'bags', 2, 3, 1, 4, 1],
  ['Bar soap', 'bars', null, 8, 2, 8, 2],
  ['Toilet paper', 'rolls', 18, 24, 6, 24, 3],
  ['Chocolate', 'bars', 3, 6, 2, 6, 1],
  ['Canned tomatoes', 'cans', 1, 6, 2, 8, 2],
  ['Toothbrushes', 'pieces', 5, 4, 1, 4, 1],
  ['Crackers', 'boxes', 4, 3, 1, 5, 1],
  ['Sparkling water', 'cans', 9, 8, 4, 16, 4],
  ['Popcorn', 'bags', 2, 6, 2, 8, 1],
  ['Light bulbs', 'bulbs', 0, 4, 1, 4, 1],
  ['Salt', 'boxes', 2, 2, 0, 2, 1],
  ['Laundry baskets', 'pieces', 1, 1, 0, 1, 1],
  ['Cookies', 'boxes', 3, 2, 1, 4, 1],
  ['Candles', 'pieces', 5, 4, 1, 6, 2],
  ['Oat milk', 'cartons', 1, 6, 2, 6, 1],
  ['Cleaning gloves', 'pairs', null, 3, 1, 3, 1],
  ['Noodles', 'packs', 5, 8, 2, 8, 2],
  ['Adhesive bandages', 'boxes', 1, 2, 1, 3, 1],
  ['Potatoes', 'bags', 2, 1, 0, 2, 1],
] as const
