import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accuracy, apply, command, empty, plan, type Action, type Device, type State } from '../src/model'
import { tracked } from '../src/catalog'
import { matches } from '../src/ui'

const member: Device = { name: 'Member', id: crypto.randomUUID(), role: 'member' }
const otherDevice: Device = { name: 'Display', id: crypto.randomUUID(), role: 'member' }
function run(s: State, action: Action, device = member) {
  return apply(s, command.parse({ id: crypto.randomUUID(), action }), device, Date.now())
}
function setup() {
  const base = run(empty(), { type: 'demo' })
  const i = base.items[0]
  const request = { type: 'request', item: i.id, amount: 2, note: '' } as const
  const s = run(base, request, otherDevice)
  const take = { type: 'take', item: i.id, counted: i.counted, request: s.requests[0].id, amount: 2 } as const
  return { base, s, i, request, take }
}
test('catalog import protects existing work, matches stable IDs, and never creates stock or erases decisions', () => {
  const { s } = setup()
  const items = s.items.slice(0, 7).map((i, j) => ({ ...i, costco: `00${j}`, unit: 'item',
    stock: j === 1 ? 0 : null, counted: null, verified: null, threshold: null, target: j === 2 ? 8 : null }))
  const start = run({ ...s, items }, { type: 'buy', lines: [{ item: items[3].id, extra: null, size: 1, packs: 2, store: 'Market' }] })
  const rows = items.map((i, j) => ({ costco: i.costco, name: `Product ${j}`, placeholderVersion: j === 4 ? undefined : i.version, catalogOnly: j === 6 }))
  const batch: Action = { type: 'import', revision: 1, rows: [...rows,
    { costco: '', sourceId: 'test:jar', name: 'Jar', shelf: 'Top shelf' }, { costco: '009', name: 'Jar', receipts: 3 }] }
  assert.throws(() => run(start, { ...batch, rows: [...rows, rows[0]] }), /Ambiguous/)
  const imported = run(start, batch)
  assert.deepEqual(imported.items.filter(tracked).map(x => x.name), items.slice(0, 5).map(x => x.name))
  assert.equal(imported.items[6].tracking, 'catalog')
  assert.ok(imported.items.slice(5).every(i => i.tracking === 'catalog'))
  const withShelf = run(start, { ...batch, rows: [{ ...rows[5], shelf: 'Top shelf' }] })
  assert.ok(tracked(withShelf.items[5]))
  assert.ok(imported.items.slice(5).every(i => i.stock === null))
  const i = imported.items[7]
  const review = { type: 'review', item: i.id, previous: i.version, decision: 'tracked' } as const
  const decided = run(imported, review)
  assert.ok(tracked(decided.items[7]))
  assert.equal(accuracy(decided.items[7]), 'unknown')
  assert.equal(decided.items[7].stock, null)
  assert.throws(() => run(decided, { ...review, decision: 'out' }), /changed/)
  assert.deepEqual(run(decided, batch), decided)
  assert.throws(() => run(decided, { ...review, item: items[0].id, previous: decided.items[0].version, decision: 'catalog' }), /Resolve/)
  assert.throws(() => run(decided, { ...review, item: items[3].id, previous: decided.items[3].version, decision: 'catalog' }), /Resolve/)
})
test('reimport corrects source fields but not manual edits, and stale saves cannot clear a new photo', () => {
  const row = { costco: '0042', name: 'Fruit', shelf: 'Seen' } as const
  const batch = { type: 'import', revision: 0, rows: [row] } satisfies Action
  const s = run(empty(), batch)
  const [i] = s.items
  const renamed = run(s, { type: 'save', previous: i.version, initial: null, item: { ...i, name: 'Mixed fruit', category: 'Other' } })
  const [old] = renamed.items
  const next: Action = { ...batch, rows: [{ ...row, name: 'Other name', category: 'Freezer', photo: crypto.randomUUID() }] }
  const updated = run(renamed, next)
  assert.equal(updated.items[0].category, 'Freezer')
  assert.equal(updated.items[0].name, 'Mixed fruit')
  assert.throws(() => run(updated, { type: 'save', previous: old.version, initial: null, item: old }), /changed/)
  assert.deepEqual(run(updated, next), updated)
  const huge = Array.from({ length: 900 }, (_, j) => ({ costco: String(j), name: 'X', shelf: '雪'.repeat(400), spec: '雪'.repeat(400) }))
  assert.throws(() => run(empty(), { ...batch, rows: huge }), /storage capacity/)
})
test('undo cannot restore an incompatible counting unit after another product joins the group', () => {
  const { base, i } = setup()
  const group = 'Sample'
  const grouped = run(base, { type: 'save', item: { ...i, group }, previous: i.version, initial: null })
  const changed = run(grouped, { type: 'save', item: { ...i, group, unit: 'can' },
    previous: grouped.items[0].version, initial: null, keepUnits: true })
  const second = changed.items[1]
  const joined = run(changed, { type: 'save', item: { ...second, group }, previous: second.version, initial: null })
  assert.throws(() => run(joined, { type: 'undo', event: changed.items[0].version }), /same smallest unit/)
  const legacy = { ...joined, items: [grouped.items[0], ...joined.items.slice(1)] }
  const third = legacy.items[2]
  const edited = run(legacy, { type: 'save', item: { ...third, name: 'New name' }, previous: third.version, initial: null })
  assert.equal(run(edited, { type: 'undo', event: edited.items[2].version }).items[2].name, third.name)
})
test('large allocations bound undo bytes and oversized snapshots report a conflict before D1', () => {
  const rows = Array.from({ length: 1000 }, (_, j) => ({
    costco: String(j), name: 'Sample', spec: 'x'.repeat(400), shelf: 'y'.repeat(400),
  }))
  const catalog = run(empty(), { type: 'import', rows, revision: 0 })
  const items = catalog.items.map(i => ({ ...i, tracking: 'tracked' as const }))
  const purchases = items.slice(0, 200).map(i => ({ id: crypto.randomUUID(), item: i.id, amount: 1, store: 'Market' }))
  const action = { type: 'allocate', rows: purchases.map(p =>
    ({ purchase: p.id, counted: null, direct: 0, other: 0, request: null })) } as const
  const result = run({ ...catalog, items, purchases }, action)
  assert.equal(result.purchases.length, 0)
  assert.ok(Buffer.byteLength(JSON.stringify(result)) + Buffer.byteLength(JSON.stringify(action)) < 2_000_000)
  const full = { ...result, items: items.map(i => ({ ...i, aliases: '雪'.repeat(400) })) }
  assert.throws(() => run(full, { type: 'extra', name: 'Test' }), /storage is full/)
})
test('imprecise observations never become exact predictions after pickup, checkout or shelving', () => {
  const { s, i, take } = setup()
  for (const precision of ['at least', 'approx', 'plenty', 'low', 'in stock'] as const) {
    const numeric = precision === 'at least' || precision === 'approx'
    const observed = run(s, { type: 'count', precision, amount: numeric ? 3 : null, item: i.id, previous: i.version })
    assert.equal(plan(observed, observed.items[0]).packs, 0)
    const picked = run(observed, { ...take, counted: observed.items[0].counted })
    assert.equal(picked.requests.length, 0)
    assert.equal(accuracy(picked.items[0]), numeric ? precision : 'unknown')
    assert.equal(picked.items[0].stock, numeric ? 1 : null)
    const bought = run(picked, { type: 'buy', lines: [{ item: i.id, size: 4, packs: 1, extra: null, store: 'Market' }] })
    const shelved = run(bought, { type: 'allocate', rows: [{ purchase: bought.purchases[0].id,
      counted: picked.items[0].counted, direct: 0, other: 0, request: null }] })
    assert.equal(accuracy(shelved.items[0]), numeric ? precision : 'at least')
    assert.equal(shelved.items[0].stock, numeric ? 5 : 4)
    assert.equal(plan(shelved, shelved.items[0]).reserve, null)
    const exhausted = run(shelved, { ...take, counted: shelved.items[0].counted, amount: 5 })
    assert.equal(accuracy(exhausted.items[0]), 'unknown')
  }
  assert.throws(() => run(s, { type: 'count', precision: 'low', amount: 3, item: i.id, previous: i.version }), /nonnumeric/)
})
test('only explicit compatible substitutes share reserve and a pickup deducts the actual variant', () => {
  const { s, i, take } = setup()
  const x = s.items.find(x => x.name === 'Toilet paper')!
  const group = 'Paper'
  const save = (item: typeof i) => ({ type: 'save', initial: null, previous: item.version, item: { ...item, group } } as const)
  const first = run(s, save(i))
  assert.throws(() => run(first, save(s.items[1])), /same smallest unit/)
  const both = run(first, save(x))
  assert.equal(plan(both, both.items[0]).packs, 0)
  assert.equal(plan(both, both.items[0]).group, 'Check group rules')
  const grouped = run(first, save({ ...x, target: null, threshold: null }))
  assert.equal(plan(grouped, grouped.items[0]).reserve, 20)
  const picked = run(grouped, { ...take, item: x.id, counted: x.counted, substituteFor: { item: i.id, group } })
  assert.equal(picked.requests.length, 0)
  assert.equal(picked.items[0].stock, 4)
  assert.equal(picked.items.find(y => y.id === x.id)?.stock, 16)
  assert.equal(plan(picked, picked.items[0]).reserve, 20)
})
test('archive preserves counts, protects open work and rejects stale offline actions', () => {
  const { base, s, i, request, take } = setup()
  const archive = { type: 'archive', item: i.id, previous: i.version, archived: true } as const
  const purchase: Action = { type: 'buy', lines: [{ item: i.id, extra: null, store: 'Club Market', packs: 1, size: 12 }] }
  assert.throws(() => run(s, archive), /Resolve open/)
  assert.throws(() => run(run(base, purchase), archive), /put away/)
  const hidden = run(base, archive)
  assert.throws(() => run(hidden, request, otherDevice), /Restore/)
  assert.throws(() => run(hidden, purchase), /Restore/)
  assert.throws(() => run(hidden, take), /Restore/)
  assert.throws(() => run(hidden, archive), /changed/)
  const restored = run(hidden, { ...archive, previous: hidden.items[0].version, archived: false })
  assert.equal(restored.items[0].stock, i.stock)
  assert.equal(restored.items[0].archived, false)
  const requested = run(restored, request)
  assert.throws(() => run(requested, { type: 'undo', event: restored.undo.at(-1)!.event }), /Restore/)
})
test('an unconfigured item never generates a reorder after counting zero', () => {
  const { base, i } = setup()
  const saved = run(base, { type: 'save', item: { ...i, threshold: null, target: null }, previous: i.version, initial: null })
  const counted = run(saved, { type: 'count', item: i.id, previous: saved.items[0].version, amount: 0 })
  assert.ok(tracked(counted.items[0]))
  assert.equal(plan(counted, counted.items[0]).packs, 0)
  assert.throws(() => run(base, { type: 'save', item: { ...i, threshold: null }, previous: i.version, initial: null }), /both stocking/)
})
test('subdivision keeps the exact stock, count history and rules while buying whole cases', () => {
  const { base } = setup()
  const i = base.items.find(i => i.stock === 9)!
  const item = { ...i, unit: 'carton', usual: 1, options: [{ ...i.options[0], size: 6 }, i.options[1]],
    packaging: { levels: [{ name: 'carton', per: 1 }, { name: 'case', per: 6 }], pick: 0, buy: 1 } }
  const save = { type: 'save', item, previous: i.version, initial: null } as const
  assert.throws(() => run(base, save), /Confirm/)
  const split = run(base, { ...save, keepUnits: true })
  const updated = split.items.find(x => x.id === i.id)!
  assert.equal(updated.stock, 9)
  assert.equal(updated.counted, i.counted)
  assert.equal(updated.verified, i.verified)
  assert.equal(updated.threshold, i.threshold)
  assert.equal(updated.target, i.target)
  assert.equal(plan(split, updated).pack.size, 6)
  assert.deepEqual(updated.options[1], i.options[1])
  const { packaging, ...partial } = updated
  const edit = { ...save, previous: updated.version, item: partial }
  assert.deepEqual(run(split, edit).items.find(x => x.id === i.id)?.packaging, packaging)
  assert.throws(() => run(split, { ...edit, item: { ...partial, options: [{ store: 'Market', size: 12 }] } }), /default packages/)
  assert.deepEqual(run(split, { type: 'undo', event: updated.version }).items, base.items)
})

