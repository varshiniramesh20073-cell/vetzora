import { Router } from 'express'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import { Follow, Message, Notification, User } from '../models.js'
import { requireAuth, jwtSecret } from '../authMiddleware.js'
import { accountTypeOf } from '../roles.js'
import { isDuplicateKeyError, requestIdFrom } from '../idempotency.js'
import { publish, subscribe } from '../realtime.js'
import { sendEmail } from '../email.js'

const r = Router()

const publicRoleOf = (user) => (accountTypeOf(user) === 'farmer' ? 'farmer' : 'pet_owner')

const publicUser = (user, isFollowing = false) => ({
  id: String(user._id ?? user.id ?? ''),
  name: user.name ?? '',
  avatar: user.avatar ?? '',
  role: publicRoleOf(user),
  isFollowing,
})

const iso = (value) => {
  if (!value) return null
  return value instanceof Date ? value.toISOString() : String(value)
}

const serializeMessage = (message) => {
  const data = typeof message.toJSON === 'function' ? message.toJSON() : message
  return {
    id: String(data.id ?? data._id ?? ''),
    senderId: String(data.senderId ?? ''),
    recipientId: String(data.recipientId ?? ''),
    text: data.text ?? '',
    createdAt: iso(data.createdAt) ?? '',
    readAt: iso(data.readAt),
  }
}

const byName = (a, b) => a.name.localeCompare(b.name)

const snippet = (text) => (text.length > 140 ? `${text.slice(0, 137)}…` : text)

/**
 * Builds the follow graph from distinct follow rows. Followers and Following are the
 * full set sizes; Mutual is the intersection. Mutual rows are never subtracted from
 * the two counts, so mutual follows cannot zero them out.
 */
async function followGraph(me) {
  const [followingRows, followerRows] = await Promise.all([
    Follow.find({ followerId: me }).select('followingId').lean(),
    Follow.find({ followingId: me }).select('followerId').lean(),
  ])
  const followingIds = [...new Set(followingRows.map((f) => String(f.followingId)))]
  const followerIds = [...new Set(followerRows.map((f) => String(f.followerId)))]
  const followerSet = new Set(followerIds)
  const mutualIds = followingIds.filter((id) => followerSet.has(id))
  return { followingIds, followerIds, mutualIds }
}

/** Persisted follow notification in the bell panel, deduplicated per follower + recipient. */
async function notifyFollow(targetId, actor) {
  const actorId = String(actor._id)
  const dedupeKey = `follow:${actorId}:${targetId}`
  try {
    const result = await Notification.updateOne(
      { dedupeKey },
      {
        $setOnInsert: {
          userId: targetId,
          kind: 'follow',
          title: `${actor.name} started following you`,
          message: 'Open Messages to follow back or say hello.',
          followerId: actorId,
          actorId,
          actorName: actor.name,
          dedupeKey,
        },
      },
      { upsert: true },
    )
    if (result.upsertedCount > 0) publish(targetId, { type: 'notification' })
  } catch (err) {
    // A notification failure must never block the follow.
    if (!isDuplicateKeyError(err)) console.warn('[social/follow-notification]', err?.message ?? err)
  }
}

// An unread direct message triggers the external nudge after this long.
const NUDGE_DELAY_MS = 30 * 60 * 1000

function appLink() {
  const origin = (process.env.FRONTEND_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean)[0]
  return origin ? `${origin.replace(/\/$/, '')}/#/community` : 'https://vetzora.app/#/community'
}

/**
 * After 30 minutes, a message that is still unread and unanswered creates one bell
 * notification (shown as a browser alert by the app) and sends one email.
 */
