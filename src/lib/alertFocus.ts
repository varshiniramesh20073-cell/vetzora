export interface AlertFocusTarget {
  alertId: string
  /** Top-level comment thread to open. */
  commentId?: string
  /** Specific reply to reveal inside that thread. */
  replyId?: string
}

export interface PostFocusTarget {
  postId: string
  /** Saved comment to scroll to and highlight. */
  commentId?: string
}

export const ALERT_FOCUS_EVENT = 'vetzora:focus-alert'
export const POST_FOCUS_EVENT = 'vetzora:focus-post'

let pending: AlertFocusTarget | null = null
let pendingPost: PostFocusTarget | null = null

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

/** Opens the Feed tab and scrolls to the post/comment thread from a notification. */
export function requestPostFocus(target: PostFocusTarget) {
  pendingPost = target
  window.dispatchEvent(new CustomEvent<PostFocusTarget>(POST_FOCUS_EVENT, { detail: target }))
}

/** Reads the pending post target without clearing it (used when Community mounts). */
export function peekPendingPostFocus(): PostFocusTarget | null {
  return pendingPost
}

/** Reads and clears the pending post target once the Feed panel mounts. */
export function consumePendingPostFocus(): PostFocusTarget | null {
  const target = pendingPost
  pendingPost = null
  return target
}
