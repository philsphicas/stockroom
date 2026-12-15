import { z } from 'zod'
import type { Item, State } from './model'

export const categories = ['Pantry', 'Refrigerator', 'Freezer', 'Drinks', 'Household', 'Personal care', 'Other'] as const
const row = z.object({
  costco: z.string().regex(/^\d{0,30}$/),
  sourceId: z.string().trim().min(1).max(120).optional(),
  name: z.string().trim().min(1).max(100),
  category: z.enum(categories).optional(),
  spec: z.string().trim().max(400).optional(),
  lastPurchase: z.string().date().optional(),
  receipts: z.number().int().nonnegative().safe().optional(),
  shelf: z.string().trim().max(400).optional(),
  photo: z.string().uuid().optional(),
  placeholderVersion: z.string().uuid().optional(),
  catalogOnly: z.boolean().optional(),
}).strict()
const identified = (r: z.infer<typeof row>) => !!r.costco !== !!r.sourceId
export const catalogRows = z.array(row.refine(identified, 'Supply either a Costco number or a source ID.')).min(1).max(1000)
export const catalogFiles = z.array(row.extend({
  photoFile: z.string().regex(/^[^/\\]+\.jpe?g$/i).optional(),
}).refine(r => identified(r) && !(r.photoFile && r.photo), 'Check product and photo identifiers.')).min(1).max(1000)
export type CatalogRow = z.infer<typeof row>
export type Evidence = Pick<CatalogRow, 'sourceId' | 'lastPurchase' | 'receipts' | 'shelf'> & {
  managed?: ('name' | 'category' | 'spec')[]
}
export const tracked = (i: Item) => !i.archived && (!i.tracking || i.tracking === 'tracked')
export const undecided = (i: Item) => !i.archived && (i.tracking === 'review' || i.tracking === 'later')

export function priority(i: Item, today: Date) {
  if (i.category === 'Freezer' || i.category === 'Refrigerator' || i.tracking === 'later') return false
  const start = new Date(Date.UTC(today.getFullYear(), today.getMonth() - 5, 0))
  start.setUTCDate(Math.min(today.getDate(), start.getUTCDate()))
  return !!i.evidence?.shelf || (i.evidence?.lastPurchase ?? '') >= start.toISOString().slice(0, 10)
}
export function byEvidence(a: Item, b: Item) {
  return Number(a.tracking === 'later') - Number(b.tracking === 'later') ||
    Number(!!b.evidence?.shelf) - Number(!!a.evidence?.shelf) ||
    (b.evidence?.lastPurchase ?? '').localeCompare(a.evidence?.lastPurchase ?? '') ||
    (b.evidence?.receipts ?? 0) - (a.evidence?.receipts ?? 0) || a.name.localeCompare(b.name)
}

// Run on a copy for the file preview and again against the same household revision on the Worker.
export function mergeCatalog(s: State, rows: CatalogRow[], event: string, now: number) {
  const seen = new Set<string>()
  let added = 0, changed = 0, review = 0
  for (const [n, r] of rows.entries()) {
    const key = r.costco ? `costco:${r.costco}` : `source:${r.sourceId}`
    const matches = s.items.filter(i => r.costco ? i.costco === r.costco : i.evidence?.sourceId === r.sourceId)
    if (seen.has(key) || matches.length > 1) throw new Error(`Ambiguous product on row ${n + 1}. Check duplicate identifiers.`)
    seen.add(key)
    const [i] = matches
    const { sourceId, lastPurchase, receipts, shelf } = r
    const evidence: Evidence = { ...i?.evidence, sourceId, lastPurchase: lastPurchase ?? i?.evidence?.lastPurchase,
      receipts: receipts ?? i?.evidence?.receipts, shelf: shelf ?? i?.evidence?.shelf }
    const tracking = r.catalogOnly ? 'catalog' : 'review'
    if (!i) {
      if (r.placeholderVersion) throw new Error(`Missing expected placeholder on row ${n + 1}. Check the identifier.`)
      const id = event.slice(0, -4) + n.toString(16).padStart(4, '0')
      if (s.items.some(i => i.id === id)) throw new Error('Product ID already exists.')
      evidence.managed = ['name', 'category', 'spec']
      s.items.push({ id, name: r.name, costco: r.costco, category: r.category, spec: r.spec, evidence, tracking,
        unit: 'item', usual: 1, options: [{ store: r.costco ? 'Costco' : 'Other', size: 1 }], photo: r.photo ?? null,
        aliases: '', upc: '', outer: false, url: '', stock: null, counted: null, verified: null, check: false,
        threshold: null, target: null, version: event, updated: now })
      added++
      if (!r.catalogOnly) review++
      continue
    }
    const before = JSON.stringify(i)
    if (!i.tracking && !i.evidence && !i.archived && i.version === r.placeholderVersion && i.stock === null &&
        !i.precision && !i.check && !i.counted && !i.verified && !i.packaging && !i.group && i.threshold === null &&
        i.target === null && !s.requests.some(x => x.item === i.id) && !s.purchases.some(x => x.item === i.id)) {
      i.tracking = tracking
      evidence.managed = ['name', 'category', 'spec']
      if (!r.catalogOnly) review++
    }
    for (const field of evidence.managed ?? []) {
      if (r[field] !== undefined) Object.assign(i, { [field]: r[field] })
    }
    i.evidence = evidence
    if (!i.photo && r.photo) i.photo = r.photo
    if (JSON.stringify(i) !== before) {
      i.version = event
      i.updated = now
      changed++
    }
  }
  // Leave room in D1's 2 MB event row for subsequent actions and reversal history.
  if (new TextEncoder().encode(JSON.stringify(s)).length > 1_700_000)
    throw new Error('Catalog exceeds household storage capacity. Reduce the imported data before applying.')
  return { added, changed, review }
}
