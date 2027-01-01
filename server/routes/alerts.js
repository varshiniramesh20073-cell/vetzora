import { Router } from 'express'
import { Alert, Notification, User } from '../models.js'
import { requireAuth } from '../authMiddleware.js'
import { canManageContent } from '../contentOwnership.js'

const r = Router()
r.use(requireAuth)

// Always return the same shape, including comments for alerts created before comments existed.
function serializeAlert(alert) {
  const data = typeof alert.toJSON === 'function' ? alert.toJSON() : alert
  return {
    ...data,
    comments: (Array.isArray(data.comments) ? data.comments : []).map((comment) => ({
      id: String(comment.id ?? comment._id ?? ''),
      author: comment.author ?? '',
      text: comment.text ?? '',
      createdAt: comment.createdAt instanceof Date
        ? comment.createdAt.toISOString()
        : (comment.createdAt ? String(comment.createdAt) : ''),
      parentId: comment.parentId ? String(comment.parentId) : null,
      replyToAuthor: comment.replyToAuthor ?? '',
    })),
  }
}

r.get('/', async (_req, res) => {
  const alerts = await Alert.find().sort({ createdAt: -1 }).limit(100)
  res.json(alerts.map(serializeAlert))
})

r.post('/', async (req, res) => {
  const { petType, breed, count, city } = req.body ?? {}
  if (!city?.trim()) return res.status(400).json({ error: 'Enter the city.' })
  const rawKey = req.get('Idempotency-Key') ?? req.body?.clientRequestId
  const clientRequestId = typeof rawKey === 'string' ? rawKey.trim().slice(0, 100) : ''
  const user = await User.findById(req.userId)
  if (!user) return res.status(401).json({ error: 'Please log in again.' })

  // Retries and rapid double-clicks reuse the same key and receive the original alert.
  if (clientRequestId) {
    const existing = await Alert.findOne({ clientRequestId })
    if (existing) return res.json(serializeAlert(existing))
  }

  try {
    const created = await Alert.create({
      petType: petType || 'Dog', breed: (breed ?? '').trim() || 'Mixed',
      count: Math.min(20, Math.max(1, Number(count) || 1)), city: city.trim(),
      date: new Date().toISOString(), author: user.name, authorId: user.id,
      ...(clientRequestId ? { clientRequestId } : {}),
    })
    res.json(serializeAlert(created))
  } catch (err) {
    // Two identical requests raced: the unique index kept one row; return that row.
    if (err?.code === 11000 && clientRequestId) {
      const existing = await Alert.findOne({ clientRequestId })
      if (existing) return res.json(serializeAlert(existing))
    }
    throw err
  }
})

function readAlertUpdate(body) {
  const update = {}
  if (body?.petType !== undefined) {
    const petType = typeof body.petType === 'string' ? body.petType.trim().slice(0, 40) : ''
    if (!petType) return { error: 'Choose a pet type.' }
    update.petType = petType
  }
  if (body?.breed !== undefined) {
    const breed = typeof body.breed === 'string' ? body.breed.trim().slice(0, 60) : ''
    update.breed = breed || 'Mixed'
  }
  if (body?.count !== undefined) {
    const count = Number(body.count)
    if (!Number.isFinite(count)) return { error: 'Enter how many were born.' }
    update.count = Math.min(20, Math.max(1, Math.round(count)))
  }
  if (body?.city !== undefined) {
    const city = typeof body.city === 'string' ? body.city.trim().slice(0, 80) : ''
    if (!city) return { error: 'Enter the city.' }
    update.city = city
  }
  return { update }
}

async function updateAlert(req, res) {
  const alert = await Alert.findById(req.params.id)
  if (!alert) return res.status(404).json({ error: 'Alert not found.' })
  const user = await User.findById(req.userId).select('email role accountType firebaseUid')
  if (!user) return res.status(401).json({ error: 'Please log in again.' })
  if (!canManageContent(user, alert)) {
    return res.status(403).json({ error: 'You can only edit your own alerts.' })
  }
  const { update, error } = readAlertUpdate(req.body)
  if (error) return res.status(400).json({ error })
  // Only the litter fields change; comments, replies, author and timestamps stay intact.
  Object.assign(alert, update)
  await alert.save()
  res.json(serializeAlert(alert))
}

async function deleteAlert(req, res) {
  const alert = await Alert.findById(req.params.id)
  if (!alert) return res.status(404).json({ error: 'Alert not found.' })
  const user = await User.findById(req.userId).select('email role accountType firebaseUid')
  if (!user) return res.status(401).json({ error: 'Please log in again.' })
  if (!canManageContent(user, alert)) {
    return res.status(403).json({ error: 'You can only delete your own alerts.' })
  }
  // Comments/replies are embedded in the alert; notifications pointing at it are cleaned up too.
  await Alert.deleteOne({ _id: alert._id })
  await Notification.deleteMany({ alertId: String(alert._id) })
  res.json({ ok: true, id: String(alert._id) })
}

r.patch('/:id', updateAlert)
r.put('/:id', updateAlert)
r.delete('/:id', deleteAlert)

r.post('/:id/comments', async (req, res) => {
  const text = (req.body?.text ?? '').trim().slice(0, 300)
  if (!text) return res.status(400).json({ error: 'Write a comment first.' })
  const parentId = typeof req.body?.parentId === 'string' ? req.body.parentId.trim() : ''
  const [user, alert] = await Promise.all([User.findById(req.userId), Alert.findById(req.params.id)])
  if (!user) return res.status(401).json({ error: 'Please log in again.' })
  if (!alert) return res.status(404).json({ error: 'Alert not found.' })

  // Replies are kept one level deep under the top-level comment, like Instagram threads.
  let storedParentId = null
  let replyToAuthor = ''
  if (parentId) {
    const parent = alert.comments.find((c) => String(c._id) === parentId)
    if (!parent) return res.status(400).json({ error: 'The comment you are replying to no longer exists.' })
    storedParentId = parent.parentId ? String(parent.parentId) : String(parent._id)
    replyToAuthor = parent.author ?? ''
  }

  alert.comments.push({ author: user.name, text, parentId: storedParentId, replyToAuthor })
  await alert.save()
  const created = alert.comments[alert.comments.length - 1]
  const rootCommentId = storedParentId ?? created.id

  // Tell the alert owner somebody else commented or replied (never for their own comment).
  if (alert.authorId && String(alert.authorId) !== String(user._id)) {
    const isReply = Boolean(storedParentId)
    try {
      await Notification.create({
        userId: alert.authorId,
        kind: 'alert_comment',
        title: isReply
          ? `${user.name} replied on your newborn alert`
          : `${user.name} commented on your newborn alert`,
        message: text.length > 140 ? `${text.slice(0, 137)}…` : text,
        alertId: String(alert._id),
        commentId: String(rootCommentId),
        replyId: isReply ? String(created.id) : '',
        actorName: user.name,
      })
    } catch (err) {
      // A notification failure must never block the comment itself.
      console.warn('[alerts/notification]', err?.message ?? err)
    }
  }

  res.json(serializeAlert(alert))
})

export default r
