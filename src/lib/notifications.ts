import type { AppNotification, Pet, Vaccine } from '../types'
import { computeScheduledFor, DEFAULT_REMINDER_TIME } from './calendarPins'
import { formatDate, formatTimeLabel, todayISO } from './utils'

const STORAGE_PREFIX = 'vetzora:notifications:'
const DISMISSED_PREFIX = 'vetzora:notifications-dismissed:'
const REMINDER_TIME_PREFIX = 'vetzora:reminder-time:'
const PENDING_CLAIMS_PREFIX = 'vetzora:reminder-claims:'
const MAX_STORED = 80
const REMOTE_NOTIFIED_PREFIX = 'vetzora:remote-notified:'
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/** Vetzora app icon used for browser notifications. */
export const NOTIFICATION_ICON = `${import.meta.env.BASE_URL}icons/icon-192.png`

export type BrowserNotificationPermission = NotificationPermission | 'unsupported'

const storageKey = (userId: string) => `${STORAGE_PREFIX}${userId}`
const dismissedStorageKey = (userId: string) => `${DISMISSED_PREFIX}${userId}`
const pendingClaimsStorageKey = (userId: string) => `${PENDING_CLAIMS_PREFIX}${userId}`

const pad = (n: number) => String(n).padStart(2, '0')

function isNotification(value: unknown): value is AppNotification {
  if (!value || typeof value !== 'object') return false
  const n = value as Partial<AppNotification>
  return typeof n.id === 'string' &&
    (n.kind === 'welcome' || n.kind === 'vaccine' || n.kind === 'alert_comment' || n.kind === 'post_comment' || n.kind === 'follow' || n.kind === 'message') &&
    typeof n.title === 'string' && typeof n.message === 'string' && typeof n.createdAt === 'string'
}

/** Ids of server notifications already shown as a browser notification on this device. */
export function loadRemoteNotified(userId: string): Set<string> {
  if (!userId) return new Set()
  try {
    const raw = localStorage.getItem(`${REMOTE_NOTIFIED_PREFIX}${userId}`)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((id): id is string => typeof id === 'string'))
  } catch {
    return new Set()
  }
}

export function saveRemoteNotified(userId: string, ids: Set<string>) {
  if (!userId) return
  try {
    localStorage.setItem(`${REMOTE_NOTIFIED_PREFIX}${userId}`, JSON.stringify([...ids].slice(-MAX_STORED * 2)))
  } catch { /* storage blocked: the in-memory set still prevents repeats this session */ }
}

export function loadNotifications(userId: string): AppNotification[] {
  if (!userId) return []
  try {
    const raw = localStorage.getItem(storageKey(userId))
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isNotification)
  } catch {
    return []
  }
}

export function saveNotifications(userId: string, notifications: AppNotification[]) {
  if (!userId) return
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(notifications.slice(0, MAX_STORED)))
  } catch { /* storage blocked/full: notifications still live in memory for this session */ }
}

function loadDismissedIds(userId: string): Set<string> {
  if (!userId) return new Set()
  try {
    const raw = localStorage.getItem(dismissedStorageKey(userId))
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((id): id is string => typeof id === 'string'))
  } catch {
    return new Set()
  }
}

function saveDismissedIds(userId: string, ids: Set<string>) {
  if (!userId) return
  try {
    localStorage.setItem(dismissedStorageKey(userId), JSON.stringify([...ids].slice(-MAX_STORED * 2)))
  } catch { /* storage blocked/full: deletion still holds in memory for this session */ }
}

/** Remembers a deleted notification so vaccine reminder syncing never re-creates it. */
export function dismissNotification(userId: string, id: string) {
  if (!userId) return
  const ids = loadDismissedIds(userId)
  if (ids.has(id)) return
  ids.add(id)
  saveDismissedIds(userId, ids)
}

export function clearNotifications(userId: string) {
  if (!userId) return
  try {
    localStorage.removeItem(storageKey(userId))
    localStorage.removeItem(dismissedStorageKey(userId))
    localStorage.removeItem(pendingClaimsStorageKey(userId))
  } catch { /* ignore */ }
}

