import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, command, empty, plan, type Action, type Device, type State } from '../src/model'

const member: Device = { name: 'Member', id: crypto.randomUUID(), role: 'member' }
const display: Device = { name: 'Display', id: crypto.randomUUID(), role: 'display' }
function run(s: State, action: Action, device = member) {
  return apply(s, command.parse({ id: crypto.randomUUID(), action }), device, Date.now())
}
function setup() {
  const base = run(empty(), { type: 'demo' })
  const i = base.items[0]
  const request = { type: 'request', item: i.id, amount: 2, note: '' } as const
  const s = run(base, request, display)
  const take = { type: 'take', item: i.id, counted: i.counted, request: s.requests[0].id, amount: 2 } as const
  return { base, s, i, request, take }
}
test('archive preserves counts, protects open work and rejects stale offline actions', () => {
  const { base, s, i, request, take } = setup()
  const archive = { type: 'archive', item: i.id, previous: i.version, archived: true } as const
  const purchase: Action = { type: 'buy', lines: [{ item: i.id, extra: null, store: 'Club Market', packs: 1, size: 12 }] }
  assert.throws(() => run(s, archive), /Resolve open/)
  assert.throws(() => run(run(base, purchase), archive), /put away/)
  assert.throws(() => run(base, archive, display), /display/)
  const hidden = run(base, archive)
  assert.throws(() => run(hidden, request, display), /Restore/)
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
  const canceled = run(s, { type: 'edit', request: take.request, previous: take.request, amount: 0, note: '' }, display)
  const replacement = run(canceled, request)
  const taken = run(replacement, take)
  assert.equal(taken.items[0].stock, 2)
  assert.deepEqual(taken.requests, replacement.requests)
  const counted = run(s, { type: 'count', item: i.id, previous: i.version, amount: 4 })
  assert.throws(() => run(counted, take), /newer count/)
  assert.throws(() => run(s, { ...take, amount: 5 }), /Verify/)
  assert.throws(() => run(s, request), /Already requested/)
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
test('display may reverse its own requests only; recount prevents stale undo', () => {
  const { s, take, i } = setup()
  assert.throws(() => run(s, take, display), /only manage requests/)
  assert.equal(run(s, { type: 'undo', event: take.request }, display).requests.length, 0)
  const taken = run(s, take)
  const undo = { type: 'undo', event: taken.items[0].version } as const
  assert.throws(() => run(taken, undo, display))
  assert.equal(run(taken, undo).items[0].stock, 4)
  const counted = run(taken, { type: 'count', item: i.id, previous: taken.items[0].version, amount: 9 })
  assert.throws(() => run(counted, undo), /supersedes/)
})
test('clearing a confirmed list only cancels requests and can be undone on the display', () => {
  const { s } = setup()
  const list = run(s, { type: 'request', item: s.items[1].id, note: 'For dinner', amount: 1 })
  const cleared = run(list, { type: 'clear', requests: list.requests }, display)
  assert.deepEqual(cleared.requests, [])
  assert.deepEqual(cleared.items, list.items)
  const restored = run(cleared, { type: 'undo', event: cleared.undo.at(-1)!.event }, display)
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
