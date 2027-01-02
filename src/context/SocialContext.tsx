import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { API_BASE, api, errorText, getToken, makeClientRequestId } from '../lib/api'
import { useAuth } from './AuthContext'
import { useToast } from './ToastContext'

interface Summary {
  followingIds: string[]
  followerIds: string[]
  followers: number
  following: number
  mutual: number
  unread: number
}

interface SocialContextValue {
  /** True after the first summary load. */
  ready: boolean
  followingIds: Set<string>
  counts: { followers: number; following: number; mutual: number }
  unread: number
  /** Bumped when a follow/unfollow happens, so lists refetch. */
  followTick: number
  /** Bumped when a message arrives or is read, so chats refetch. */
  messageTick: number
  isFollowing: (userId?: string | null) => boolean
  isBusy: (userId?: string | null) => boolean
  toggleFollow: (userId: string) => Promise<boolean>
  refresh: () => Promise<void>
}

const EMPTY_SUMMARY: Summary = {
  followingIds: [],
  followerIds: [],
  followers: 0,
  following: 0,
  mutual: 0,
  unread: 0,
}

const SocialContext = createContext<SocialContextValue | null>(null)

export function useSocial() {
  const ctx = useContext(SocialContext)
  if (!ctx) throw new Error('useSocial must be used inside SocialProvider')
  return ctx
}

export function SocialProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const toast = useToast()
  const userId = user?.id ?? null
  const [summary, setSummary] = useState<Summary>(EMPTY_SUMMARY)
  const [ready, setReady] = useState(false)
  const [followTick, setFollowTick] = useState(0)
  const [messageTick, setMessageTick] = useState(0)
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set())
  // Synchronous per-user locks: rapid double-clicks cannot send two follow requests.
  const locksRef = useRef<Set<string>>(new Set())

  const refresh = useCallback(async () => {
    if (!userId) return
    try {
      const data = await api<Summary>('/social/summary')
      setSummary(data)
      setReady(true)
    } catch {
      // Keep the last known counts while the server reconnects.
    }
  }, [userId])

  // Live updates: one SSE stream per signed-in user (room per user id). The browser
  // auto-reconnects the stream; a short fallback sync runs only while it is disconnected.
  useEffect(() => {
    setSummary(EMPTY_SUMMARY)
    setReady(false)
    if (!userId) return
    let cancelled = false
    void refresh()
    const onOnline = () => { if (!cancelled) void refresh() }
    window.addEventListener('online', onOnline)
    window.addEventListener('focus', onOnline)
    const token = getToken()
    if (!token) {
      return () => {
        window.removeEventListener('online', onOnline)
        window.removeEventListener('focus', onOnline)
      }
    }
    const source = new EventSource(`${API_BASE}/social/events?token=${encodeURIComponent(token)}`)
    source.onopen = () => { if (!cancelled) void refresh() }
    source.onmessage = (event) => {
      if (cancelled) return
      let data: { type?: string; message?: { senderId?: string; recipientId?: string } } = {}
      try {
        data = JSON.parse(event.data) as typeof data
      } catch {
        return
      }
      if (data.type === 'follow' || data.type === 'notification') {
        setFollowTick((n) => n + 1)
        void refresh()
        // The bell panel refetches its persisted notifications immediately.
        window.dispatchEvent(new CustomEvent('vetzora:social-notify'))
      } else if (data.type === 'message') {
        // Incoming message: bump the Messages unread badge right away, then confirm.
        const incoming = data.message && data.message.recipientId === userId && data.message.senderId !== userId
        if (incoming) {
          setSummary((prev) => ({ ...prev, unread: prev.unread + 1 }))
        }
        setMessageTick((n) => n + 1)
        void refresh()
      }
    }
    const timer = window.setInterval(() => {
      if (cancelled) return
      if (source.readyState !== EventSource.OPEN) {
        // Short fallback sync only while the real-time stream is disconnected.
        void refresh()
        setMessageTick((n) => n + 1)
        window.dispatchEvent(new CustomEvent('vetzora:social-sync'))
      }
    }, 5000)
    return () => {
      cancelled = true
      source.close()
      window.clearInterval(timer)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('focus', onOnline)
    }
  }, [userId, refresh])

  const followingIds = useMemo(() => new Set(summary.followingIds), [summary.followingIds])

  const isFollowing = useCallback((id?: string | null) => Boolean(id && followingIds.has(id)), [followingIds])

  const isBusy = useCallback((id?: string | null) => Boolean(id && busyIds.has(id)), [busyIds])

  const applyOptimistic = useCallback((targetId: string, follow: boolean) => {
    setSummary((prev) => {
      const following = new Set(prev.followingIds)
      const followers = new Set(prev.followerIds)
      if (follow) following.add(targetId)
      else following.delete(targetId)
      const followingIdsNext = [...following]
      return {
        ...prev,
        followingIds: followingIdsNext,
        following: followingIdsNext.length,
        mutual: followingIdsNext.filter((id) => followers.has(id)).length,
      }
    })
  }, [])

  const toggleFollow = useCallback(async (targetId: string) => {
    if (!userId || !targetId || targetId === userId) return false
    if (locksRef.current.has(targetId)) return false
    locksRef.current.add(targetId)
    setBusyIds(new Set(locksRef.current))
    const wasFollowing = summary.followingIds.includes(targetId)
    const next = !wasFollowing
    applyOptimistic(targetId, next)
    try {
      // Desired state + idempotent server route: retries cannot duplicate or double-toggle.
      await api(`/social/follows/${targetId}`, next ? 'POST' : 'DELETE', next ? { clientRequestId: makeClientRequestId() } : undefined)
      setFollowTick((n) => n + 1)
      await refresh()
      return true
    } catch (err) {
      applyOptimistic(targetId, wasFollowing)
      toast(errorText(err), 'error')
      return false
    } finally {
      locksRef.current.delete(targetId)
      setBusyIds(new Set(locksRef.current))
    }
  }, [userId, summary.followingIds, applyOptimistic, refresh, toast])

  const value = useMemo<SocialContextValue>(() => ({
    ready,
    followingIds,
    counts: { followers: summary.followers, following: summary.following, mutual: summary.mutual },
    unread: summary.unread,
    followTick,
    messageTick,
    isFollowing,
    isBusy,
    toggleFollow,
    refresh,
  }), [ready, followingIds, summary.followers, summary.following, summary.mutual, summary.unread, followTick, messageTick, isFollowing, isBusy, toggleFollow, refresh])

  return <SocialContext.Provider value={value}>{children}</SocialContext.Provider>
}
