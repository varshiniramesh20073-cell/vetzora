import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AppNotification } from '../types'
import { api } from '../lib/api'
import {
  dismissNotification,
  getBrowserNotificationPermission,
  getNotificationRegistration,
  isNotificationDelivered,
  isNotificationUnread,
  loadNotifications,
  loadPendingReminderClaims,
  loadRemoteNotified,
  saveRemoteNotified,
  requestBrowserNotificationPermission,
  saveNotifications,
  savePendingReminderClaims,
  showBrowserNotification,
  syncVaccineReminders,
  type BrowserNotificationPermission,
} from '../lib/notifications'
import { todayISO } from '../lib/utils'
import { usePets } from './PetContext'

interface NotificationContextValue {
  notifications: AppNotification[]
  unreadCount: number
  permission: BrowserNotificationPermission
  requestPermission: () => Promise<BrowserNotificationPermission>
  markRead: (id: string) => void
  markAllRead: () => void
  deleteNotification: (id: string) => void
}

const NotificationContext = createContext<NotificationContextValue | null>(null)

export function useNotifications() {
  const ctx = useContext(NotificationContext)
  if (!ctx) throw new Error('useNotifications must be used inside NotificationProvider')
  return ctx
}

/** Mount inside PetProvider so vaccine reminders stay in sync with the user's pets/vaccines. */
export function NotificationProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const { pets, vaccines, claimVaccineReminder } = usePets()
  const [today, setToday] = useState(todayISO)
  const [localNotifications, setLocalNotifications] = useState<AppNotification[]>(() => loadNotifications(userId))
  // Server-stored notifications (for example comments on the user's newborn alerts).
  const [remoteNotifications, setRemoteNotifications] = useState<AppNotification[]>([])
  const [permission, setPermission] = useState<BrowserNotificationPermission>(() => getBrowserNotificationPermission())
  const [checkTick, setCheckTick] = useState(0)
  const claimingRef = useRef(new Set<string>())
  const claimReminderRef = useRef(claimVaccineReminder)
  claimReminderRef.current = claimVaccineReminder
  const localNotificationsRef = useRef(localNotifications)
  localNotificationsRef.current = localNotifications
  const pendingClaimsRef = useRef<Set<string>>(new Set(loadPendingReminderClaims(userId)))
  const flushingClaimsRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)
  const remoteNotifiedRef = useRef<Set<string>>(loadRemoteNotified(userId))

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    remoteNotifiedRef.current = loadRemoteNotified(userId)
  }, [userId])

  const queueReminderClaim = useCallback((vaccineId: string) => {
    if (!vaccineId) return
    pendingClaimsRef.current.add(vaccineId)
    savePendingReminderClaims(userId, [...pendingClaimsRef.current])
  }, [userId])

  useEffect(() => {
    pendingClaimsRef.current = new Set(loadPendingReminderClaims(userId))
    flushingClaimsRef.current.clear()
  }, [userId])

  // Retry server delivery claims that failed while offline (including dismissing a
  // future reminder without a connection) so no other tab/device can deliver it again.
  useEffect(() => {
    const pending = [...pendingClaimsRef.current].filter((id) => !flushingClaimsRef.current.has(id))
    if (pending.length === 0) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    void (async () => {
      for (const vaccineId of pending) {
        if (!mountedRef.current) return
        if (flushingClaimsRef.current.has(vaccineId)) continue
        flushingClaimsRef.current.add(vaccineId)
        try {
          const result = await claimReminderRef.current(vaccineId)
          if (result) {
            pendingClaimsRef.current.delete(vaccineId)
            savePendingReminderClaims(userId, [...pendingClaimsRef.current])
          }
        } finally {
          flushingClaimsRef.current.delete(vaccineId)
        }
      }
    })()
  }, [vaccines, localNotifications, checkTick, userId])

  // Sync one exact-time reminder per pinned calendar entry whenever data/date changes.
  useEffect(() => {
    const next = syncVaccineReminders(userId, vaccines, pets, today)
    if (next) setLocalNotifications(next)
  }, [userId, vaccines, pets, today])

  // Keep the panel fresh if the welcome notification is created while mounted.
  useEffect(() => {
    const onUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ userId?: string }>).detail
      if (!detail?.userId || detail.userId === userId) setLocalNotifications(loadNotifications(userId))
    }
    window.addEventListener('vetzora:notifications-updated', onUpdated)
    return () => window.removeEventListener('vetzora:notifications-updated', onUpdated)
  }, [userId])

  // Pull in-app notifications created by other users (alert comments/replies).
  useEffect(() => {
    let cancelled = false
    const loadRemote = () => {
      api<AppNotification[]>('/notifications')
        .then((list) => {
          if (!cancelled) setRemoteNotifications(Array.isArray(list) ? list : [])
        })
        .catch(() => { /* offline or waking server: keep the last list */ })
    }
    loadRemote()
    const interval = window.setInterval(loadRemote, 30 * 1000)
    const onFocus = () => loadRemote()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') loadRemote()
    }
    window.addEventListener('focus', onFocus)
    window.addEventListener('online', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    // Follow/message events on the live stream make the bell refetch straight away.
    window.addEventListener('vetzora:social-notify', onFocus)
    return () => {
      cancelled = true
      window.clearInterval(interval)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('online', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('vetzora:social-notify', onFocus)
    }
  }, [userId])

  // Missed-message and follow notifications queued by the server are shown once as a
  // browser alert when permission is granted (for messages, that is on return to the app).
  useEffect(() => {
    if (permission !== 'granted') return
    const fresh = remoteNotifications.filter((n) =>
      (n.kind === 'message' || n.kind === 'follow') && !remoteNotifiedRef.current.has(n.id))
    if (fresh.length === 0) return
    void (async () => {
      for (const notification of fresh) {
        if (!mountedRef.current) return
        if (remoteNotifiedRef.current.has(notification.id)) continue
        remoteNotifiedRef.current.add(notification.id)
        const shown = await showBrowserNotification(notification)
        if (shown) saveRemoteNotified(userId, remoteNotifiedRef.current)
        else remoteNotifiedRef.current.delete(notification.id)
      }
    })()
  }, [remoteNotifications, permission, userId])

  const checkNow = useCallback(() => {
    setToday((previous) => {
      const next = todayISO()
      return next === previous ? previous : next
    })
    setPermission(getBrowserNotificationPermission())
    setCheckTick((tick) => tick + 1)
  }, [])

  // Register the service worker on app open, and re-check when the app returns to the foreground,
  // reconnects, receives a background-sync ping, or the minute timer fires while running.
  useEffect(() => {
    void getNotificationRegistration()

    const interval = window.setInterval(checkNow, 60 * 1000)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkNow()
    }
    const onWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type === 'VETZORA_CHECK_REMINDERS') checkNow()
    }

    window.addEventListener('focus', checkNow)
    window.addEventListener('online', checkNow)
    document.addEventListener('visibilitychange', onVisibility)
    navigator.serviceWorker?.addEventListener('message', onWorkerMessage)

    let permissionStatus: PermissionStatus | null = null
    let cancelled = false
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'notifications' as PermissionName })
        .then((status) => {
          if (cancelled) return
          permissionStatus = status
          status.onchange = () => setPermission(getBrowserNotificationPermission())
        })
        .catch(() => {})
    }

    return () => {
      cancelled = true
      if (permissionStatus) permissionStatus.onchange = null
      window.clearInterval(interval)
      window.removeEventListener('focus', checkNow)
      window.removeEventListener('online', checkNow)
      document.removeEventListener('visibilitychange', onVisibility)
      navigator.serviceWorker?.removeEventListener('message', onWorkerMessage)
    }
  }, [checkNow])

  // Wake exactly at the next scheduled future reminder, in addition to the minute
  // safety check. checkTick re-arms the timer after very long delays and after any
  // wake that lands a fraction before the exact scheduled instant.
  useEffect(() => {
    const now = Date.now()
    const nextAt = localNotifications
      .filter((n) => n.kind === 'vaccine' && !n.reminderSent && !n.deliveredAt && n.scheduledFor)
      .map((n) => Date.parse(n.scheduledFor as string))
      .filter((time) => Number.isFinite(time) && time > now)
      .sort((a, b) => a - b)[0]
    if (nextAt === undefined) return
    const delay = Math.min(Math.max(nextAt - Date.now(), 1), 2_147_000_000)
    const timer = window.setTimeout(checkNow, delay)
    return () => window.clearTimeout(timer)
  }, [localNotifications, checkNow, checkTick])

  // Deliver due notifications once: calendar/vaccine reminders mark themselves sent
  // locally and atomically on the server, then optionally show one browser alert.
  useEffect(() => {
    const now = Date.now()
    const due = localNotifications.filter((n) => {
      if (n.kind === 'vaccine') {
        return !n.reminderSent && !n.deliveredAt && isNotificationDelivered(n, today, undefined, now)
      }
      return isNotificationDelivered(n, today, undefined, now) && !n.browserNotifiedAt
    })
    if (due.length === 0) return

    const updateLocal = (id: string, update: (n: AppNotification) => AppNotification) => {
      setLocalNotifications((previous) => {
        let changed = false
        const next = previous.map((n) => {
          if (n.id !== id) return n
          const updated = update(n)
          if (updated !== n) changed = true
          return updated
        })
        if (!changed) return previous
        saveNotifications(userId, next)
        return next
      })
    }

    void (async () => {
      for (const notification of due) {
        if (!mountedRef.current) return
        if (claimingRef.current.has(notification.id)) continue

        if (notification.kind === 'vaccine') {
          claimingRef.current.add(notification.id)
          try {
            const claim = notification.vaccineId
              ? await claimReminderRef.current(notification.vaccineId)
              : null
            // A failed/offline claim is queued for retry so the server still records delivery.
            if (notification.vaccineId && claim === null) queueReminderClaim(notification.vaccineId)
            // claimed === false means another tab/device already delivered this exact reminder.
            const claimedElsewhere = claim?.claimed === false
            const stamp = new Date().toISOString()
            let browserShown = false
            if (!claimedElsewhere && permission === 'granted') {
              browserShown = await showBrowserNotification(notification)
            }
            if (!mountedRef.current) return
            updateLocal(notification.id, (n) => ({
              ...n,
              reminderSent: true,
              deliveredAt: n.deliveredAt ?? stamp,
              browserNotifiedAt: claimedElsewhere
                ? (n.browserNotifiedAt ?? stamp)
                : (browserShown ? stamp : n.browserNotifiedAt),
              readAt: claimedElsewhere ? (n.readAt ?? stamp) : n.readAt,
            }))
          } finally {
            claimingRef.current.delete(notification.id)
          }
          continue
        }

        if (permission !== 'granted') continue
        claimingRef.current.add(notification.id)
        try {
          const shown = await showBrowserNotification(notification)
          if (!mountedRef.current) return
          if (shown) {
            const stamp = new Date().toISOString()
            updateLocal(notification.id, (n) => (n.browserNotifiedAt ? n : { ...n, browserNotifiedAt: stamp }))
          }
        } finally {
          claimingRef.current.delete(notification.id)
        }
      }
    })()
  }, [localNotifications, permission, today, checkTick, userId, queueReminderClaim])

  const markRead = useCallback((id: string) => {
    const stamp = new Date().toISOString()
    if (remoteNotifications.some((n) => n.id === id)) {
      setRemoteNotifications((previous) => previous.map((n) => (
        n.id === id && !n.readAt ? { ...n, readAt: stamp } : n
      )))
      void api(`/notifications/${encodeURIComponent(id)}/read`, 'POST').catch(() => {})
      return
    }
    setLocalNotifications((previous) => {
      let changed = false
      const next = previous.map((n) => {
        if (n.id !== id || n.readAt) return n
        changed = true
        return { ...n, readAt: stamp, browserNotifiedAt: n.browserNotifiedAt ?? stamp }
      })
      if (!changed) return previous
      saveNotifications(userId, next)
      return next
    })
  }, [remoteNotifications, userId])

  const markAllRead = useCallback(() => {
    const stamp = new Date().toISOString()
    setLocalNotifications((previous) => {
      let changed = false
      const next = previous.map((n) => {
        if (!isNotificationUnread(n, today)) return n
        changed = true
        return { ...n, readAt: stamp, browserNotifiedAt: n.browserNotifiedAt ?? stamp }
      })
      if (!changed) return previous
      saveNotifications(userId, next)
      return next
    })
    setRemoteNotifications((previous) => {
      if (!previous.some((n) => !n.readAt)) return previous
      return previous.map((n) => (n.readAt ? n : { ...n, readAt: stamp }))
    })
    void api('/notifications/read-all', 'POST').catch(() => {})
  }, [userId, today])

  const deleteNotification = useCallback((id: string) => {
    if (remoteNotifications.some((n) => n.id === id)) {
      setRemoteNotifications((previous) => previous.filter((n) => n.id !== id))
      void api(`/notifications/${encodeURIComponent(id)}`, 'DELETE').catch(() => {})
      return
    }
    const local = localNotificationsRef.current.find((n) => n.id === id)
    // Dismissing a future calendar reminder cancels it so no tab/device can fire it later.
    if (local?.kind === 'vaccine' && local.vaccineId && !local.reminderSent && !local.deliveredAt) {
      const vaccineId = local.vaccineId
      void claimReminderRef.current(vaccineId).then((result) => {
        if (!result) queueReminderClaim(vaccineId)
      })
    }
    setLocalNotifications((previous) => {
      if (!previous.some((n) => n.id === id)) return previous
      const next = previous.filter((n) => n.id !== id)
      saveNotifications(userId, next)
      dismissNotification(userId, id)
      return next
    })
  }, [remoteNotifications, userId, queueReminderClaim])

  const requestPermission = useCallback(async () => {
    const result = await requestBrowserNotificationPermission()
    setPermission(result)
    setCheckTick((tick) => tick + 1)
    return result
  }, [])

  const notifications = useMemo(
    () => [...remoteNotifications, ...localNotifications],
    [remoteNotifications, localNotifications],
  )

  // checkTick is included so a reminder whose time arrives while the app is open
  // flips to unread without waiting for a reload.
  const unreadCount = useMemo(
    () => notifications.filter((n) => isNotificationUnread(n, today)).length,
    [notifications, today, checkTick],
  )

  const value = useMemo<NotificationContextValue>(() => ({
    notifications, unreadCount, permission, requestPermission, markRead, markAllRead, deleteNotification,
  }), [notifications, unreadCount, permission, requestPermission, markRead, markAllRead, deleteNotification, checkTick])

  return <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>
}
