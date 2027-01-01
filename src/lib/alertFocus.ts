export interface AlertFocusTarget {
  alertId: string
  /** Top-level comment thread to open. */
  commentId?: string
  /** Specific reply to reveal inside that thread. */
  replyId?: string
}

export const ALERT_FOCUS_EVENT = 'vetzora:focus-alert'

let pending: AlertFocusTarget | null = null

/** Opens the Newborn Alerts tab and scrolls to the alert/comment thread from a notification. */
export function requestAlertFocus(target: AlertFocusTarget) {
  pending = target
  window.dispatchEvent(new CustomEvent<AlertFocusTarget>(ALERT_FOCUS_EVENT, { detail: target }))
}

/** Reads the pending target without clearing it (used when Community mounts). */
export function peekPendingAlertFocus(): AlertFocusTarget | null {
  return pending
}

/** Reads and clears the pending target once the Alerts panel mounts. */
export function consumePendingAlertFocus(): AlertFocusTarget | null {
  const target = pending
  pending = null
  return target
}