async function deliverMessageNudge(messageId) {
  const message = await Message.findById(messageId).lean()
  if (!message || message.readAt || message.nudgedAt) return
  // A reply from the recipient means the chat is active: no nudge.
  const replied = await Message.exists({
    senderId: message.recipientId,
    recipientId: message.senderId,
    createdAt: { $gte: message.createdAt },
  })
  // Claim the nudge atomically so overlapping sweeps or servers send only one.
  const claimed = await Message.findOneAndUpdate(
    { _id: message._id, readAt: null, nudgedAt: null },
    { $set: { nudgedAt: new Date() } },
  )
  if (!claimed || replied) return

  const recipientId = String(message.recipientId)
  const senderId = String(message.senderId)
  const [sender, recipient] = await Promise.all([
    User.findById(senderId).select('name').lean(),
    User.findById(recipientId).select('name email').lean(),
  ])
  const senderName = sender?.name || 'Someone'
  const dedupeKey = `message:${String(message._id)}:${recipientId}`
  try {
    const result = await Notification.updateOne(
      { dedupeKey },
      {
        $setOnInsert: {
          userId: recipientId,
          kind: 'message',
          title: `${senderName} sent you a message`,
          message: snippet(message.text ?? ''),
          partnerId: senderId,
          actorId: senderId,
          actorName: senderName,
          dedupeKey,
        },
      },
      { upsert: true },
    )
    if (result.upsertedCount > 0) publish(recipientId, { type: 'notification' })
  } catch (err) {
    if (!isDuplicateKeyError(err)) console.warn('[social/message-notification]', err?.message ?? err)
  }

  if (recipient?.email) {
    const link = appLink()
    const text = `You have an unread message from ${senderName}.\n\nOpen Vetzora to read and reply: ${link}`
    const html = `<p>You have an unread message from <strong>${escapeHtml(senderName)}</strong>.</p><p><a href="${link}">Open Vetzora</a> to read and reply.</p>`
    sendEmail(recipient.email, `${senderName} sent you a message on Vetzora`, text, html).catch((err) => {
      console.warn('[social/message-email]', err?.message ?? err)
    })
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
}

/** Processes every direct message whose 30-minute unread nudge is due. */
export async function runMessageNudgeSweep() {
  try {
    const due = await Message.find({
      nudgeAt: { $ne: null, $lte: new Date() },
      nudgedAt: null,
      readAt: null,
    }).select('_id').limit(200).lean()
    for (const item of due) {
      try {
        await deliverMessageNudge(item._id)
      } catch (err) {
        console.warn('[social/nudge]', err?.message ?? err)
      }
    }
  } catch (err) {
    console.warn('[social/nudge-sweep]', err?.message ?? err)
  }
}

/** Starts the once-a-minute sweep. Survives restarts because due times live in MongoDB. */
export function startMessageNudgeSweep() {
  const timer = setInterval(() => { void runMessageNudgeSweep() }, 60 * 1000)
  timer.unref?.()
  void runMessageNudgeSweep()
}

/**
 * Server-sent events stream. EventSource cannot send headers, so the JWT may come
 * from the query string. Mounted before requireAuth for that reason.
 */
r.get('/events', async (req, res) => {
  const raw = typeof req.query.token === 'string' ? req.query.token : (req.headers.authorization || '').replace(/^Bearer /, '')
  let payload
  try {
    payload = jwt.verify(raw, jwtSecret())
  } catch {
    return res.status(401).json({ error: 'Please log in again.' })
  }
  const user = await User.findById(payload.id).select('tokenVersion blocked').lean()
  if (!user || (user.tokenVersion ?? 0) !== (payload.v ?? 0) || user.blocked) {
    return res.status(401).json({ error: 'Please log in again.' })
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.write(': connected\n\n')
  const unsubscribe = subscribe(String(user._id), res)
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n') } catch { /* closed */ }
  }, 25000)
  req.on('close', () => {
    clearInterval(heartbeat)
    unsubscribe()
  })
})

r.use(requireAuth)

// Existing Vetzora accounts for the Follow discovery list (never includes the caller).
r.get('/users', async (req, res) => {
  const [users, following] = await Promise.all([
    User.find({ _id: { $ne: req.userId }, blocked: { $ne: true } })
      .select('name avatar role accountType')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean(),
    Follow.find({ followerId: req.userId }).select('followingId').lean(),
  ])
  const followingSet = new Set(following.map((f) => String(f.followingId)))
  res.json(
    users
      .filter((u) => (u.name ?? '').trim())
      .map((u) => publicUser(u, followingSet.has(String(u._id)))),
  )
})

