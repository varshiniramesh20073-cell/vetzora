import { Router } from 'express'
import { Notification } from '../models.js'
import { requireAuth } from '../authMiddleware.js'

const r = Router()
r.use(requireAuth)

// Shape expected by the notification bell panel.
function serializeNotification(notification) {
  const data = typeof notification.toJSON === 'function' ? notification.toJSON() : notification
  const iso = (value) => (value instanceof Date ? value.toISOString() : value ? String(value) : undefined)
  return {
    id: String(data.id ?? data._id ?? ''),
    kind: data.kind ?? 'alert_comment',
    title: data.title ?? '',
    message: data.message ?? '',
    createdAt: iso(data.createdAt) ?? '',
    readAt: iso(data.readAt),
    alertId: data.alertId ?? undefined,
    postId: data.postId ?? undefined,
    commentId: data.commentId ?? undefined,
    replyId: data.replyId || undefined,
    partnerId: data.partnerId || undefined,
    followerId: data.followerId || undefined,
    actorId: data.actorId || undefined,
    actorName: data.actorName ?? undefined,
  }
}

r.get('/', async (req, res) => {
  const notifications = await Notification.find({ userId: req.userId })
    .sort({ createdAt: -1 })
    .limit(80)
  res.json(notifications.map(serializeNotification))
})

r.post('/read-all', async (req, res) => {
  await Notification.updateMany(
    { userId: req.userId, readAt: null },
    { $set: { readAt: new Date() } },
  )
  res.json({ ok: true })
})

r.post('/:id/read', async (req, res) => {
  const notification = await Notification.findOneAndUpdate(
    { _id: req.params.id, userId: req.userId },
    { $set: { readAt: new Date() } },
    { new: true },
  )
  if (!notification) return res.status(404).json({ error: 'Notification not found.' })
  res.json(serializeNotification(notification))
})

r.delete('/:id', async (req, res) => {
  const notification = await Notification.findOneAndDelete({ _id: req.params.id, userId: req.userId })
  if (!notification) return res.status(404).json({ error: 'Notification not found.' })
  res.json({ ok: true })
})

export default r
