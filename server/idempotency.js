/**
 * Reads a client-generated idempotency key from the Idempotency-Key header or
 * the request body's clientRequestId field. Returns '' when none was supplied.
 */
export function requestIdFrom(req) {
  const raw = req.get?.('Idempotency-Key') ?? req.body?.clientRequestId
  return typeof raw === 'string' ? raw.trim().slice(0, 100) : ''
}

export const isDuplicateKeyError = (err) => err?.code === 11000
