// All data lives in MongoDB, reached through the Node API in /server.
// Local dev default is http://localhost:4000/api. For the live site set VITE_API_URL.

const BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:4000/api').replace(/\/+$/, '')
/** Full API base including the /api suffix. Used by the real-time EventSource stream. */
export const API_BASE = BASE
export const TOKEN_KEY = 'vetzora:token'
const REQUEST_TIMEOUT_MS = 20000
const AUTH_STORAGE_KEYS = [
  'token',
  'cache:user',
  'google-signin-pending',
  'google-signin-error',
] as const

export class ApiError extends Error {
  status: number
  constructor(message: string, status = 0) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export const getToken = () => {
  try { return localStorage.getItem(TOKEN_KEY) } catch { return null }
}

export const setToken = (token: string | null) => {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch { /* storage blocked: user will need to log in again next visit */ }
}

/**
 * Removes every cached login/user token so a signed-out browser can never restore
 * a session from localStorage or sessionStorage (including pre-rebrand keys).
 */
export function clearAuthStorage() {
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      for (const prefix of ['vetzora:', 'petnexa:']) {
        for (const suffix of AUTH_STORAGE_KEYS) storage.removeItem(`${prefix}${suffix}`)
      }
      // Drop any Firebase web SDK auth snapshots kept by older builds.
      for (let i = storage.length - 1; i >= 0; i -= 1) {
        const key = storage.key(i)
        if (key && (key.startsWith('firebase:authUser:') || key === 'firebaseui.auth')) storage.removeItem(key)
      }
    } catch {
      /* storage blocked: there is nothing persisted to clear */
    }
  }
}

const authHeaders = (): Record<string, string> => {
  const token = getToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

async function readJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const serverMessage = (data as { error?: string }).error
    const waking = res.status === 502 || res.status === 503 || res.status === 504
    const message = serverMessage ?? (waking
      ? 'The server is waking up. Please try again in a moment.'
      : 'Something went wrong. Please try again.')
    throw new ApiError(message, res.status)
  }
  return data as T
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController()
  let timedOut = false
  const timer = globalThis.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, REQUEST_TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (err) {
    if (timedOut) throw new ApiError('The server is taking too long to respond. Please try again in a moment.')
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError('Cannot reach the server. Check your internet and try again.')
  } finally {
    globalThis.clearTimeout(timer)
  }
}

/** Client-generated id used with Idempotency-Key / clientRequestId to make POST retries safe. */
export function makeClientRequestId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch { /* fall through */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
}

export async function api<T>(path: string, method = 'GET', body?: unknown, extraHeaders?: Record<string, string>): Promise<T> {
  const res = await fetchWithTimeout(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...authHeaders(), ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return readJson<T>(res)
}

/**
 * POST a record-creating request with a stable idempotency key.
 * Retries with the same requestId return the originally created record instead of a duplicate.
 */
export async function apiPostIdempotent<T>(path: string, body: unknown, requestId = makeClientRequestId()): Promise<T> {
  const payload = body && typeof body === 'object' && !Array.isArray(body)
    ? { ...(body as Record<string, unknown>), clientRequestId: requestId }
    : body
  return api<T>(path, 'POST', payload, { 'Idempotency-Key': requestId })
}

/** POST a multipart form (for example an uploaded video). The browser sets the boundary header. */
export async function apiForm<T>(path: string, form: FormData, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch(BASE + path, {
      method: 'POST',
      headers: authHeaders(),
      body: form,
      signal,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError('Cannot reach the server. Check your internet and try again.')
  }
  return readJson<T>(res)
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.')