/** Vaccine ids whose reminder was delivered/dismissed locally but not yet claimed on the server. */
export function loadPendingReminderClaims(userId: string): string[] {
  if (!userId) return []
  try {
    const raw = localStorage.getItem(pendingClaimsStorageKey(userId))
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.filter((id): id is string => typeof id === 'string'))]
  } catch {
    return []
  }
}

export function savePendingReminderClaims(userId: string, ids: string[]) {
  if (!userId) return
  try {
    if (ids.length === 0) localStorage.removeItem(pendingClaimsStorageKey(userId))
    else localStorage.setItem(pendingClaimsStorageKey(userId), JSON.stringify([...new Set(ids)]))
  } catch { /* storage blocked: retry still happens in memory for this session */ }
}

export function isValidReminderTime(value?: string | null): value is string {
  return typeof value === 'string' && TIME_RE.test(value)
}

export function nowTimeHM() {
  const d = new Date()
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** The user's saved "always use this time" reminder preference, or an empty string. */
export function loadPreferredReminderTime(userId?: string): string {
  if (!userId) return ''
  try {
    const saved = localStorage.getItem(`${REMINDER_TIME_PREFIX}${userId}`)
    return isValidReminderTime(saved) ? saved : ''
  } catch {
    return ''
  }
}

export function savePreferredReminderTime(userId: string | undefined, time: string) {
  if (!userId || !isValidReminderTime(time)) return
  try { localStorage.setItem(`${REMINDER_TIME_PREFIX}${userId}`, time) } catch { /* ignore */ }
}

export function clearPreferredReminderTime(userId: string) {
  if (!userId) return
  try { localStorage.removeItem(`${REMINDER_TIME_PREFIX}${userId}`) } catch { /* ignore */ }
}

export function isNotificationDelivered(
  notification: AppNotification,
  today = todayISO(),
  currentTime = nowTimeHM(),
  now = Date.now(),
) {
  // Calendar/vaccine reminders fire once at their exact scheduled instant. Once marked
  // delivered (or opened/dismissed) they stay delivered and can never fire again.
  if (notification.scheduledFor) {
    const scheduled = Date.parse(notification.scheduledFor)
    if (Number.isFinite(scheduled)) {
      return notification.reminderSent === true || Boolean(notification.deliveredAt) || now >= scheduled
    }
  }
  if (notification.reminderSent || notification.deliveredAt) return true
  if (!notification.remindOn) return true
  if (notification.remindOn !== today) return notification.remindOn < today
  if (!notification.remindTime) return true
  return notification.remindTime <= currentTime
}

export function isNotificationUnread(
  notification: AppNotification,
  today = todayISO(),
  currentTime = nowTimeHM(),
  now = Date.now(),
) {
  return isNotificationDelivered(notification, today, currentTime, now) && !notification.readAt
}

/**
 * Adds the one-time welcome notification right after signup. The ID is stable
 * so calling this twice never creates duplicate greetings.
 */
export function ensureWelcomeNotification(userId: string): AppNotification[] {
  const existing = loadNotifications(userId)
  if (existing.some((n) => n.kind === 'welcome')) return existing
  if (loadDismissedIds(userId).has('welcome')) return existing
  const welcome: AppNotification = {
    id: 'welcome',
    kind: 'welcome',
    title: 'Welcome to Vetzora!',
    message: 'Add your pet to start tracking vaccines and emergency QR tags.',
    createdAt: new Date().toISOString(),
  }
  const next = [welcome, ...existing]
  saveNotifications(userId, next)
  try {
    window.dispatchEvent(new CustomEvent('vetzora:notifications-updated', { detail: { userId } }))
  } catch { /* ignore */ }
  return next
}

function normalizeScheduledFor(vaccine: Vaccine, reminderTime: string): string | undefined {
  if (typeof vaccine.scheduledFor === 'string' && vaccine.scheduledFor) {
    const parsed = Date.parse(vaccine.scheduledFor)
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString()
  }
  return computeScheduledFor(vaccine.dueDate, reminderTime)
}

function buildVaccineReminders(vaccines: Vaccine[], pets: Pet[]): AppNotification[] {
  const petNames = new Map(pets.map((pet) => [pet.id, pet.name]))
  const now = new Date().toISOString()
  const reminders: AppNotification[] = []

  for (const vaccine of vaccines) {
    if (vaccine.givenDate || vaccine.reminder === false) continue
    if (!ISO_DATE_RE.test(vaccine.dueDate ?? '')) continue
    const petName = petNames.get(vaccine.petId) ?? 'Your pet'
    const dueText = formatDate(vaccine.dueDate)
    const reminderTime = isValidReminderTime(vaccine.reminderTime)
      ? vaccine.reminderTime
      : DEFAULT_REMINDER_TIME
    const scheduledFor = normalizeScheduledFor(vaccine, reminderTime)
    if (!scheduledFor) continue
    const emoji = typeof vaccine.emoji === 'string' && vaccine.emoji.trim() ? vaccine.emoji.trim().slice(0, 16) : undefined

    // Exactly one reminder at the pinned date + time; no early or repeated alerts.
    // The scheduled instant is part of the id so editing a pin's date/time after
    // dismissing an older reminder schedules a fresh one instead of staying muted.
    reminders.push({
      id: `vaccine:${vaccine.id}:${scheduledFor}`,
      kind: 'vaccine',
      title: `${vaccine.name} reminder`,
      message: `${petName}'s ${vaccine.name} is due ${dueText} at ${formatTimeLabel(reminderTime)}.`,
      createdAt: now,
      remindOn: vaccine.dueDate,
      remindTime: reminderTime,
      scheduledFor,
      reminderSent: false,
      deliveredAt: undefined,
      vaccineId: vaccine.id,
      petId: vaccine.petId,
      petName,
      vaccineName: vaccine.name,
      emoji,
      dueDate: vaccine.dueDate,
    })
  }

  return reminders.sort((a, b) =>
    (a.scheduledFor ?? '').localeCompare(b.scheduledFor ?? '') ||
    (a.dueDate ?? '').localeCompare(b.dueDate ?? '') ||
    a.id.localeCompare(b.id))
}

function sameNotification(a: AppNotification, b: AppNotification) {
  return a.id === b.id && a.kind === b.kind && a.title === b.title && a.message === b.message &&
    a.createdAt === b.createdAt && a.remindOn === b.remindOn && a.remindTime === b.remindTime &&
    a.scheduledFor === b.scheduledFor && a.reminderSent === b.reminderSent && a.deliveredAt === b.deliveredAt &&
    a.readAt === b.readAt && a.browserNotifiedAt === b.browserNotifiedAt && a.vaccineId === b.vaccineId &&
    a.petId === b.petId && a.petName === b.petName && a.vaccineName === b.vaccineName &&
    a.emoji === b.emoji && a.dueDate === b.dueDate
}

function sameList(a: AppNotification[], b: AppNotification[]) {
  return a.length === b.length && a.every((item, index) => sameNotification(item, b[index]))
}

/**
 * Keeps one exact-time reminder per pending pinned entry. Existing read/delivered
 * state is preserved unless the pin's date or time changed. The server's
 * reminderSent flag prevents re-creating a reminder that was already delivered
 * on another tab/device.
 */
export function syncVaccineReminders(
  userId: string,
  vaccines: Vaccine[],
  pets: Pet[],
  today = todayISO(),
  now = Date.now(),
): AppNotification[] | null {
  const existing = loadNotifications(userId)
  const dismissed = loadDismissedIds(userId)
  const previousById = new Map(existing.filter((n) => n.kind === 'vaccine').map((n) => [n.id, n]))
  const vaccineById = new Map(vaccines.map((vaccine) => [vaccine.id, vaccine]))
  const freshById = new Map(buildVaccineReminders(vaccines, pets).map((fresh) => [fresh.id, fresh]))
  const next: AppNotification[] = existing.filter((n) => n.kind === 'welcome' && !dismissed.has(n.id))

  for (const [id, fresh] of freshById) {
    if (dismissed.has(id)) continue
    const previous = previousById.get(id)
    const vaccine = fresh.vaccineId ? vaccineById.get(fresh.vaccineId) : undefined
    const serverDelivered = vaccine?.reminderSent === true

    if (serverDelivered) {
      // Keep an existing local copy (for the bell history) but never schedule it again.
      if (!previous) continue
      const serverDeliveredAt = typeof vaccine.deliveredAt === 'string' && vaccine.deliveredAt
        ? vaccine.deliveredAt
        : undefined
      next.push({
        ...fresh,
        createdAt: previous.createdAt,
        readAt: previous.readAt,
        browserNotifiedAt: previous.browserNotifiedAt,
        deliveredAt: previous.deliveredAt ?? serverDeliveredAt ?? previous.browserNotifiedAt ?? previous.readAt ?? fresh.scheduledFor,
        reminderSent: true,
      })
      continue
    }

    if (!previous) {
      // Never create retroactive reminders for pins that were already missed.
      const scheduledMs = fresh.scheduledFor ? Date.parse(fresh.scheduledFor) : NaN
      const missed = Number.isFinite(scheduledMs) ? scheduledMs < now : (fresh.dueDate ?? '') < today
      if (missed) continue
      next.push(fresh)
      continue
    }

    const changed = previous.scheduledFor !== fresh.scheduledFor || previous.remindOn !== fresh.remindOn ||
      previous.remindTime !== fresh.remindTime || previous.dueDate !== fresh.dueDate ||
      previous.title !== fresh.title || previous.message !== fresh.message ||
      previous.petName !== fresh.petName || previous.vaccineName !== fresh.vaccineName ||
      previous.emoji !== fresh.emoji
    next.push({
      ...fresh,
      createdAt: previous.createdAt,
      readAt: changed ? undefined : previous.readAt,
      browserNotifiedAt: changed ? undefined : previous.browserNotifiedAt,
      deliveredAt: changed ? undefined : previous.deliveredAt,
      reminderSent: changed ? false : (previous.reminderSent ?? false),
    })
  }

  if (sameList(existing, next)) return null
  saveNotifications(userId, next)
  return next
}

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  return Notification.permission
}

