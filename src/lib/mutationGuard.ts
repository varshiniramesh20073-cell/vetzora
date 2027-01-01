import { useCallback, useRef, useState, type MutableRefObject } from 'react'
import { makeClientRequestId } from './api'

/**
 * Shared mutation guard: synchronous useRef lock (blocks double-click/keyboard repeat
 * before React re-renders) plus a busy flag that stays true from first click through finally.
 */
export function useSubmitGuard() {
  const lockRef = useRef(false)
  const [busy, setBusy] = useState(false)

  const run = useCallback(async <T,>(task: () => Promise<T>): Promise<T | undefined> => {
    if (lockRef.current) return undefined
    lockRef.current = true
    setBusy(true)
    try {
      return await task()
    } finally {
      lockRef.current = false
      setBusy(false)
    }
  }, [])

  return { busy, lockRef, run }
}

/** Per-item mutation guard for lists (likes, deletes) where only the same row should lock. */
export function useKeyedSubmitGuard() {
  const locksRef = useRef<Set<string>>(new Set())
  const [busyKeys, setBusyKeys] = useState<Set<string>>(() => new Set())

  const run = useCallback(async <T,>(key: string, task: () => Promise<T>): Promise<T | undefined> => {
    if (locksRef.current.has(key)) return undefined
    locksRef.current.add(key)
    setBusyKeys(new Set(locksRef.current))
    try {
      return await task()
    } finally {
      locksRef.current.delete(key)
      setBusyKeys(new Set(locksRef.current))
    }
  }, [])

  const isBusy = useCallback((key: string) => busyKeys.has(key), [busyKeys])

  return { busyKeys, isBusy, run }
}

export interface PendingRequest {
  fingerprint: string
  id: string
}

export type PendingRequestRef = MutableRefObject<PendingRequest | null>

/**
 * Reuses the same request id when the same payload is retried after a failed request,
 * and creates a fresh id when the user changes the payload.
 */
export function stableRequestId(ref: PendingRequestRef, fingerprint: string): string {
  if (!ref.current || ref.current.fingerprint !== fingerprint) {
    ref.current = { fingerprint, id: makeClientRequestId() }
  }
  return ref.current.id
}

export function clearStableRequestId(ref: PendingRequestRef) {
  ref.current = null
}
