import { Router } from 'express'
import { Alert, User } from '../models.js'
import { requireAuth } from '../authMiddleware.js'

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
  const user = await User.findById(req.userId)
  if (!user) return res.status(401).json({ error: 'Please log in again.' })
  const created = await Alert.create({
    petType: petType || 'Dog', breed: (breed ?? '').trim() || 'Mixed',
    count: Math.min(20, Math.max(1, Number(count) || 1)), city: city.trim(),
    date: new Date().toISOString(), author: user.name,
  })
  res.json(serializeAlert(created))
})

r.post('/:id/comments', async (req, res) => {
  const text = (req.body?.text ?? '').trim().slice(0, 300)
  if (!text) return res.status(400).json({ error: 'Write a comment first.' })
  const [user, alert] = await Promise.all([User.findById(req.userId), Alert.findById(req.params.id)])
  if (!user) return res.status(401).json({ error: 'Please log in again.' })
  if (!alert) return res.status(404).json({ error: 'Alert not found.' })
  alert.comments.push({ author: user.name, text, createdAt: new Date() })
  await alert.save()
  res.json(serializeAlert(alert))
})

export default r
