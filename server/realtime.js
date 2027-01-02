// In-memory server-sent events hub. Each connected user has a set of open response streams.
// Events are hints only: clients refetch from MongoDB, so a missed event never loses data.
const channels = new Map()

export function subscribe(userId, res) {
  const key = String(userId)
  let set = channels.get(key)
  if (!set) {
    set = new Set()
    channels.set(key, set)
  }
  set.add(res)
  return () => {
    set.delete(res)
    if (set.size === 0) channels.delete(key)
  }
}

/** True while the user has at least one open real-time stream (signed in and connected). */
export function isOnline(userId) {
  const set = channels.get(String(userId))
  return Boolean(set && set.size > 0)
}

export function publish(userId, event) {
  const set = channels.get(String(userId))
  if (!set) return
  const payload = `data: ${JSON.stringify(event)}\n\n`
  for (const res of set) {
    try {
      res.write(payload)
    } catch {
      /* stream already closed; the close handler cleans it up */
    }
  }
}
