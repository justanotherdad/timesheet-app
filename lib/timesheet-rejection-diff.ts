import { formatHoursAmount, formatWeekEnding, normalizeTimesheetHours } from '@/lib/utils'

/**
 * Copy of a timesheet at rejection. Stored on weekly_timesheets.rejection_snapshot
 * because a later save deletes the rows and inserts new ones.
 */
export type RejectionSnapshot = {
  version: 1
  week_ending: string
  notes: string | null
  billable: RejectionBillableRow[]
  unbillable: RejectionUnbillableRow[]
}

type DayKey =
  | 'mon_hours'
  | 'tue_hours'
  | 'wed_hours'
  | 'thu_hours'
  | 'fri_hours'
  | 'sat_hours'
  | 'sun_hours'

type HourFields = Record<DayKey, number>

export type RejectionBillableRow = HourFields & {
  po_id: string | null
  client_name: string | null
  po_number: string | null
  task_description: string
  system_name: string | null
  deliverable_name: string | null
  activity_name: string | null
}

export type RejectionUnbillableRow = HourFields & {
  description: string
  notes: string | null
}

/** Matches TimesheetApproverViewScope without importing that module. */
export type RejectionChangeScope =
  | { mode: 'full' }
  | { mode: 'scoped'; poIds: string[] }

export type RejectionChangeSummary = {
  /** False when this rejection has no snapshot (rejected before the column existed, or the value is unreadable). */
  recorded: boolean
  lines: string[]
  /** True when some differences are omitted because they are outside a PO-scoped approver's view. */
  hiddenOutsideView: boolean
}

const DAY_FIELDS: ReadonlyArray<readonly [DayKey, string]> = [
  ['mon_hours', 'Monday'],
  ['tue_hours', 'Tuesday'],
  ['wed_hours', 'Wednesday'],
  ['thu_hours', 'Thursday'],
  ['fri_hours', 'Friday'],
  ['sat_hours', 'Saturday'],
  ['sun_hours', 'Sunday'],
]

type ChangeKind = 'week' | 'notes' | 'billable' | 'unbillable'

