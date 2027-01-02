import { z } from 'zod'
import { categories, catalogRows, mergeCatalog, tracked, undecided, type Evidence } from './catalog'
export { categories } from './catalog'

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
export const precision = z.enum(['exact', 'at least', 'approx', 'plenty', 'low', 'in stock', 'out', 'unknown'])
export type Precision = z.infer<typeof precision>
export const numeric = (kind: Precision) => kind === 'exact' || kind === 'at least' || kind === 'approx'
const item = z.object({
  id, name: text, unit: text, aliases: note, photo: id.nullable(),
  category: z.enum(categories).optional(), spec: note.optional(), unfinished: z.boolean().optional(),
  group: z.string().trim().max(60).optional(),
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
export const batchLimit = 200
export const command = z.object({
  id, observedAt: z.number().int().nonnegative().safe().optional(), action: z.discriminatedUnion('type', [
    z.object({ type: z.literal('save'), item, previous: id.nullable(), initial: count.nullable(), precision: precision.optional(), keepUnits: z.literal(true).optional() }),
    z.object({ type: z.literal('import'), revision: z.number().int().nonnegative(), rows: catalogRows }),
    z.object({ type: z.literal('review'), item: id, previous: id, decision: z.enum(['have', 'out', 'catalog', 'later', 'tracked', 'review']) }),
    z.object({ type: z.literal('archive'), item: id, previous: id, archived: z.boolean() }),
    z.object({ type: z.literal('count'), item: id, previous: id, amount: count.nullable(), precision: precision.optional() }),
    z.object({ type: z.literal('request'), item: id.nullable(), amount: qty, note, unitRevision: id.optional() }),
    z.object({ type: z.literal('edit'), request: id, previous: id, amount: count, note }),
    z.object({ type: z.literal('clear'), requests: z.array(z.object({ id, version: id })).min(1) }),
    z.object({ type: z.literal('take'), item: id, request: id.nullable(), counted: id.nullable(), amount: qty, unitRevision: id.optional(),
      substituteFor: z.object({ item: id, group: text, unitRevision: id.optional() }).optional() }),
    z.object({ type: z.literal('extra'), name: text }),
    z.object({ type: z.literal('remove'), extra: id }),
    z.object({ type: z.literal('buy'), lines: z.array(line).min(1).max(batchLimit) }),
    z.object({ type: z.literal('allocate'), rows: z.array(allocation).min(1).max(batchLimit) }),
    z.object({ type: z.literal('undo'), event: id }),
    z.object({ type: z.literal('demo'), withRequests: z.boolean().optional() }),
  ]),
})
export type Command = z.infer<typeof command>
export type Action = Command['action']
export type Line = z.infer<typeof line>
export type Item = z.infer<typeof item> & {
  tracking?: 'review' | 'catalog' | 'tracked' | 'later'
  evidence?: Evidence
  precision?: Precision
  archived?: boolean
  unitRevision?: string
  stock: number | null; counted: string | null; verified: number | null; check: boolean; updated: number; version: string
}
export function baseUnit(i: Pick<Item, 'unit' | 'packaging'>) {
  return i.packaging ? i.unit : i.unit.replace(/boxes$/i, 'box').replace(/s$/, '')
}
export type Need = { id: string; item: string | null; amount: number; note: string; version: string; unitRevision?: string }
type Purchase = { id: string; item: string; amount: number; store: string; unitRevision?: string }
type Lists = { items: Item[]; requests: Need[]; purchases: Purchase[]; extras: { id: string; name: string }[] }
type Change = { list: keyof Lists; id: string; before?: Lists[keyof Lists][number]; after?: Lists[keyof Lists][number] }
export type State = Lists & { catalogId?: string; undo: { event: string; device: string; changes: Change[] }[] }
export type Device = { id: string; role: 'member'; name: string; admin?: boolean }
export const empty = (): State => ({ items: [], requests: [], purchases: [], extras: [], undo: [] })
export const requestFor = (s: State, i: Item) => s.requests.find(r => r.item === i.id)
export function accuracy(i: Item): Precision {
  return i.precision ?? (i.stock === null ? 'unknown' : i.stock === 0 ? 'out' : 'exact')
}
export const exact = (i: Item) => !i.check && (accuracy(i) === 'exact' || accuracy(i) === 'out')
export const available = (i: Item) => !i.check && i.stock !== 0
export function substitutes(s: State, i: Item) {
  return i.group ? s.items.filter(x => tracked(x) && x.group === i.group && baseUnit(x) === baseUnit(i)) : [i]
}
export function plan(s: State, i: Item, store = '') {
  const pack = i.options.find(o => o.store === store) ?? i.options[0]
  const members = substitutes(s, i)
  const requested = members.reduce((sum, x) => sum + (requestFor(s, x)?.amount ?? 0), 0)
  const pending = s.purchases.filter(p => members.some(x => x.id === p.item)).reduce((n, p) => n + p.amount, 0)
  const rules = members.filter(x => x.target !== null).length
  const multiple = rules > 1
  const minimum = members.every(x => exact(x) || (!x.check && accuracy(x) === 'at least'))
    ? members.reduce((n, x) => n + x.stock!, 0) - requested + pending : null
  const reserve = members.every(exact) ? minimum : null
  const sufficient = minimum !== null && i.threshold !== null && minimum > i.threshold
  const packs = tracked(i) && !multiple && reserve !== null && i.threshold !== null && i.target !== null && reserve <= i.threshold
    ? Math.ceil((i.target - reserve) / pack.size) : 0
  // A single pooled rule already counts the shortage on the product to buy.
  const requestedOut = rules !== 1 && i.stock === 0 && !!requestFor(s, i) && reserve !== null && reserve < 0
  return { pack, pending, requested, reserve, minimum, packs, multiple, needsShopping: packs > 0 || requestedOut,
    group: multiple ? 'Check group rules' : accuracy(i) === 'low' ? 'Low' :
      i.target === null ? 'No reorder rule' : sufficient ? 'Have enough' : reserve === null ? 'Check count' : reserve < 0 ? 'Needed' : 'Restock' }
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
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength
function boundHistory(s: State, action: Action) {
  // The D1 event row briefly contains both the action and the resulting snapshot.
  // Imports persist a fixed-size digest instead of the source rows.
  const remaining = 2_000_000 - bytes({ ...s, undo: [] }) - (action.type === 'import' ? 128 : bytes(action))
  requireThat(remaining >= 0, 'Household storage is full. Reduce the batch or catalog size before retrying.')
  let budget = Math.min(remaining, 400_000)
  let keep = 0
  for (const entry of s.undo.slice(-25).reverse()) {
    budget -= bytes(entry) + 1
    if (budget < 0) break
    keep++
  }
  s.undo = s.undo.slice(s.undo.length - keep)
  return s
}
function checkGroups(items: Item[], previous: Item[]) {
  const prior = new Map(previous.map(i => [i.id, i]))
  for (const i of items) if (i.group) {
    const old = prior.get(i.id)
    if (old?.group === i.group && baseUnit(old) === baseUnit(i)) continue
    requireThat(!items.some(x => x.group === i.group && baseUnit(x) !== baseUnit(i)),
      'Interchangeable products must use the same smallest unit.')
  }
}
export function apply(base: State, cmd: Command, device: Device, now: number): State {
  const { action: a, id } = cmd
  const s = structuredClone(base)
  function active(key: string) {
    const i = find(s.items, key)
    requireThat(!i.archived, 'Restore the archived item first.')
    return i
  }
  function currentUnit(key: string, revision?: string) {
    const i = active(key)
    requireThat(tracked(i), 'This product is not tracked. Review it in Catalog first.')
    requireThat(i.unitRevision === revision, 'Counting unit changed. Review quantities in the new unit.')
    return i
  }
  function touch(i: Item) { i.version = id; i.updated = now }
  function observe(i: Item, amount: number | null, kind: Precision) {
    requireThat(numeric(kind) ? amount !== null && (kind === 'exact' || amount > 0) : amount === null,
      'Enter a positive count for an estimate or minimum, or choose a nonnumeric status.')
    i.stock = kind === 'out' ? 0 : amount
    i.precision = kind === 'exact' && !amount ? 'out' : kind
    i.counted = id
    i.verified = kind === 'unknown' ? null : Math.min(cmd.observedAt ?? now, now)
    i.check = false
    touch(i)
  }
  function fulfill(i: Item, key: string | null, amount: number) {
    const r = requestFor(s, i)
    if (r && r.id === key) {
      r.amount -= amount
      r.version = id
      if (r.amount <= 0) s.requests.splice(s.requests.indexOf(r), 1)
    }
  }
  switch (a.type) {
    case 'import':
      try { mergeCatalog(s, a.rows, id, now) }
      catch (e) { throw new Conflict(String(e)) }
      return boundHistory(s, a)
    case 'review': {
      const i = active(a.item)
      requireThat(i.version === a.previous, 'Item changed. Review the latest details.')
      if (a.decision === 'have' || a.decision === 'out') {
        requireThat(undecided(i) && i.stock === null && !i.counted, 'Use Count to change a saved observation.')
        i.tracking = 'tracked'
        observe(i, null, a.decision === 'have' ? 'in stock' : 'out')
      } else {
        requireThat(a.decision === 'tracked' || (!requestFor(s, i) && !s.purchases.some(p => p.item === i.id)),
          'Resolve open requests and put away purchases first.')
        requireThat(a.decision !== 'later' || undecided(i), 'Already reviewed.')
        requireThat(a.decision !== 'review' || (i.stock === null && !i.counted && !i.check && !i.group && i.target === null),
          'Track this product to keep its existing count or settings.')
        i.tracking = a.decision
        touch(i)
      }
      break
    }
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
        requireThat(!old.evidence || old.costco === a.item.costco, 'Imported evidence belongs to the original product number.')
        if (a.keepUnits || (a.item.unit !== old.unit && a.item.unit !== baseUnit(old))) {
          requireThat(a.keepUnits, 'Confirm the saved quantities in the new counting unit.')
          requireThat(!requestFor(s, old) && !s.purchases.some(p => p.item === old.id),
            'Resolve open requests and put away purchases before changing the counting unit.')
          old.unitRevision = id
        }
        if (old.evidence?.managed) {
          old.evidence.managed = old.evidence.managed.filter(k => {
            const fallback = k === 'category' ? 'Other' : ''
            return (old[k] ?? fallback) === (a.item[k] ?? fallback)
          })
        }
        const merged = item.safeParse({ ...old, ...a.item, packaging: a.item.packaging ?? old.packaging })
        if (!merged.success) throw new Conflict(merged.error.issues.map(issue => issue.message).join(' '))
        Object.assign(old, merged.data)
        touch(old)
      } else {
        const i = { ...a.item, stock: null, counted: null, verified: null, updated: now, check: false, version: id }
        if (a.initial !== null || a.precision) observe(i, a.initial, a.precision ?? 'exact')
        s.items.push(i)
      }
      checkGroups(s.items, base.items)
      break
    }
    case 'count': {
      const i = active(a.item)
      requireThat(i.version === a.previous, 'Stock changed. Count again before correcting it.')
      requireThat(tracked(i), 'Track this product before counting it.')
      if (a.precision || a.amount !== null) observe(i, a.amount, a.precision ?? 'exact')
      else { i.check = true; touch(i) }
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
      requireThat(available(i) && (!exact(i) || i.stock! >= a.amount), 'Verify stock before deducting these units.')
      const target = a.substituteFor ? currentUnit(a.substituteFor.item, a.substituteFor.unitRevision) : i
      if (a.substituteFor) requireThat(i.group === a.substituteFor.group && substitutes(s, i).includes(target),
        'The interchangeable group changed. Check the pickup.')
      if (exact(i)) {
        i.stock = i.stock! - a.amount
        i.precision = i.stock ? 'exact' : 'out'
      } else if (i.stock !== null && i.stock > a.amount) i.stock -= a.amount
      else { i.stock = null; i.precision = 'unknown' }
      touch(i)
      fulfill(target, a.request, a.amount)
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
          requireThat(!i.check && i.counted === row.counted, `Verify the count for ${i.name} before shelving.`)
          if (i.stock === null) i.precision = 'at least'
          else if (exact(i)) i.precision = 'exact'
          i.stock = (i.stock ?? 0) + shelve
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
      checkGroups(s.items, base.items)
      s.undo.splice(s.undo.indexOf(u), 1)
      return boundHistory(s, a)
    }
  }
  s.undo.push({ event: id, device: device.id, changes: structuredClone(diff(base, s)) })
  return boundHistory(s, a)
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