let registrationPromise: Promise<ServiceWorkerRegistration | null> | null = null

interface PeriodicSyncLike {
  register?: (tag: string, options: { minInterval: number }) => Promise<void>
}

/** Registers the notifications-only service worker and enables periodic background checks when supported. */
export function getNotificationRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return Promise.resolve(null)
  if (!registrationPromise) {
    const scope = import.meta.env.BASE_URL || '/'
    registrationPromise = navigator.serviceWorker.register(`${scope}sw.js`, { scope })
      .then((registration) => {
        const periodic = (registration as ServiceWorkerRegistration & { periodicSync?: PeriodicSyncLike }).periodicSync
        if (periodic?.register) {
          periodic.register('vetzora-reminders', { minInterval: 15 * 60 * 1000 }).catch(() => {})
        }
        return registration
      })
      .catch(() => {
        // Allow a later attempt (for example after the user comes back online).
        registrationPromise = null
        return null
      })
  }
  return registrationPromise
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (getBrowserNotificationPermission() === 'unsupported') return 'unsupported'
  try {
    const result = await Notification.requestPermission()
    if (result === 'granted') void getNotificationRegistration()
    return result
  } catch {
    return getBrowserNotificationPermission()
  }
}

function notificationUrl(notification: AppNotification) {
  const route = notification.kind === 'welcome'
    ? 'addpet'
    : notification.kind === 'alert_comment' || notification.kind === 'post_comment' || notification.kind === 'follow' || notification.kind === 'message'
      ? 'community'
      : 'vaccination'
  return `${window.location.origin}${import.meta.env.BASE_URL}#/${route}`
}

/** Shows a native browser notification via the service worker, falling back to the Notification constructor. */
export async function showBrowserNotification(notification: AppNotification): Promise<boolean> {
  if (getBrowserNotificationPermission() !== 'granted') return false
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false

  const url = notificationUrl(notification)
  const options: NotificationOptions = {
    body: notification.message,
    icon: NOTIFICATION_ICON,
    badge: NOTIFICATION_ICON,
    tag: notification.id,
    data: { url, notificationId: notification.id },
  }

  try {
    const registration = await getNotificationRegistration()
    if (registration) {
      await registration.showNotification(notification.title, options)
      return true
    }
  } catch {
    /* fall through to the page Notification API */
  }

  try {
    const fallback = new Notification(notification.title, options)
    fallback.onclick = () => {
      window.focus()
      window.location.assign(url)
      fallback.close()
    }
    return true
  } catch {
    return false
  }
}