test('subdivision guards open work, stale commands and undo across unit changes', () => {
  const { base, i, s, take, request } = setup()
  const split = { type: 'save', item: { ...i, unit: 'piece' }, keepUnits: true, previous: i.version, initial: null } as const
  const line = { item: i.id, extra: null, store: 'Market', size: 1, packs: 1 }
  const buy: Action = { type: 'buy', lines: [line] }
  assert.throws(() => run(s, split), /Resolve open/)
  assert.throws(() => run(run(base, buy), split), /put away/)
  const canceled = run(s, { type: 'clear', requests: s.requests })
  const updated = run(canceled, split)
  const unitRevision = updated.items[0].unitRevision
  for (const action of [buy, request, take, { type: 'undo', event: canceled.undo.at(-1)!.event } as const])
    assert.throws(() => run(updated, action), /Counting unit changed/)
  const requested = run(updated, { ...request, unitRevision })
  assert.throws(() => run(requested, { type: 'undo', event: updated.items[0].version }), /Counting unit changed/)
  const bought = run(requested, { type: 'buy', lines: [{ ...line, unitRevision, size: 6 }] })
  assert.equal(bought.purchases[0].amount, 6)
  assert.equal(run(bought, { ...take, unitRevision }).items[0].stock, 2)
})
test('reserve stays at two across partial and full retrieval, then includes bought but unshelved units', () => {
  const { s, take, i } = setup()
  const partial = run(s, { ...take, amount: 1 })
  assert.equal(partial.requests[0].amount, 1)
  const done = run(partial, { ...take, amount: 1 })
  assert.equal(done.requests.length, 0)
  for (const state of [s, partial, done]) {
    const need = plan(state, state.items[0])
    assert.equal(need.reserve, 2)
    assert.equal(need.packs, 1)
    assert.equal(need.pack.size, 12)
    assert.equal(plan(state, state.items[0], 'Corner Grocer').packs, 10)
  }
  const bought = run(done, { type: 'buy', lines: [{ item: i.id, extra: null, store: 'Club Market', packs: 1, size: 12 }] })
  assert.equal(bought.items[0].stock, 2)
  assert.equal(plan(bought, bought.items[0]).packs, 0)
  const shelved = run(bought, { type: 'allocate', rows: [{ purchase: bought.purchases[0].id, counted: i.counted, request: null, direct: 0, other: 0 }] })
  assert.equal(shelved.items[0].stock, 14)
  assert.equal(shelved.purchases.length, 0)
})
test('alternate store, partial purchase, direct fulfillment and other upstairs use share a pool', () => {
  const { s, i, take } = setup()
  const bought = run(s, { type: 'buy', lines: [{ item: i.id, extra: null, store: 'Corner Grocer', packs: 5, size: 1 }] })
  const split = run(bought, { type: 'allocate', rows: [{ purchase: bought.purchases[0].id, counted: i.counted, request: take.request, direct: 2, other: 1 }] })
  assert.equal(split.items[0].stock, 6)
  assert.equal(split.requests.length, 0)
  for (const option of i.options) assert.equal(plan(split, split.items[0], option.store).packs, 0)
})
test('old take survives cancellation but never fulfills a replacement; stale count and overdraw require review', () => {
  const { s, i, take, request } = setup()
  const canceled = run(s, { type: 'edit', request: take.request, previous: take.request, amount: 0, note: '' }, otherDevice)
  const replacement = run(canceled, request)
  const taken = run(replacement, take)
  assert.equal(taken.items[0].stock, 2)
  assert.deepEqual(taken.requests, replacement.requests)
  const counted = run(s, { type: 'count', item: i.id, previous: i.version, amount: 4 })
  assert.throws(() => run(counted, take), /newer count/)
  assert.throws(() => run(s, { ...take, amount: 5 }), /Verify/)
  assert.throws(() => run(s, request), /Already requested/)
})
test('search uses product words in any order but not stores or shelf notes', () => {
  const { i } = setup()
  const product = { ...i, name: 'Soup stock, vegetable', evidence: { shelf: 'Behind the vinegar' } }
  assert.ok(matches(product, 'vegetable stock'))
  assert.ok(!matches(product, 'vinegar'))
  assert.ok(!matches(product, 'Club Market'))
})
test('a minimum can establish enough stock without predicting an exact reserve', () => {
  const { s, i } = setup()
  for (const amount of [5, 6]) {
    const observed = run(s, { type: 'count', item: i.id, precision: 'at least', amount, previous: i.version })
    const result = plan(observed, observed.items[0])
    assert.equal(result.group, amount === 5 ? 'Check count' : 'Have enough')
    assert.equal(result.reserve, null)
    assert.equal(result.packs, 0)
  }
})
test('a requested zero without a rule counts for shopping until purchased', () => {
  const { s, i } = setup()
  Object.assign(s.items[0], { stock: 0, threshold: null, target: null })
  assert.ok(plan(s, s.items[0]).needsShopping)
  assert.ok(!plan({ ...s, requests: [] }, s.items[0]).needsShopping)
  const bought = run(s, { type: 'buy', lines: [{ item: i.id, size: 2, packs: 1, extra: null, store: 'Market' }] })
  assert.ok(!plan(bought, bought.items[0]).needsShopping)
  const alternate = s.items.find(x => x.name === 'Toilet paper')!
  alternate.group = s.items[0].group = 'Paper'
  alternate.stock = 0
  assert.ok(plan(s, alternate).needsShopping)
  assert.ok(!plan(s, s.items[0]).needsShopping)
})
test('unknown and unsure are not zero; confirmed zero retains demand', () => {
  const { s, i } = setup()
  assert.equal(plan(s, s.items[4]).reserve, null)
  const unsure = run(s, { type: 'count', item: i.id, previous: i.version, amount: null })
  assert.equal(unsure.items[0].stock, 4)
  assert.equal(unsure.items[0].verified, i.verified)
  assert.equal(plan(unsure, unsure.items[0]).packs, 0)
  const zero = run(unsure, { type: 'count', item: i.id, previous: unsure.items[0].version, amount: 0 })
  assert.equal(plan(zero, zero.items[0]).reserve, -2)
  assert.equal(plan(zero, zero.items[0]).packs, 2)
})
test('a device may reverse its own requests only; recount prevents stale undo', () => {
  const { s, take, i } = setup()
  assert.equal(run(s, { type: 'undo', event: take.request }, otherDevice).requests.length, 0)
  const taken = run(s, take)
  const undo = { type: 'undo', event: taken.items[0].version } as const
  assert.throws(() => run(taken, undo, otherDevice))
  assert.equal(run(taken, undo).items[0].stock, 4)
  const counted = run(taken, { type: 'count', item: i.id, previous: taken.items[0].version, amount: 9 })
  assert.throws(() => run(counted, undo), /supersedes/)
})
test('clearing a confirmed list only cancels requests and can be undone on the other device', () => {
  const { s } = setup()
  const list = run(s, { type: 'request', item: s.items[1].id, note: 'For dinner', amount: 1 })
  const cleared = run(list, { type: 'clear', requests: list.requests }, otherDevice)
  assert.deepEqual(cleared.requests, [])
  assert.deepEqual(cleared.items, list.items)
  const restored = run(cleared, { type: 'undo', event: cleared.undo.at(-1)!.event }, otherDevice)
  assert.deepEqual(restored.requests, list.requests)
})
test('clear rejects a stale confirmation after a new request, edit or partial pickup', () => {
  const { s, take } = setup()
  const clear = { type: 'clear', requests: s.requests } as const
  const changes: Action[] = [
    { type: 'request', item: s.items[1].id, amount: 1, note: '' },
    { type: 'edit', request: take.request, previous: take.request, amount: 3, note: '' },
    { ...take, amount: 1 },
  ]
  for (const change of changes) {
    const updated = run(s, change)
    assert.throws(() => run(updated, clear), /Nothing was cleared/)
  }
})
