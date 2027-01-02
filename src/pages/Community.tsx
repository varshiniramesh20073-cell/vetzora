import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Baby, Heart, Loader2, MapPin, MessageCircle, MessageSquare, Pencil, Plus, Send, ShoppingBag, Sparkles, Trash2, type LucideIcon } from 'lucide-react'
import Modal from '../components/Modal'
import ConfirmDialog from '../components/ConfirmDialog'
import Field from '../components/Field'
import PetAvatar from '../components/PetAvatar'
import FollowButton from '../components/FollowButton'
import { useSocial } from '../context/SocialContext'
import { MESSAGE_FOCUS_EVENT, peekPendingChat } from '../lib/messageFocus'
import Store from './Store'
import AIAnalyzer from './AIAnalyzer'
import Messages from './community/Messages'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { api, apiPostIdempotent, errorText, makeClientRequestId } from '../lib/api'
import {
  clearStableRequestId,
  stableRequestId,
  useKeyedSubmitGuard,
  useSubmitGuard,
  type PendingRequest,
} from '../lib/mutationGuard'
import { canManageCommunityItem, isFarmer } from '../lib/roles'
import { PET_TYPES } from '../data'
import type { AlertComment, LitterAlert, PetType, Post } from '../types'
import { initials, timeAgo } from '../lib/utils'
import {
  ALERT_FOCUS_EVENT,
  POST_FOCUS_EVENT,
  consumePendingAlertFocus,
  consumePendingPostFocus,
  peekPendingAlertFocus,
  peekPendingPostFocus,
  type AlertFocusTarget,
  type PostFocusTarget,
} from '../lib/alertFocus'

type CommunityTab = 'feed' | 'alerts' | 'store' | 'analyzer' | 'messages'
const SECTIONS: { key: CommunityTab; label: string; icon: LucideIcon }[] = [
  { key: 'feed', label: 'Feed', icon: MessageCircle },
  { key: 'alerts', label: 'Newborn Alerts', icon: Baby },
  { key: 'store', label: 'Store', icon: ShoppingBag },
  { key: 'analyzer', label: 'AI Analyzer', icon: Sparkles },
  { key: 'messages', label: 'Messages', icon: MessageSquare },
]

export default function Community() {
  const { user } = useAuth()
  const { unread } = useSocial()
  const farmer = isFarmer(user)
  // A notification click opens the Feed or Newborn Alerts section directly.
  const [tab, setTab] = useState<CommunityTab>(() => {
    if (peekPendingPostFocus()) return 'feed'
    if (peekPendingChat()) return 'messages'
    return peekPendingAlertFocus() && !farmer ? 'alerts' : 'feed'
  })
  const sections = farmer ? SECTIONS.filter((section) => section.key !== 'alerts') : SECTIONS
  const activeTab = sections.some((section) => section.key === tab) ? tab : 'feed'

  useEffect(() => {
    const onPostFocus = () => setTab('feed')
    window.addEventListener(POST_FOCUS_EVENT, onPostFocus)
    return () => window.removeEventListener(POST_FOCUS_EVENT, onPostFocus)
  }, [])

  useEffect(() => {
    if (farmer) return
    const onFocusRequest = () => setTab('alerts')
    window.addEventListener(ALERT_FOCUS_EVENT, onFocusRequest)
    return () => window.removeEventListener(ALERT_FOCUS_EVENT, onFocusRequest)
  }, [farmer])

  useEffect(() => {
    const onChatFocus = () => setTab('messages')
    window.addEventListener(MESSAGE_FOCUS_EVENT, onChatFocus)
    return () => window.removeEventListener(MESSAGE_FOCUS_EVENT, onChatFocus)
  }, [])

  return (
    <div className="container-x py-10">
      <div className="mb-6 flex flex-wrap items-center gap-2.5" role="tablist" aria-label="Community sections">
        {sections.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`community-tab-${key}`}
            aria-selected={activeTab === key}
            aria-controls={`community-panel-${key}`}
            title={label}
            aria-label={key === 'messages' && unread > 0 ? `${label}, ${unread} unread` : label}
            onClick={() => setTab(key)}
            className={`relative grid h-11 w-11 shrink-0 place-items-center rounded-full transition ${
              activeTab === key
                ? farmer
                  ? 'bg-brand-600 text-white shadow shadow-brand-500/25'
                  : 'bg-ink-900 text-white shadow'
                : farmer
                  ? 'bg-white text-ink-700 ring-1 ring-brand-100 hover:bg-brand-50 hover:text-brand-800 hover:ring-brand-300'
                  : 'bg-white text-ink-700 ring-1 ring-ink-100 hover:ring-ink-300'
            }`}
          >
            <Icon className="h-5 w-5 shrink-0" />
            {key === 'messages' && unread > 0 && (
              <span
                aria-hidden
                className={`absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[10px] font-bold text-white ring-2 ring-white ${farmer ? 'bg-leaf-600' : 'bg-orange-500'}`}
              >
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </button>
        ))}
      </div>
      <div id={`community-panel-${activeTab}`} role="tabpanel" aria-labelledby={`community-tab-${activeTab}`} className="motion-safe:animate-fade-in">
        {activeTab === 'feed' && <Feed />}
        {activeTab === 'alerts' && <Alerts />}
        {activeTab === 'store' && <Store embedded />}
        {activeTab === 'analyzer' && <AIAnalyzer embedded />}
        {activeTab === 'messages' && <Messages />}
      </div>
    </div>
  )
}