type Change = {
  kind: ChangeKind
  text: string
  /** Purchase orders touched by a billable change. Empty when the row has no PO. */
  poIds: string[]
  oldHours: number
  newHours: number
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function text(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.trim()
}

function showText(value: string | null | undefined): string {
  const trimmed = text(value)
  return trimmed || '—'
}

function sameText(a: string | null | undefined, b: string | null | undefined): boolean {
  return text(a) === text(b)
}

function hoursFrom(rec: Record<string, unknown>): HourFields {
  const out = {} as HourFields
  for (const [key] of DAY_FIELDS) {
    out[key] = normalizeTimesheetHours(Number(rec[key]) || 0)
  }
  return out
}

function totalHours(row: HourFields): number {
  return DAY_FIELDS.reduce((sum, [key]) => sum + (Number(row[key]) || 0), 0)
}

function relatedRecord(value: unknown): Record<string, unknown> | null {
  const row = Array.isArray(value) ? value[0] : value
  return asRecord(row)
}

function relatedName(value: unknown): string | null {
  const name = text(relatedRecord(value)?.name)
  return name || null
}

function relatedPoNumber(value: unknown): string | null {
  const poNumber = text(relatedRecord(value)?.po_number)
  return poNumber || null
}

function createdAt(rec: Record<string, unknown> | null): string {
  return typeof rec?.created_at === 'string' ? rec.created_at : ''
}

function sortOrder(rec: Record<string, unknown> | null): number {
  if (!rec || rec.sort_order == null || rec.sort_order === '') return Number.NEGATIVE_INFINITY
  const n = Number(rec.sort_order)
  return Number.isFinite(n) ? n : Number.NEGATIVE_INFINITY
}

function normalizeBillable(raw: unknown): RejectionBillableRow | null {
  const rec = asRecord(raw)
  if (!rec) return null
  const systemName = text(rec.system_name) || relatedName(rec.systems)
  return {
    po_id: text(rec.po_id) || null,
    client_name: text(rec.client_name) || relatedName(rec.sites) || null,
    po_number: text(rec.po_number) || relatedPoNumber(rec.purchase_orders) || null,
    task_description: text(rec.task_description),
    system_name: systemName || null,
    deliverable_name: text(rec.deliverable_name) || relatedName(rec.deliverables) || null,
    activity_name: text(rec.activity_name) || relatedName(rec.activities) || null,
    ...hoursFrom(rec),
  }
}

function normalizeUnbillable(raw: unknown): RejectionUnbillableRow | null {
  const rec = asRecord(raw)
  if (!rec) return null
  return {
    description: text(rec.description),
    notes: text(rec.notes) || null,
    ...hoursFrom(rec),
  }
}

function sortBillableRaw(rows: unknown[]): unknown[] {
  return [...rows].sort((a, b) => {
    const ar = asRecord(a)
    const br = asRecord(b)
    const order = sortOrder(ar) - sortOrder(br)
    if (order !== 0) return order
    return createdAt(ar).localeCompare(createdAt(br))
  })
}

function sortUnbillableRaw(rows: unknown[]): unknown[] {
  return [...rows].sort((a, b) => {
    const ar = asRecord(a)
    const br = asRecord(b)
    const description = text(ar?.description).localeCompare(text(br?.description))
    if (description !== 0) return description
    return createdAt(ar).localeCompare(createdAt(br))
  })
}

/** Build the JSON stored when a timesheet is rejected. Row order matches the detail page. */
export function buildRejectionSnapshot(input: {
  weekEnding: string | null | undefined
  notes: string | null | undefined
  billable: unknown[]
  unbillable: unknown[]
}): RejectionSnapshot {
  return {
    version: 1,
    week_ending: text(input.weekEnding).slice(0, 10),
    notes: text(input.notes) || null,
    billable: sortBillableRaw(input.billable)
      .map(normalizeBillable)
      .filter((row): row is RejectionBillableRow => row !== null),
    unbillable: sortUnbillableRaw(input.unbillable)
      .map(normalizeUnbillable)
      .filter((row): row is RejectionUnbillableRow => row !== null),
  }
}

export function parseRejectionSnapshot(value: unknown): RejectionSnapshot | null {
  const rec = asRecord(value)
  if (!rec || !Array.isArray(rec.billable) || !Array.isArray(rec.unbillable)) return null
  return {
    version: 1,
    week_ending: text(rec.week_ending).slice(0, 10),
    notes: text(rec.notes) || null,
    billable: rec.billable
      .map(normalizeBillable)
      .filter((row): row is RejectionBillableRow => row !== null),
    unbillable: rec.unbillable
      .map(normalizeUnbillable)
      .filter((row): row is RejectionUnbillableRow => row !== null),
  }
}

function formatWeek(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value || '—'
  try {
    return formatWeekEnding(value)
  } catch {
    return value
  }
}

function hourList(row: HourFields): string[] {
  const parts: string[] = []
  for (const [key, label] of DAY_FIELDS) {
    if (row[key] !== 0) parts.push(`${label} ${formatHoursAmount(row[key])}`)
  }
  return parts
}

function billableIdentity(row: RejectionBillableRow): string {
  const parts = [
    `Client ${showText(row.client_name)}`,
    `PO ${showText(row.po_number)}`,
    `Task ${showText(row.task_description)}`,
  ]
  const hours = hourList(row)
  parts.push(hours.length > 0 ? hours.join('; ') : 'no hours')
  return parts.join('; ')
}

function unbillableIdentity(row: RejectionUnbillableRow): string {
  const parts = [`Type ${showText(row.description)}`, `Note ${showText(row.notes)}`]
  const hours = hourList(row)
  if (hours.length > 0) parts.push(hours.join('; '))
  return parts.join('; ')
}

function pushTextChange(
  parts: string[],
  label: string,
  before: string | null | undefined,
  after: string | null | undefined
) {
  if (sameText(before, after)) return
  parts.push(`${label} ${showText(before)} → ${showText(after)}`)
}

function pushHourChanges(parts: string[], before: HourFields, after: HourFields) {
  for (const [key, label] of DAY_FIELDS) {
    if (before[key] === after[key]) continue
    parts.push(`${label} ${formatHoursAmount(before[key])} → ${formatHoursAmount(after[key])}`)
  }
}

function poIdsOf(before: string | null, after: string | null): string[] {
  const ids: string[] = []
  if (before) ids.push(before)
  if (after && after !== before) ids.push(after)
  return ids
}

function diffBillable(before: RejectionBillableRow, after: RejectionBillableRow, rowNumber: number): Change | null {
  const parts: string[] = []
  pushTextChange(parts, 'Client', before.client_name, after.client_name)
  pushTextChange(parts, 'PO', before.po_number, after.po_number)
  pushTextChange(parts, 'Task', before.task_description, after.task_description)
  pushTextChange(parts, 'System', before.system_name, after.system_name)
  pushTextChange(parts, 'Deliverable', before.deliverable_name, after.deliverable_name)
  pushTextChange(parts, 'Activity', before.activity_name, after.activity_name)
  pushHourChanges(parts, before, after)
  if (parts.length === 0) return null
  return {
    kind: 'billable',
    text: `Billable row ${rowNumber}: ${parts.join('; ')}`,
    poIds: poIdsOf(before.po_id, after.po_id),
    oldHours: totalHours(before),
    newHours: totalHours(after),
  }
}

function diffUnbillable(
  before: RejectionUnbillableRow,
  after: RejectionUnbillableRow,
  rowNumber: number
): Change | null {
  const parts: string[] = []
  pushTextChange(parts, 'Type', before.description, after.description)
  pushTextChange(parts, 'Note', before.notes, after.notes)
  pushHourChanges(parts, before, after)
  if (parts.length === 0) return null
  return {
    kind: 'unbillable',
    text: `Non-billable row ${rowNumber}: ${parts.join('; ')}`,
    poIds: [],
    oldHours: totalHours(before),
    newHours: totalHours(after),
  }
}

function compareRows<T>(
  before: T[],
  after: T[],
  diffPair: (before: T, after: T, rowNumber: number) => Change | null,
  added: (row: T, rowNumber: number) => Change,
  removed: (row: T, rowNumber: number) => Change
): Change[] {
  const changes: Change[] = []
  const count = Math.max(before.length, after.length)
  for (let i = 0; i < count; i++) {
    const rowNumber = i + 1
    const oldRow = before[i]
    const newRow = after[i]
    if (oldRow && newRow) {
      const change = diffPair(oldRow, newRow, rowNumber)
      if (change) changes.push(change)
    } else if (newRow) {
      changes.push(added(newRow, rowNumber))
    } else if (oldRow) {
      changes.push(removed(oldRow, rowNumber))
    }
  }
  return changes
}

function collectChanges(
  snapshot: RejectionSnapshot,
  current: {
    weekEnding: string | null | undefined
    notes: string | null | undefined
    billable: RejectionBillableRow[]
    unbillable: RejectionUnbillableRow[]
  }
): Change[] {
  const changes: Change[] = []
  const beforeWeek = snapshot.week_ending
  const afterWeek = text(current.weekEnding).slice(0, 10)
  if (beforeWeek !== afterWeek) {
    changes.push({
      kind: 'week',
      text: `Week ending: ${formatWeek(beforeWeek)} → ${formatWeek(afterWeek)}`,
      poIds: [],
      oldHours: 0,
      newHours: 0,
    })
  }
  if (!sameText(snapshot.notes, current.notes)) {
    changes.push({
      kind: 'notes',
      text: `Notes: ${showText(snapshot.notes)} → ${showText(text(current.notes) || null)}`,
      poIds: [],
      oldHours: 0,
      newHours: 0,
    })
  }
  changes.push(
    ...compareRows(
      snapshot.billable,
      current.billable,
      diffBillable,
      (row, rowNumber) => ({
        kind: 'billable',
        text: `Billable row ${rowNumber} added: ${billableIdentity(row)}`,
        poIds: row.po_id ? [row.po_id] : [],
        oldHours: 0,
        newHours: totalHours(row),
      }),
      (row, rowNumber) => ({
        kind: 'billable',
        text: `Billable row ${rowNumber} removed: ${billableIdentity(row)}`,
        poIds: row.po_id ? [row.po_id] : [],
        oldHours: totalHours(row),
        newHours: 0,
      })
    ),
    ...compareRows(
      snapshot.unbillable,
      current.unbillable,
      diffUnbillable,
      (row, rowNumber) => ({
        kind: 'unbillable',
        text: `Non-billable row ${rowNumber} added: ${unbillableIdentity(row)}`,
        poIds: [],
        oldHours: 0,
        newHours: totalHours(row),
      }),
      (row, rowNumber) => ({
        kind: 'unbillable',
        text: `Non-billable row ${rowNumber} removed: ${unbillableIdentity(row)}`,
        poIds: [],
        oldHours: totalHours(row),
        newHours: 0,
      })
    )
  )
  return changes
}

/**
 * Scoped approvers only see charged rows on their POs. Hide everything else,
 * including a PO change that moves a row into or out of their set, so the note
 * does not name work they are not allowed to see.
 */
function isVisible(change: Change, scope: RejectionChangeScope): boolean {
  if (scope.mode === 'full') return true
  if (change.kind === 'week') return true
  if (change.kind !== 'billable') return false
  if (change.poIds.length === 0) return false
  const allowed = new Set(scope.poIds)
  if (!change.poIds.every((id) => allowed.has(id))) return false
  return change.oldHours > 0 || change.newHours > 0
}

export function describeRejectionChanges(input: {
  snapshot: unknown
  weekEnding: string | null | undefined
  notes: string | null | undefined
  billable: unknown[]
  unbillable: unknown[]
  scope: RejectionChangeScope
}): RejectionChangeSummary {
  const snapshot = parseRejectionSnapshot(input.snapshot)
  if (!snapshot) return { recorded: false, lines: [], hiddenOutsideView: false }

  const changes = collectChanges(snapshot, {
    weekEnding: input.weekEnding,
    notes: input.notes,
    billable: sortBillableRaw(input.billable)
      .map(normalizeBillable)
      .filter((row): row is RejectionBillableRow => row !== null),
    unbillable: sortUnbillableRaw(input.unbillable)
      .map(normalizeUnbillable)
      .filter((row): row is RejectionUnbillableRow => row !== null),
  })
  const lines = changes.filter((change) => isVisible(change, input.scope)).map((change) => change.text)
  const hiddenOutsideView = changes.some((change) => !isVisible(change, input.scope))
  return { recorded: true, lines, hiddenOutsideView }
}
