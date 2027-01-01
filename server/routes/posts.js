import { Router } from 'express'
import mongoose from 'mongoose'
import { Notification, Post, User } from '../models.js'
import { requireAuth } from '../authMiddleware.js'
import { accountTypeOf } from '../roles.js'
import { canManageContent } from '../contentOwnership.js'
import { isDuplicateKeyError, requestIdFrom } from '../idempotency.js'

const r = Router()
r.use(requireAuth)

const publicRoleOf = (user) => (accountTypeOf(user) === 'farmer' ? 'farmer' : 'pet_owner')

const snippet = (text) => (text.length > 140 ? `${text.slice(0, 137)}…` : text)

/**
 * Creates one persisted notification for the post owner when somebody else comments.
 * `dedupeKey` makes retries of the same saved comment idempotent (never two notifications).
 */
async function notifyPostOwner(post, comment, actor) {
  const ownerId = post?.authorId ? String(post.authorId) : ''
  const actorId = String(actor._id)
  const commentId = comment?._id ? String(comment._id) : (comment?.id ? String(comment.id) : '')
  if (!ownerId || !commentId || ownerId === actorId) return
  const dedupeKey = `post_comment:${post._id}:${commentId}:${ownerId}`
  try {
    await Notification.updateOne(
      { dedupeKey },
      {
        $setOnInsert: {
          userId: ownerId,
          kind: 'post_comment',
          title: `${actor.name} commented on your post`,
          message: snippet(comment.text ?? ''),
          postId: String(post._id),
          commentId,
          actorName: actor.name,
          dedupeKey,
        },
      },
      { upsert: true },
    )
  } catch (err) {
    // A notification failure must never block the comment itself; E11000 means it already exists.
    if (!isDuplicateKeyError(err)) console.warn('[posts/notification]', err?.message ?? err)
  }
}

async function serializePost(post) {
  const data = typeof post.toJSON === 'function' ? post.toJSON() : post
  let authorRole = data.authorRole === 'farmer' ? 'farmer' : 'pet_owner'
  if (data.authorId && mongoose.isValidObjectId(data.authorId)) {
    const author = await User.findById(data.authorId).select('role accountType').lean()
    if (author) authorRole = publicRoleOf(author)
  }
  return { ...data, authorRole }
}

r.get('/', async (_req, res) => {
  const posts = await Post.find().sort({ createdAt: -1 }).limit(100)
  const authorIds = [...new Set(posts
    .map((post) => post.authorId)
    .filter((authorId) => authorId && mongoose.isValidObjectId(authorId)))]
  const roleById = new Map()
  if (authorIds.length > 0) {
    const users = await User.find({ _id: { $in: authorIds } }).select('role accountType').lean()
    for (const user of users) roleById.set(String(user._id), publicRoleOf(user))
  }
  res.json(posts.map((post) => {
    const data = typeof post.toJSON === 'function' ? post.toJSON() : post
    const authorRole = roleById.get(String(data.authorId))
      ?? (data.authorRole === 'farmer' ? 'farmer' : 'pet_owner')
    return { ...data, authorRole }
  }))
})

r.post('/', async (req, res) => {
  const text = (req.body?.text ?? '').trim().slice(0, 400)
  if (!text) return res.status(400).json({ error: 'Write something first.' })
  const requestId = requestIdFrom(req)
  const user = await User.findById(req.userId)
  if (!user) return res.status(401).json({ error: 'Please log in again.' })
  if (requestId) {
    const existing = await Post.findOne({ authorId: user.id, clientRequestId: requestId })
    if (existing) return res.json(await serializePost(existing))
  }
  try {
    const post = await Post.create({
      authorId: user.id,
      author: user.name,
      authorRole: publicRoleOf(user),
      text,
      tag: req.body?.tag || 'Question',
      ...(requestId ? { clientRequestId: requestId } : {}),
    })
    res.json(await serializePost(post))
  } catch (err) {
    if (isDuplicateKeyError(err) && requestId) {
      const existing = await Post.findOne({ authorId: user.id, clientRequestId: requestId })
      if (existing) return res.json(await serializePost(existing))
    }
    throw err
  }
})