// Counts + ids used by the client to sync Follow buttons, Profile stats and Messages.
r.get('/summary', async (req, res) => {
  const me = req.userId
  const [graph, unread] = await Promise.all([
    followGraph(me),
    Message.countDocuments({ recipientId: me, readAt: null }),
  ])
  res.json({
    followingIds: graph.followingIds,
    followerIds: graph.followerIds,
    followers: graph.followerIds.length,
    following: graph.followingIds.length,
    mutual: graph.mutualIds.length,
    unread,
  })
})

// Profile lists: everyone who follows me, everyone I follow, and mutual connections.
r.get('/follows', async (req, res) => {
  const me = req.userId
  const { followingIds, followerIds, mutualIds } = await followGraph(me)
  const followingSet = new Set(followingIds)
  const followerSet = new Set(followerIds)
  const allIds = [...new Set([...followingIds, ...followerIds])].filter((id) => mongoose.isValidObjectId(id))
  const users = await User.find({ _id: { $in: allIds } }).select('name avatar role accountType').lean()
  const byId = new Map(users.map((u) => [String(u._id), u]))
  const toEntry = (id) => {
    const u = byId.get(id)
    if (!u) return null
    return { ...publicUser(u, followingSet.has(id)), isFollower: followerSet.has(id) }
  }
  res.json({
    followers: followerIds.map(toEntry).filter(Boolean).sort(byName),
    following: followingIds.map(toEntry).filter(Boolean).sort(byName),
    mutual: mutualIds.map(toEntry).filter(Boolean).sort(byName),
  })
})

function readTarget(req, res) {
  const targetId = String(req.params.userId ?? '')
  if (!mongoose.isValidObjectId(targetId)) {
    res.status(404).json({ error: 'User not found.' })
    return null
  }
  if (targetId === req.userId) {
    res.status(400).json({ error: 'You cannot follow yourself.' })
    return null
  }
  return targetId
}

r.post('/follows/:userId', async (req, res) => {
  const targetId = readTarget(req, res)
  if (!targetId) return
  const [target, actor] = await Promise.all([
    User.findById(targetId).select('_id blocked').lean(),
    User.findById(req.userId).select('_id name').lean(),
  ])
  if (!target || target.blocked) return res.status(404).json({ error: 'User not found.' })
  try {
    // Unique compound index + upsert: rapid double-clicks or retries keep one row.
    await Follow.updateOne(
      { followerId: req.userId, followingId: targetId },
      { $setOnInsert: { followerId: req.userId, followingId: targetId } },
      { upsert: true },
    )
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err
  }
  // One persisted follow notification per follower + recipient (toggling never spams).
  if (actor) await notifyFollow(targetId, actor)
  publish(req.userId, { type: 'follow' })
  publish(targetId, { type: 'follow', followerId: req.userId })
  res.json({ ok: true, following: true, userId: targetId })
})

r.delete('/follows/:userId', async (req, res) => {
  const targetId = readTarget(req, res)
  if (!targetId) return
  await Follow.deleteOne({ followerId: req.userId, followingId: targetId })
  publish(req.userId, { type: 'follow' })
  publish(targetId, { type: 'follow', followerId: req.userId })
  res.json({ ok: true, following: false, userId: targetId })
})