function Feed() {
  const { user } = useAuth()
  const toast = useToast()
  const farmer = isFarmer(user)
  const [posts, setPosts] = useState<Post[] | null>(null)
  const [text, setText] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [comment, setComment] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const editLockRef = useRef(false)
  const [pendingDelete, setPendingDelete] = useState<Post | null>(null)
  const [deleting, setDeleting] = useState(false)
  const deleteLockRef = useRef(false)
  const publishGuard = useSubmitGuard()
  const publishRequestRef = useRef<PendingRequest | null>(null)
  const likeGuard = useKeyedSubmitGuard()
  const [sendingComment, setSendingComment] = useState(false)
  const commentLockRef = useRef(false)
  const commentRequestRef = useRef<PendingRequest | null>(null)
  const [focus, setFocus] = useState<PostFocusState | null>(null)
  const focusNonceRef = useRef(0)

  useEffect(() => {
    api<Post[]>('/posts').then(setPosts).catch((e) => { toast(errorText(e), 'error'); setPosts([]) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Open the post/comment thread selected from a notification.
  useEffect(() => {
    const applyTarget = (target: PostFocusTarget) => {
      if (!target?.postId) return
      setEditingId(null)
      setEditText('')
      setOpenId(target.postId)
      setFocus({ ...target, nonce: ++focusNonceRef.current })
    }
    const pending = consumePendingPostFocus()
    if (pending) applyTarget(pending)
    const onFocusRequest = (event: Event) => {
      const detail = (event as CustomEvent<PostFocusTarget>).detail
      consumePendingPostFocus()
      if (detail) applyTarget(detail)
    }
    window.addEventListener(POST_FOCUS_EVENT, onFocusRequest)
    return () => window.removeEventListener(POST_FOCUS_EVENT, onFocusRequest)
  }, [])

  const postsReady = posts !== null
  useEffect(() => {
    if (!focus?.postId || !postsReady) return
    const timer = window.setTimeout(() => {
      const commentEl = focus.commentId ? document.getElementById(`post-comment-${focus.commentId}`) : null
      const postEl = document.getElementById(`post-${focus.postId}`)
      ;(commentEl ?? postEl)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 120)
    return () => window.clearTimeout(timer)
    // Only re-run when a new notification target arrives or posts finish loading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce, postsReady])

  if (!user) return null
  if (!posts) return <p className="py-10 text-center text-ink-500">Loading community...</p>

  const replace = (post: Post) => setPosts((ps) => (ps ?? []).map((p) => (p.id === post.id ? post : p)))

  const publish = (e: FormEvent) => {
    e.preventDefault()
    const nextText = text.trim()
    if (!nextText) return
    void publishGuard.run(async () => {
      try {
        const requestId = stableRequestId(publishRequestRef, nextText)
        const created = await apiPostIdempotent<Post>('/posts', { text: nextText }, requestId)
        clearStableRequestId(publishRequestRef)
        setPosts((current) => {
          const list = current ?? []
          return list.some((item) => item.id === created.id) ? list.map((item) => (item.id === created.id ? created : item)) : [created, ...list]
        })
        setText('')
        toast('Posted to the community')
      } catch (err) { toast(errorText(err), 'error') }
    })
  }

  const like = (id: string) => {
    const target = (posts ?? []).find((p) => p.id === id)
    if (!target) return
    const liked = !target.likedBy.includes(user.id)
    void likeGuard.run(id, async () => {
      // Update the heart straight away, then confirm with the server using the desired state.
      const optimistic = {
        ...target,
        likedBy: liked ? [...target.likedBy, user.id] : target.likedBy.filter((x) => x !== user.id),
      }
      replace(optimistic)
      try {
        replace(await api<Post>(`/posts/${id}/like`, 'POST', { liked }))
      } catch (err) {
        replace(target)
        toast(errorText(err), 'error')
      }
    })
  }

  const addComment = async (id: string) => {
    const nextText = comment.trim()
    if (!nextText || commentLockRef.current) return
    commentLockRef.current = true
    setSendingComment(true)
    try {
      const requestId = stableRequestId(commentRequestRef, `${id}:${nextText}`)
      const updated = await apiPostIdempotent<Post>(`/posts/${id}/comments`, { text: nextText }, requestId)
      clearStableRequestId(commentRequestRef)
      replace(updated)
      setComment('')
    } catch (err) {
      toast(errorText(err), 'error')
    } finally {
      commentLockRef.current = false
      setSendingComment(false)
    }
  }

  const startEdit = (post: Post) => {
    if (editLockRef.current) return
    setOpenId(null)
    setEditingId(post.id)
    setEditText(post.text)
  }

  const cancelEdit = () => {
    if (editLockRef.current) return
    setEditingId(null)
    setEditText('')
  }

  const saveEdit = async (e: FormEvent) => {
    e.preventDefault()
    const id = editingId
    const nextText = editText.trim()
    if (!id || !nextText || editLockRef.current) return
    editLockRef.current = true
    setSavingEdit(true)
    try {
      // The server returns the same post with its comments, likes and role badge intact.
      const updated = await api<Post>(`/posts/${id}`, 'PATCH', { text: nextText })
      replace(updated)
      setEditingId(null)
      setEditText('')
      toast('Post updated')
    } catch (err) {
      toast(errorText(err), 'error')
    } finally {
      editLockRef.current = false
      setSavingEdit(false)
    }
  }

  const confirmDelete = async () => {
    const target = pendingDelete
    if (!target || deleteLockRef.current) return
    deleteLockRef.current = true
    setDeleting(true)
    try {
      await api(`/posts/${target.id}`, 'DELETE')
      setPosts((ps) => (ps ?? []).filter((p) => p.id !== target.id))
      if (editingId === target.id) { setEditingId(null); setEditText('') }
      if (openId === target.id) { setOpenId(null); setComment('') }
      setPendingDelete(null)
      toast('Post deleted')
    } catch (err) {
      toast(errorText(err), 'error')
    } finally {
      deleteLockRef.current = false
      setDeleting(false)
    }
  }

  return (
    <div className="mx-auto grid max-w-2xl gap-4">
      <form onSubmit={publish} className="card animate-fade-up p-4 sm:p-5">
        <textarea className="input min-h-20 resize-y" value={text} onChange={(e) => setText(e.target.value)} placeholder={farmer ? 'Share something with the community…' : 'Share something with other pet parents…'} maxLength={400} disabled={publishGuard.busy} />
        <div className="mt-3 flex justify-end">
          <button className="btn-primary" disabled={!text.trim() || publishGuard.busy}>
            {publishGuard.busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Posting…</> : <><Send className="h-4 w-4" /> Post</>}
          </button>
        </div>
      </form>

      {posts.map((p, i) => {
        const liked = p.likedBy.includes(user.id)
        const open = openId === p.id
        const editing = editingId === p.id
        const canManage = canManageCommunityItem(user, p.authorId)
        const postIsFarmer = p.authorRole === 'farmer' || (!p.authorRole && p.authorId === user.id && farmer)
        const focusedPost = focus?.postId === p.id
        return (
          <article
            key={p.id}
            id={`post-${p.id}`}
            style={{ animationDelay: `${Math.min(i, 5) * 60}ms` }}
            className={`card animate-fade-up p-4 sm:p-5 ${focusedPost ? 'ring-2 ring-brand-400 ring-offset-2 ring-offset-white' : ''}`}
          >
            <header className="flex items-start gap-3">
              <span className={`grid h-10 w-10 place-items-center rounded-full text-sm font-bold text-white ${farmer ? 'bg-brand-700' : 'bg-ink-900'}`}>{initials(p.author)}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate font-semibold">{p.author}</p>
                  <FollowButton userId={p.authorId} size="xs" />
                </div>
                <p className="text-xs text-ink-500">{timeAgo(p.time)}</p>
              </div>
              <div className="flex shrink-0 flex-col items-end">
                <span
                  className={`chip ${postIsFarmer ? 'bg-leaf-100 text-leaf-600' : 'bg-orange-100 text-orange-700'}`}
                  data-role-badge={postIsFarmer ? 'farmer' : 'pet_owner'}
                >
                  {postIsFarmer ? 'Farmer' : 'Pet Owner'}
                </span>
              </div>
            </header>
            {editing ? (
              <form onSubmit={saveEdit} className="mt-3 grid gap-2">
                <textarea
                  className="input min-h-20 resize-y"
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  maxLength={400}
                  autoFocus
                  disabled={savingEdit}
                  aria-label="Edit post text"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" className="btn-ghost px-3 py-1.5 text-sm" onClick={cancelEdit} disabled={savingEdit}>Cancel</button>
                  <button type="submit" className="btn-primary px-3 py-1.5 text-sm" disabled={!editText.trim() || savingEdit}>
                    {savingEdit ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : 'Save'}
                  </button>
                </div>
              </form>
            ) : (
              <p className="mt-3 whitespace-pre-wrap text-ink-800">{p.text}</p>
            )}
            <footer className="mt-4 flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3">
              <button onClick={() => like(p.id)} disabled={likeGuard.isBusy(p.id)} aria-pressed={liked} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition active:scale-90 disabled:cursor-not-allowed disabled:opacity-60 ${liked ? 'bg-rose-50 text-rose-600' : 'text-ink-500 hover:bg-ink-50'}`}>
                <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} /> {p.likedBy.length}
              </button>
              <button onClick={() => { setOpenId(open ? null : p.id); setComment('') }} className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-ink-500 transition hover:bg-ink-50">
                <MessageCircle className="h-4 w-4" /> {p.comments.length}
              </button>
              {canManage && !editing && (
                <div className="ml-auto flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => startEdit(p)}
                    className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-ink-500 transition hover:bg-ink-50 hover:text-ink-900"
                    aria-label="Edit post"
                  >
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDelete(p)}
                    className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50"
                    aria-label="Delete post"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </button>
                </div>
              )}
            </footer>
            {open && (
              <div className="mt-3 animate-slide-down space-y-2">
                {p.comments.map((c) => {
                  const focusedComment = focus?.postId === p.id && focus.commentId === c.id
                  return (
                    <p
                      key={c.id}
                      id={`post-comment-${c.id}`}
                      className={`rounded-xl px-3 py-2 text-sm ${
                        focusedComment ? 'bg-brand-50 ring-2 ring-brand-300' : 'bg-ink-50'
                      }`}
                    >
                      <span className="inline-flex flex-wrap items-center gap-1.5 align-middle">
                        <span className="font-semibold">{c.author}</span>
                        <FollowButton userId={c.authorId} size="xs" />
                      </span>{' '}
                      {c.text}
                    </p>
                  )
                })}
                <div className="flex gap-2">
                  <input
                    className="input"
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void addComment(p.id) } }}
                    placeholder="Write a comment"
                    disabled={sendingComment}
                  />
                  <button className="btn-dark px-3" onClick={() => void addComment(p.id)} disabled={!comment.trim() || sendingComment} aria-label="Send comment">
                    {sendingComment ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            )}
          </article>
        )
      })}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete post?"
        message="This post and its comments will be permanently removed. This cannot be undone."
        onCancel={() => { if (!deleteLockRef.current) setPendingDelete(null) }}
        onConfirm={confirmDelete}
        busy={deleting}
      />
    </div>
  )
}

interface AlertFocusState extends AlertFocusTarget {
  nonce: number
}

interface PostFocusState extends PostFocusTarget {
  nonce: number
}

function AlertCard({
  alert,
  index,
  onUpdated,
  canManage,
  onEdit,
  onDelete,
  focus,
}: {
  alert: LitterAlert
  index: number
  onUpdated: (alert: LitterAlert) => void
  canManage: boolean
  onEdit: (alert: LitterAlert) => void
  onDelete: (alert: LitterAlert) => void
  focus?: AlertFocusState | null
}) {
  const toast = useToast()
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  const commentLockRef = useRef(false)
  const commentRequestRef = useRef<PendingRequest | null>(null)
  // Reply threads start collapsed; only threads the user expands (or the one opened from a notification) are shown.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [replyingTo, setReplyingTo] = useState<{ rootId: string; parentId: string; author: string } | null>(null)
  const [replyText, setReplyText] = useState('')
  const [sendingReply, setSendingReply] = useState(false)
  const replyLockRef = useRef(false)
  const replyRequestRef = useRef<PendingRequest | null>(null)
  const cardRef = useRef<HTMLElement>(null)
  const comments = alert.comments ?? []
  const roots = comments.filter((c) => !c.parentId)
  const repliesByRoot = new Map<string, AlertComment[]>()
  for (const item of comments) {
    if (!item.parentId) continue
    const list = repliesByRoot.get(item.parentId)
    if (list) list.push(item)
    else repliesByRoot.set(item.parentId, [item])
  }
  const highlightedCard = focus?.alertId === alert.id

  // Scroll to the alert and reveal the comment thread that the notification points at.
  useEffect(() => {
    if (!focus || focus.alertId !== alert.id) return
    const targetId = focus.replyId || focus.commentId
    const target = targetId ? comments.find((c) => c.id === targetId) : null
    if (target?.parentId) {
      setExpanded((previous) => {
        if (previous.has(target.parentId!)) return previous
        const next = new Set(previous)
        next.add(target.parentId!)
        return next
      })
    }
    const timer = window.setTimeout(() => {
      const commentEl = targetId ? document.getElementById(`alert-comment-${targetId}`) : null
      ;(commentEl ?? cardRef.current)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 100)
    return () => window.clearTimeout(timer)
    // Only re-run when a new notification target arrives, not when comments are added.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce])

  const addComment = async (e: FormEvent) => {
    e.preventDefault()
    const text = comment.trim()
    if (!text || commentLockRef.current) return
    commentLockRef.current = true
    setSending(true)
    try {
      const requestId = stableRequestId(commentRequestRef, text)
      const updated = await apiPostIdempotent<LitterAlert>(`/alerts/${alert.id}/comments`, { text }, requestId)
      clearStableRequestId(commentRequestRef)
      onUpdated({ ...updated, comments: updated.comments ?? [] })
      setComment('')
    } catch (err) {
      toast(errorText(err), 'error')
    } finally {
      commentLockRef.current = false
      setSending(false)
    }
  }

  const startReply = (rootId: string, target: AlertComment) => {
    setReplyingTo({ rootId, parentId: target.id, author: target.author })
    setReplyText('')
  }

  const toggleReplies = (rootId: string) => {
    setExpanded((previous) => {
      const next = new Set(previous)
      if (next.has(rootId)) next.delete(rootId)
      else next.add(rootId)
      return next
    })
  }

  const submitReply = async (e: FormEvent) => {
    e.preventDefault()
    const text = replyText.trim()
    const target = replyingTo
    if (!text || !target || replyLockRef.current) return
    replyLockRef.current = true
    setSendingReply(true)
    try {
      const requestId = stableRequestId(replyRequestRef, `${target.parentId}:${text}`)
      const updated = await apiPostIdempotent<LitterAlert>(`/alerts/${alert.id}/comments`, {
        text,
        parentId: target.parentId,
      }, requestId)
      clearStableRequestId(replyRequestRef)
      onUpdated({ ...updated, comments: updated.comments ?? [] })
      // Show the thread with the new reply right away.
      setExpanded((previous) => {
        if (previous.has(target.rootId)) return previous
        const next = new Set(previous)
        next.add(target.rootId)
        return next
      })
      setReplyText('')
      setReplyingTo(null)
    } catch (err) {
      toast(errorText(err), 'error')
    } finally {
      replyLockRef.current = false
      setSendingReply(false)
    }
  }

  const renderReplyForm = (target: { rootId: string; parentId: string; author: string }) => (
    <form onSubmit={submitReply} className="mt-2 flex gap-2">
      <input
        className="input min-w-0 flex-1 py-1.5 text-sm"
        value={replyText}
        onChange={(e) => setReplyText(e.target.value)}
        placeholder={`Reply to @${target.author}…`}
        maxLength={300}
        autoFocus
        disabled={sendingReply}
        aria-label={`Reply to ${target.author}`}
      />
      <button
        type="submit"
        className="btn-dark px-3 py-1.5"
        disabled={!replyText.trim() || sendingReply}
        aria-label="Send reply"
      >
        {sendingReply ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
      </button>
    </form>
  )

  const renderComment = (c: AlertComment, rootId: string, isReply: boolean) => {
    const isTarget = focus?.replyId === c.id || focus?.commentId === c.id
    const replyingHere = replyingTo?.parentId === c.id
    return (
      <div
        id={`alert-comment-${c.id}`}
        className={`rounded-xl px-3 py-2 text-sm ${isReply ? 'bg-white' : 'bg-ink-50'} ${
          isTarget ? 'ring-2 ring-brand-300' : ''
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-semibold">{c.author}</span>
            <FollowButton userId={c.authorId} size="xs" />
          </div>
          {c.createdAt && <span className="shrink-0 text-[11px] text-ink-500">{timeAgo(c.createdAt)}</span>}
        </div>
        <p className="mt-0.5 whitespace-pre-wrap break-words text-ink-700">
          {isReply && c.replyToAuthor && (
            <span className="font-semibold text-brand-600">@{c.replyToAuthor} </span>
          )}
          {c.text}
        </p>
        <div className="mt-1.5">
          <button
            type="button"
            onClick={() => startReply(rootId, c)}
            className="text-[11px] font-semibold text-ink-500 transition hover:text-brand-600"
          >
            Reply
          </button>
        </div>
        {replyingHere && replyingTo && renderReplyForm(replyingTo)}
      </div>
    )
  }

  return (
    <article
      ref={cardRef}
      style={{ animationDelay: `${Math.min(index, 5) * 60}ms` }}
      className={`card animate-fade-up p-5 ${highlightedCard ? 'ring-2 ring-brand-400 ring-offset-2 ring-offset-white' : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <PetAvatar type={alert.petType} size="lg" />
        {canManage && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => onEdit(alert)}
              className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-ink-500 transition hover:bg-ink-50 hover:text-ink-900"
              aria-label="Edit alert"
            >
              <Pencil className="h-3.5 w-3.5" /> Edit
            </button>
            <button
              type="button"
              onClick={() => onDelete(alert)}
              className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50"
              aria-label="Delete alert"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          </div>
        )}
      </div>
      <h3 className="mt-4 text-lg font-bold">{alert.count} {alert.breed} {alert.petType === 'Other' ? 'pets' : `${alert.petType.toLowerCase()}${alert.count > 1 ? 's' : ''}`}</h3>
      <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-500"><MapPin className="h-3.5 w-3.5" /> {alert.city}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-500">
        <span className="flex items-center gap-1.5"><Baby className="h-3.5 w-3.5" /> Born {timeAgo(alert.date)} · by {alert.author}</span>
        <FollowButton userId={alert.authorId} size="xs" />
      </div>

      <section className="mt-4 border-t border-ink-100 pt-3" aria-label={`Comments on the ${alert.breed} litter`}>
        <p className="flex items-center gap-1.5 text-sm font-semibold">
          <MessageCircle className="h-4 w-4" /> Comments
          {comments.length > 0 && <span className="text-xs font-medium text-ink-500">({comments.length})</span>}
        </p>
        {roots.length > 0 ? (
          <ul className="mt-2 space-y-2">
            {roots.map((c) => {
              const replies = repliesByRoot.get(c.id) ?? []
              const repliesOpen = expanded.has(c.id)
              return (
                <li key={c.id}>
                  {renderComment(c, c.id, false)}
                  {replies.length > 0 && (
                    <div className="mt-1 pl-2">
                      <button
                        type="button"
                        onClick={() => toggleReplies(c.id)}
                        aria-expanded={repliesOpen}
                        className="text-xs font-semibold text-brand-600 transition hover:underline"
                      >
                        {repliesOpen ? 'Hide replies' : `View replies (${replies.length})`}
                      </button>
                      {repliesOpen && (
                        <ul className="mt-2 space-y-2 border-l-2 border-ink-100 pl-2">
                          {replies.map((r) => (
                            <li key={r.id}>{renderComment(r, c.id, true)}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-ink-500">No comments yet. Ask if this newborn is available.</p>
        )}
        <form onSubmit={addComment} className="mt-3 flex gap-2">
          <input
            className="input min-w-0 flex-1"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Ask about this litter…"
            maxLength={300}
            aria-label={`Write a comment about the ${alert.breed} litter`}
            disabled={sending}
          />
          <button type="submit" className="btn-dark px-3" disabled={!comment.trim() || sending} aria-label="Send comment">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </form>
      </section>
    </article>
  )
}

function Alerts() {
  const { user } = useAuth()
  const toast = useToast()
  const [alerts, setAlerts] = useState<LitterAlert[] | null>(null)
  const [modal, setModal] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState({ petType: 'Dog' as PetType, breed: '', count: 1, city: user?.city ?? '' })
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const requestIdRef = useRef<string | null>(null)
  const focusNonceRef = useRef(0)
  const [focus, setFocus] = useState<AlertFocusState | null>(null)
  const [pendingDelete, setPendingDelete] = useState<LitterAlert | null>(null)
  const [deleting, setDeleting] = useState(false)
  const deleteLockRef = useRef(false)

  useEffect(() => {
    api<LitterAlert[]>('/alerts').then(setAlerts).catch((e) => { toast(errorText(e), 'error'); setAlerts([]) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Open the alert/comment thread selected from a notification.
  useEffect(() => {
    const applyTarget = (target: AlertFocusTarget) => {
      if (!target?.alertId) return
      setFocus({ ...target, nonce: ++focusNonceRef.current })
    }
    const pending = consumePendingAlertFocus()
    if (pending) applyTarget(pending)
    const onFocusRequest = (event: Event) => {
      const detail = (event as CustomEvent<AlertFocusTarget>).detail
      consumePendingAlertFocus()
      if (detail) applyTarget(detail)
    }
    window.addEventListener(ALERT_FOCUS_EVENT, onFocusRequest)
    return () => window.removeEventListener(ALERT_FOCUS_EVENT, onFocusRequest)
  }, [])

  if (!user) return null
  if (!alerts) return <p className="py-10 text-center text-ink-500">Loading alerts...</p>

  const replaceAlert = (updated: LitterAlert) =>
    setAlerts((list) => (list ?? []).map((a) => (a.id === updated.id ? updated : a)))

  const openAnnounce = () => {
    if (submittingRef.current) return
    setEditingId(null)
    requestIdRef.current = null
    setForm({ petType: 'Dog', breed: '', count: 1, city: user.city ?? '' })
    setModal(true)
  }

  const openEdit = (alert: LitterAlert) => {
    if (submittingRef.current) return
    setEditingId(alert.id)
    requestIdRef.current = null
    setForm({ petType: alert.petType, breed: alert.breed, count: alert.count, city: alert.city })
    setModal(true)
  }

  const closeModal = () => {
    if (submittingRef.current) return
    requestIdRef.current = null
    setEditingId(null)
    setModal(false)
  }

  const submitAlert = async (e: FormEvent) => {
    e.preventDefault()
    // Synchronous lock: rapid clicks or repeated Enter presses cannot fire a second request.
    if (submittingRef.current) return
    const city = form.city.trim()
    if (!city) return
    submittingRef.current = true
    setSubmitting(true)
    const editing = editingId
    try {
      if (editing) {
        const updated = await api<LitterAlert>(`/alerts/${editing}`, 'PATCH', { ...form, city })
        replaceAlert({ ...updated, comments: updated.comments ?? [] })
        toast('Litter alert updated')
      } else {
        // Keep the same request id across retries of a failed submission.
        const clientRequestId = requestIdRef.current ?? makeClientRequestId()
        requestIdRef.current = clientRequestId
        const created = await apiPostIdempotent<LitterAlert>('/alerts', { ...form, city }, clientRequestId)
        const nextAlert = { ...created, comments: created.comments ?? [] }
        setAlerts((list) => {
          const current = list ?? []
          return current.some((item) => item.id === nextAlert.id)
            ? current.map((item) => (item.id === nextAlert.id ? nextAlert : item))
            : [nextAlert, ...current]
        })
        requestIdRef.current = null
        toast('Litter alert posted')
      }
      setEditingId(null)
      setModal(false)
    } catch (err) {
      toast(errorText(err), 'error')
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const confirmDelete = async () => {
    const target = pendingDelete
    if (!target || deleteLockRef.current) return
    deleteLockRef.current = true
    setDeleting(true)
    try {
      await api(`/alerts/${target.id}`, 'DELETE')
      setAlerts((list) => (list ?? []).filter((a) => a.id !== target.id))
      if (editingId === target.id) { setEditingId(null); setModal(false) }
      setPendingDelete(null)
      toast('Litter alert deleted')
    } catch (err) {
      toast(errorText(err), 'error')
    } finally {
      deleteLockRef.current = false
      setDeleting(false)
    }
  }

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-500">New litters announced by owners. Leave a comment to ask about availability.</p>
        <button className="btn-primary" onClick={openAnnounce} disabled={submitting}><Plus className="h-4 w-4" /> Announce a litter</button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {alerts.map((a, i) => (
          <AlertCard
            key={a.id}
            alert={a}
            index={i}
            onUpdated={replaceAlert}
            canManage={canManageCommunityItem(user, a.authorId)}
            onEdit={openEdit}
            onDelete={setPendingDelete}
            focus={focus?.alertId === a.id ? focus : null}
          />
        ))}
      </div>

      <Modal open={modal} onClose={closeModal} title={editingId ? 'Edit litter alert' : 'Announce a litter'}>
        <form onSubmit={submitAlert} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Pet type">
              <select className="input" value={form.petType} onChange={(e) => setForm({ ...form, petType: e.target.value as PetType })} disabled={submitting}>{PET_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
            </Field>
            <Field label="Number born"><input type="number" min={1} max={20} className="input" value={form.count} onChange={(e) => setForm({ ...form, count: Math.max(1, Number(e.target.value) || 1) })} disabled={submitting} /></Field>
          </div>
          <Field label="Breed"><input className="input" value={form.breed} onChange={(e) => setForm({ ...form, breed: e.target.value })} placeholder="e.g. Indie" disabled={submitting} /></Field>
          <Field label="City"><input className="input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} disabled={submitting} /></Field>
          <div className="flex justify-end gap-3">
            <button type="button" className="btn-ghost" onClick={closeModal} disabled={submitting}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={submitting || !form.city.trim()}>
              {submitting
                ? <><Loader2 className="h-4 w-4 animate-spin" /> {editingId ? 'Saving…' : 'Posting…'}</>
                : editingId ? 'Save changes' : 'Post alert'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete litter alert?"
        message="This alert and all of its comments and replies will be permanently removed. This cannot be undone."
        onCancel={() => { if (!deleteLockRef.current) setPendingDelete(null) }}
        onConfirm={confirmDelete}
        busy={deleting}
      />
    </div>
  )
}
