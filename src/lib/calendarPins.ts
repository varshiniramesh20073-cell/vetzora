import type { Vaccine } from '../types'

const UNVIEWED_PREFIX = 'vetzora:calendar-unviewed:'
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
export const DEFAULT_REMINDER_TIME = '09:00'

const storageKey = (userId: string) => `${UNVIEWED_PREFIX}${userId}`

/**
 * Converts a pin's local date + time into the exact UTC instant it should fire.
 * Uses the browser's local timezone, matching the wall-clock time the user picked.
 */
export function computeScheduledFor(dueDate?: string, reminderTime?: string): string | undefined {
  if (!dueDate || !ISO_DATE_RE.test(dueDate)) return undefined
  const time = reminderTime && TIME_RE.test(reminderTime) ? reminderTime : DEFAULT_REMINDER_TIME
  const [year, month, day] = dueDate.split('-').map(Number)
  const [hours, minutes] = time.split(':').map(Number)
  const scheduled = new Date(year, month - 1, day, hours, minutes, 0, 0)
  return Number.isNaN(scheduled.getTime()) ? undefined : scheduled.toISOString()
}

/** Computes/normalizes the scheduledFor timestamp for a pin before it is saved. */
export function scheduleFieldsForEntry<T extends { dueDate?: string; reminderTime?: string; reminder?: boolean; givenDate?: string }>(
  entry: T,
): { scheduledFor: string | null } {
  if (entry.reminder === false || entry.givenDate) return { scheduledFor: null }
  return { scheduledFor: computeScheduledFor(entry.dueDate, entry.reminderTime) ?? null }
}

/** Pin IDs the user has not opened in Calendar Records yet, stored per account. */
export function loadUnviewedPinIds(userId: string): string[] {
  if (!userId) return []
  try {
    const raw = localStorage.getItem(storageKey(userId))
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.filter((id): id is string => typeof id === 'string'))]
  } catch {
    return []
  }
}

export function saveUnviewedPinIds(userId: string, ids: string[]) {
  if (!userId) return
  try {
    if (ids.length === 0) localStorage.removeItem(storageKey(userId))
    else localStorage.setItem(storageKey(userId), JSON.stringify(ids))
  } catch { /* storage blocked/full: badge still works in memory for this session */ }
}

/** Number of distinct pinned dates that have at least one unviewed entry. */
export function unviewedPinnedDateCount(records: Vaccine[], unviewedIds: Iterable<string>): number {
  const unviewed = unviewedIds instanceof Set ? unviewedIds : new Set(unviewedIds)
  const dates = new Set<string>()
  for (const record of records) {
    if (unviewed.has(record.id)) dates.add(record.dueDate)
  }
  return dates.size
}