async function updatePost(req, res) {
  const post = await Post.findById(req.params.id)
  if (!post) return res.status(404).json({ error: 'Post not found.' })
  const user = await User.findById(req.userId).select('email role accountType firebaseUid')
  if (!user) return res.status(401).json({ error: 'Please log in again.' })
  if (!canManageContent(user, post)) {
    return res.status(403).json({ error: 'You can only edit your own posts.' })
  }
  const text = (typeof req.body?.text === 'string' ? req.body.text : '').trim().slice(0, 400)
  if (!text) return res.status(400).json({ error: 'Write something first.' })
  post.text = text
  if (typeof req.body?.tag === 'string') {
    const tag = req.body.tag.trim().slice(0, 30)
    if (tag) post.tag = tag
  }
  await post.save()
  res.json(await serializePost(post))
}

async function deletePost(req, res) {
  const post = await Post.findById(req.params.id)
  if (!post) return res.status(404).json({ error: 'Post not found.' })
  const user = await User.findById(req.userId).select('email role accountType firebaseUid')
  if (!user) return res.status(401).json({ error: 'Please log in again.' })
  if (!canManageContent(user, post)) {
    return res.status(403).json({ error: 'You can only delete your own posts.' })
  }
  // Comments are embedded in the post, so deleting it removes them as well.
  await Post.deleteOne({ _id: post._id })
  await Notification.deleteMany({ postId: String(post._id) })
  res.json({ ok: true, id: String(post._id) })
}

r.patch('/:id', updatePost)
r.put('/:id', updatePost)
r.delete('/:id', deletePost)

r.post('/:id/like', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Post not found.' })
  const post = await Post.findById(req.params.id)
  if (!post) return res.status(404).json({ error: 'Post not found.' })
  // Accept an explicit desired state so retries/parallel clicks cannot toggle twice.
  const liked = typeof req.body?.liked === 'boolean' ? req.body.liked : !post.likedBy.includes(req.userId)
  const update = liked ? { $addToSet: { likedBy: req.userId } } : { $pull: { likedBy: req.userId } }
  const updated = await Post.findByIdAndUpdate(post._id, update, { new: true })
  res.json(await serializePost(updated))
})

r.post('/:id/comments', async (req, res) => {
  const text = (req.body?.text ?? '').trim().slice(0, 300)
  if (!text) return res.status(400).json({ error: 'Write a comment first.' })
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Post not found.' })
  const requestId = requestIdFrom(req)
  const user = await User.findById(req.userId)
  if (!user) return res.status(401).json({ error: 'Please log in again.' })

  const filter = { _id: req.params.id }
  const commentId = new mongoose.Types.ObjectId()
  // Atomic check + push: a retried request with the same key cannot add a second comment.
  if (requestId) filter['comments.clientRequestId'] = { $ne: requestId }
  const updated = await Post.findOneAndUpdate(
    filter,
    {
      $push: {
        comments: {
          _id: commentId,
          author: user.name,
          authorId: String(user._id),
          text,
          ...(requestId ? { clientRequestId: requestId } : {}),
        },
      },
    },
    { new: true },
  )
  if (updated) {
    const savedComment = updated.comments.find((c) => String(c._id) === String(commentId))
      ?? { _id: commentId, text }
    await notifyPostOwner(updated, savedComment, user)
    return res.json(await serializePost(updated))
  }
  const existing = await Post.findById(req.params.id)
  if (!existing) return res.status(404).json({ error: 'Post not found.' })
  // Duplicate retry: the comment already exists from the first request, so do not add
  // another notification (dedupeKey also protects against a notification that was missed).
  if (requestId) {
    const existingComment = existing.comments.find((c) => c.clientRequestId === requestId)
    if (existingComment) await notifyPostOwner(existing, existingComment, user)
  }
  res.json(await serializePost(existing))
})

export default r
