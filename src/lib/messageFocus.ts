export const MESSAGE_FOCUS_EVENT = 'vetzora:focus-chat'

let pending: string | null = null

/** Opens Community > Messages with a direct conversation to this user. */
export function requestChat(userId: string) {
  pending = userId
  window.dispatchEvent(new CustomEvent<string>(MESSAGE_FOCUS_EVENT, { detail: userId }))
}

/** Reads the pending chat partner without clearing it (used when Community mounts). */
export function peekPendingChat(): string | null {
  return pending
}

/** Reads and clears the pending chat partner once the Messages panel mounts. */
export function consumePendingChat(): string | null {
  const target = pending
  pending = null
  return target
}
