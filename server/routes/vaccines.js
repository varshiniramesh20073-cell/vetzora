import { Router } from 'express'
import mongoose from 'mongoose'
import { Pet, Vaccine } from '../models.js'
import { requireAuth } from '../authMiddleware.js'
import { toClient } from '../serialize.js'
import { isDuplicateKeyError, requestIdFrom } from '../idempotency.js'

const r = Router()
r.use(requireAuth)

r.get('/', async (req, res) => {
  const vaccines = await Vaccine.find({ ownerId: req.userId })
    .select('petId name dueDate givenDate emoji reminder reminderTime scheduledFor reminderSent deliveredAt createdAt updatedAt')
    .lean()
  res.json(vaccines.map(toClient))
})

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const DEFAULT_REMINDER_TIME = '09:00'

const cleanEntry = (body) => {
  const emoji = typeof body.emoji === 'string' ? body.emoji.trim().slice(0, 16) : ''
  const reminder = typeof body.reminder === 'boolean' ? body.reminder : undefined
  const reminderTime = typeof body.reminderTime === 'string' && TIME_RE.test(body.reminderTime)
    ? body.reminderTime
    : ''
  return { emoji, reminder, reminderTime }
}

/**
 * Resolves the single reminder instant. Clients send the exact UTC ISO timestamp
 * computed from the user's local date + time; older clients fall back to a parsed date.
 */
function resolveScheduledFor(body, dueDate, reminderTime, reminder, givenDate) {
  if (reminder === false || givenDate) return null
  if (typeof body?.scheduledFor === 'string' && body.scheduledFor.trim()) {
    const fromClient = new Date(body.scheduledFor)
    if (!Number.isNaN(fromClient.getTime())) return fromClient
  }
  if (!DATE_RE.test(typeof dueDate === 'string' ? dueDate : '')) return null
  const time = typeof reminderTime === 'string' && TIME_RE.test(reminderTime)
    ? reminderTime
    : DEFAULT_REMINDER_TIME
  const fallback = new Date(`${dueDate}T${time}:00`)
  return Number.isNaN(fallback.getTime()) ? null : fallback
}

r.post('/', async (req, res) => {
  const { petId, name, dueDate, givenDate } = req.body ?? {}
  if (!name?.trim() || !dueDate) return res.status(400).json({ error: 'Enter the entry name and date.' })
  const requestId = requestIdFrom(req)
  if (requestId) {
    const existing = await Vaccine.findOne({ ownerId: req.userId, clientRequestId: requestId })
    if (existing) return res.json(existing)
  }
  if (!(await Pet.exists({ _id: petId, ownerId: req.userId }))) return res.status(404).json({ error: 'Pet not found.' })
  const entry = cleanEntry(req.body ?? {})
  const reminder = entry.reminder ?? true
  const scheduledFor = resolveScheduledFor(req.body, dueDate, entry.reminderTime, reminder, givenDate)
  try {
    res.json(await Vaccine.create({
      ownerId: req.userId,
      petId,
      name: name.trim(),
      dueDate,
      givenDate: givenDate || undefined,
      emoji: entry.emoji || undefined,
      reminder,
      reminderTime: entry.reminderTime || undefined,
      scheduledFor,
      reminderSent: false,
      deliveredAt: null,
      ...(requestId ? { clientRequestId: requestId } : {}),
    }))
  } catch (err) {
    if (isDuplicateKeyError(err) && requestId) {
      const existing = await Vaccine.findOne({ ownerId: req.userId, clientRequestId: requestId })
      if (existing) return res.json(existing)
    }
    throw err
  }
})

r.patch('/:id', async (req, res) => {
  const existing = await Vaccine.findOne({ _id: req.params.id, ownerId: req.userId })
  if (!existing) return res.status(404).json({ error: 'Vaccine not found.' })
  const patch = {}
  for (const k of ['name', 'dueDate', 'givenDate']) if (req.body?.[k] !== undefined) patch[k] = req.body[k]
  if (req.body?.emoji !== undefined) patch.emoji = typeof req.body.emoji === 'string' ? req.body.emoji.trim().slice(0, 16) : ''
  if (req.body?.reminder !== undefined) patch.reminder = Boolean(req.body.reminder)
  if (req.body?.reminderTime !== undefined) {
    patch.reminderTime = typeof req.body.reminderTime === 'string' && TIME_RE.test(req.body.reminderTime)
      ? req.body.reminderTime
      : ''
  }

  const scheduleTouched = ['dueDate', 'reminderTime', 'reminder', 'givenDate', 'scheduledFor']
    .some((key) => req.body?.[key] !== undefined)
  if (scheduleTouched) {
    const nextDue = patch.dueDate ?? existing.dueDate
    const nextTime = patch.reminderTime !== undefined ? patch.reminderTime : existing.reminderTime
    const nextReminder = patch.reminder !== undefined ? patch.reminder : existing.reminder
    const nextGiven = patch.givenDate !== undefined ? patch.givenDate : existing.givenDate
    const nextScheduled = resolveScheduledFor(req.body, nextDue, nextTime, nextReminder, nextGiven)
    const previousScheduled = existing.scheduledFor ?? null
    const changed = (nextScheduled?.getTime() ?? null) !== (previousScheduled?.getTime() ?? null) ||
      nextTime !== existing.reminderTime || nextReminder !== existing.reminder ||
      nextDue !== existing.dueDate || Boolean(nextGiven) !== Boolean(existing.givenDate)
    patch.scheduledFor = nextScheduled
    if (changed) {
      // A rescheduled/re-enabled pin gets one fresh delivery at its new time.
      patch.reminderSent = false
      patch.deliveredAt = null
    }
  }

  const v = await Vaccine.findOneAndUpdate({ _id: req.params.id, ownerId: req.userId }, patch, { new: true })
  if (!v) return res.status(404).json({ error: 'Vaccine not found.' })
  res.json(v)
})

// Atomically claims the single delivery of this pin's reminder. Only one tab/device gets claimed=true.
r.post('/:id/reminder-delivered', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Vaccine not found.' })
  const deliveredAt = new Date()
  const claimed = await Vaccine.findOneAndUpdate(
    { _id: req.params.id, ownerId: req.userId, reminderSent: { $ne: true } },
    { $set: { reminderSent: true, deliveredAt } },
    { new: true },
  )
  if (claimed) return res.json({ claimed: true, vaccine: claimed })
  const existing = await Vaccine.findOne({ _id: req.params.id, ownerId: req.userId })
  if (!existing) return res.status(404).json({ error: 'Vaccine not found.' })
  res.json({ claimed: false, vaccine: existing })
})

r.delete('/:id', async (req, res) => {
  await Vaccine.deleteOne({ _id: req.params.id, ownerId: req.userId })
  res.json({ ok: true })
})

export default r
