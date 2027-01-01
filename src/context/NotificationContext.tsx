import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { AppNotification } from '../types'
import { api } from '../lib/api'
import {
  dismissNotification,
  getBrowserNotificationPermission,
  getNotificationRegistration,
  isNotificationDelivered,
  isNotificationUnread,
  loadNotifications,
  requestBrowserNotificationPermission,
  saveNotifications,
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
  const { pets, vaccines } = usePets()
  const [today, setToday] = useState(todayISO)
  const [localNotifications, setLocalNotifications] = useState<AppNotification[]>(() => loadNotifications(userId))
  // Server-stored notifications (for example comments on the user's newborn alerts).
  const [remoteNotifications, setRemoteNotifications] = useState<AppNotification[]>([])
  const [permission, setPermission] = useState<BrowserNotificationPermission>(() => getBrowserNotificationPermission())
  const [checkTick, setCheckTick] = useState(0)

  // Sync scheduled 2-day / 1-day vaccine reminders whenever the calendar data or date changes.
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
    return () => {
      cancelled = true
      window.clearInterval(interval)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('online', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [userId])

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

  // Deliver due notifications through the browser Notification API when allowed.
  useEffect(() => {
    if (permission !== 'granted') return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const due = localNotifications.filter((n) => isNotificationDelivered(n, today) && !n.browserNotifiedAt)
    if (due.length === 0) return

    let cancelled = false
    void (async () => {
      const sentIds = new Set<string>()
      for (const notification of due) {
        if (cancelled) return
        if (await showBrowserNotification(notification)) sentIds.add(notification.id)
      }
      if (cancelled || sentIds.size === 0) return
      const stamp = new Date().toISOString()
      setLocalNotifications((previous) => {
        const next = previous.map((n) => (sentIds.has(n.id) ? { ...n, browserNotifiedAt: stamp } : n))
        saveNotifications(userId, next)
        return next
      })
    })()

    return () => { cancelled = true }
  }, [localNotifications, permission, today, checkTick, userId])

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
    setLocalNotifications((previous) => {
      if (!previous.some((n) => n.id === id)) return previous
      const next = previous.filter((n) => n.id !== id)
      saveNotifications(userId, next)
      dismissNotification(userId, id)
      return next
    })
  }, [remoteNotifications, userId])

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