// Messages list: followed users first, then other chat partners with messages.
r.get('/conversations', async (req, res) => {
  const me = req.userId
  const [followingRows, messages] = await Promise.all([
    Follow.find({ followerId: me }).select('followingId').lean(),
    Message.find({ $or: [{ senderId: me }, { recipientId: me }] }).sort({ createdAt: -1 }).limit(1000).lean(),
  ])
  const followingIds = [...new Set(followingRows.map((f) => String(f.followingId)))]
  const followingSet = new Set(followingIds)
  const lastByPartner = new Map()
  const unreadByPartner = new Map()
  for (const m of messages) {
    const sender = String(m.senderId)
    const recipient = String(m.recipientId)
    const partner = sender === me ? recipient : sender
    if (!lastByPartner.has(partner)) lastByPartner.set(partner, m)
    if (recipient === me && !m.readAt) unreadByPartner.set(partner, (unreadByPartner.get(partner) ?? 0) + 1)
  }
  const partnerIds = [...new Set([...followingIds, ...lastByPartner.keys()])].filter((id) => mongoose.isValidObjectId(id))
  const users = await User.find({ _id: { $in: partnerIds } }).select('name avatar role accountType').lean()
  const byId = new Map(users.map((u) => [String(u._id), u]))
  const items = []
  for (const id of partnerIds) {
    const u = byId.get(id)
    if (!u) continue
    const last = lastByPartner.get(id)
    items.push({
      user: publicUser(u, followingSet.has(id)),
      lastMessage: last
        ? {
            id: String(last._id),
            text: last.text ?? '',
            senderId: String(last.senderId),
            createdAt: iso(last.createdAt) ?? '',
            readAt: iso(last.readAt),
          }
        : null,
      unread: unreadByPartner.get(id) ?? 0,
    })
  }
  items.sort((a, b) => {
    const af = a.user.isFollowing ? 0 : 1
    const bf = b.user.isFollowing ? 0 : 1
    if (af !== bf) return af - bf
    const at = a.lastMessage ? new Date(a.lastMessage.createdAt).getTime() : 0
    const bt = b.lastMessage ? new Date(b.lastMessage.createdAt).getTime() : 0
    if (at !== bt) return bt - at
    return a.user.name.localeCompare(b.user.name)
  })
  res.json(items)
})

r.get('/messages/:userId', async (req, res) => {
  const otherId = String(req.params.userId ?? '')
  if (!mongoose.isValidObjectId(otherId)) return res.status(404).json({ error: 'User not found.' })
  const other = await User.findById(otherId).select('name avatar role accountType').lean()
  if (!other) return res.status(404).json({ error: 'User not found.' })
  const now = new Date()
  // Opening the chat marks everything the other person sent as read.
  const readResult = await Message.updateMany(
    { senderId: otherId, recipientId: req.userId, readAt: null },
    { $set: { readAt: now } },
  )
  if (readResult.modifiedCount > 0) publish(otherId, { type: 'message', partnerId: req.userId, read: true })
  const list = await Message.find({
    $or: [
      { senderId: req.userId, recipientId: otherId },
      { senderId: otherId, recipientId: req.userId },
    ],
  }).sort({ createdAt: 1 }).limit(300)
  const following = await Follow.exists({ followerId: req.userId, followingId: otherId })
  res.json({
    user: publicUser(other, Boolean(following)),
    messages: list.map(serializeMessage),
  })
})

r.post('/messages/:userId', async (req, res) => {
  const otherId = String(req.params.userId ?? '')
  if (!mongoose.isValidObjectId(otherId)) return res.status(404).json({ error: 'User not found.' })
  if (otherId === req.userId) return res.status(400).json({ error: 'You cannot message yourself.' })
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 1000) : ''
  if (!text) return res.status(400).json({ error: 'Write a message first.' })
  const other = await User.findById(otherId).select('_id blocked').lean()
  if (!other || other.blocked) return res.status(404).json({ error: 'User not found.' })
  const clientRequestId = requestIdFrom(req)
  if (clientRequestId) {
    const existing = await Message.findOne({ senderId: req.userId, clientRequestId })
    if (existing) return res.json(serializeMessage(existing))
  }
  try {
    const created = await Message.create({
      senderId: req.userId,
      recipientId: otherId,
      text,
      nudgeAt: new Date(Date.now() + NUDGE_DELAY_MS),
      ...(clientRequestId ? { clientRequestId } : {}),
    })
    const payload = serializeMessage(created)
    publish(otherId, { type: 'message', partnerId: req.userId, message: payload })
    publish(req.userId, { type: 'message', partnerId: otherId, message: payload })
    // No bell or browser alert for new messages here: the recipient only gets the
    // numeric Messages badge. The sweep sends the external nudge after 30 minutes
    // if the message is still unread and unanswered.
    res.json(payload)
  } catch (err) {
    if (isDuplicateKeyError(err) && clientRequestId) {
      const existing = await Message.findOne({ senderId: req.userId, clientRequestId })
      if (existing) return res.json(serializeMessage(existing))
    }
    throw err
  }
})

export default r
