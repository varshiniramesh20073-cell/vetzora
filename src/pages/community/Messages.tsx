import { useCallback, useEffect, useRef, useState, type FormEvent, type UIEvent } from 'react'
import { ArrowLeft, Loader2, MessageCircle, Search, Send } from 'lucide-react'
import FollowButton from '../../components/FollowButton'
import { useAuth } from '../../context/AuthContext'
import { useSocial } from '../../context/SocialContext'
import { useToast } from '../../context/ToastContext'
import { api, apiPostIdempotent, errorText } from '../../lib/api'
import { clearStableRequestId, stableRequestId, type PendingRequest } from '../../lib/mutationGuard'
import { MESSAGE_FOCUS_EVENT, consumePendingChat } from '../../lib/messageFocus'
import { isFarmer } from '../../lib/roles'
import type { Conversation, DirectMessage, SocialUser } from '../../types'
import { initials } from '../../lib/utils'

function formatMessageTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (date.toDateString() === now.toDateString()) return time
  return `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`
}

function PersonAvatar({ person, className = 'h-10 w-10 text-sm' }: { person: SocialUser; className?: string }) {
  return person.avatar ? (
    <img src={person.avatar} alt={person.name} className={`${className} shrink-0 rounded-full object-cover`} />
  ) : (
    <span className={`${className} grid shrink-0 place-items-center rounded-full font-bold text-white ${person.role === 'farmer' ? 'bg-leaf-500' : 'bg-orange-500'}`}>{initials(person.name)}</span>
  )
}

function RoleBadge({ role }: { role: SocialUser['role'] }) {
  return (
    <span className={`chip ${role === 'farmer' ? 'bg-leaf-100 text-leaf-600' : 'bg-orange-100 text-orange-700'}`}>
      {role === 'farmer' ? 'Farmer' : 'Pet Owner'}
    </span>
  )
}

export default function Messages() {
  const { user } = useAuth()
  const toast = useToast()
  const { followTick, messageTick, refresh } = useSocial()
  const farmer = isFarmer(user)
  const [conversations, setConversations] = useState<Conversation[] | null>(null)
  const [people, setPeople] = useState<SocialUser[] | null>(null)
  const [query, setQuery] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [active, setActive] = useState<SocialUser | null>(null)
  const [messages, setMessages] = useState<DirectMessage[] | null>(null)
  const [chatError, setChatError] = useState('')
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const sendLockRef = useRef(false)
  const sendRequestRef = useRef<PendingRequest | null>(null)
  const activeIdRef = useRef<string | null>(null)
  const messageListRef = useRef<HTMLDivElement>(null)
  // Auto-scroll only when the reader is at the bottom (or just sent a message).
  const nearBottomRef = useRef(true)
  const lastMessageIdRef = useRef<string | null>(null)

  const loadConversations = useCallback(() => {
    api<Conversation[]>('/social/conversations')
      .then(setConversations)
      .catch((e) => { toast(errorText(e), 'error'); setConversations([]) })
  }, [toast])

  const loadPeople = useCallback(() => {
    api<SocialUser[]>('/social/users')
      .then(setPeople)
      .catch((e) => { toast(errorText(e), 'error'); setPeople([]) })
  }, [toast])

  const loadChat = useCallback(async (partnerId: string) => {
    try {
      // Opening (or focusing) the chat marks the other person's messages as read.
      const data = await api<{ user: SocialUser; messages: DirectMessage[] }>(`/social/messages/${partnerId}`)
      if (activeIdRef.current !== partnerId) return
      setActive(data.user)
      setMessages(data.messages)
      setChatError('')
      void refresh()
    } catch (err) {
      if (activeIdRef.current !== partnerId) return
      setChatError(errorText(err))
      setMessages([])
    }
  }, [refresh])

  const resetThreadView = () => {
    nearBottomRef.current = true
    lastMessageIdRef.current = null
  }

  const openChat = useCallback((partner: SocialUser) => {
    activeIdRef.current = partner.id
    setActiveId(partner.id)
    setActive(partner)
    setMessages(null)
    setChatError('')
    setText('')
    nearBottomRef.current = true
    lastMessageIdRef.current = null
    void loadChat(partner.id)
  }, [loadChat])

  const openChatById = useCallback((partnerId: string) => {
    activeIdRef.current = partnerId
    setActiveId(partnerId)
    setActive(null)
    setMessages(null)
    setChatError('')
    setText('')
    nearBottomRef.current = true
    lastMessageIdRef.current = null
    void loadChat(partnerId)
  }, [loadChat])

  const closeChat = () => {
    activeIdRef.current = null
    setActiveId(null)
    setActive(null)
    setMessages(null)
    setChatError('')
    setText('')
    resetThreadView()
  }

  useEffect(() => {
    loadConversations()
  }, [loadConversations, followTick, messageTick])

  useEffect(() => {
    loadPeople()
  }, [loadPeople, followTick])

  // Live message updates: reload the open chat only while the tab is visible.
  useEffect(() => {
    const id = activeIdRef.current
    if (!id) return
    if (document.visibilityState !== 'visible') return
    void loadChat(id)
  }, [messageTick, loadChat])

  // Clearing unread on focus: re-open the focused thread so new messages are marked read.
  useEffect(() => {
    if (!activeId) return
    const sync = () => {
      if (document.visibilityState !== 'visible') return
      const id = activeIdRef.current
      if (!id) return
      void loadChat(id)
    }
    window.addEventListener('focus', sync)
    window.addEventListener('online', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.removeEventListener('focus', sync)
      window.removeEventListener('online', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [activeId, loadChat])

  // Short fallback sync while the real-time stream is disconnected.
  useEffect(() => {
    const onSync = () => {
      loadConversations()
      const id = activeIdRef.current
      if (id && document.visibilityState === 'visible') void loadChat(id)
    }
    window.addEventListener('vetzora:social-sync', onSync)
    return () => window.removeEventListener('vetzora:social-sync', onSync)
  }, [loadConversations, loadChat])

  useEffect(() => {
    if (!activeId) return
    const found = conversations?.find((c) => c.user.id === activeId)?.user
    if (found) setActive(found)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followTick])

  // Open the conversation requested from Profile > Mutual > Message.
  useEffect(() => {
    const apply = (partnerId: string | null) => {
      if (partnerId) openChatById(partnerId)
    }
    apply(consumePendingChat())
    const onFocusRequest = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail
      consumePendingChat()
      if (detail) apply(detail)
    }
    window.addEventListener(MESSAGE_FOCUS_EVENT, onFocusRequest)
    return () => window.removeEventListener(MESSAGE_FOCUS_EVENT, onFocusRequest)
  }, [openChatById])

  // Auto-scroll to bottom only for a new incoming/sent message (or first open).
  // A refetch of the same messages never moves the reader's manual scroll position.
  useEffect(() => {
    const el = messageListRef.current
    if (!el || !messages) return
    const last = messages.length > 0 ? messages[messages.length - 1] : null
    const lastId = last?.id ?? null
    const isNew = lastId !== null && lastId !== lastMessageIdRef.current
    const isOwn = Boolean(last && last.senderId === user?.id)
    const shouldScroll = lastMessageIdRef.current === null || (isNew && (nearBottomRef.current || isOwn))
    lastMessageIdRef.current = lastId
    if (shouldScroll) {
      nearBottomRef.current = true
      el.scrollTop = el.scrollHeight
    }
  }, [messages, activeId, user?.id])

  const onThreadScroll = (event: UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget
    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  if (!user) return null

  const send = async (e: FormEvent) => {
    e.preventDefault()
    const partnerId = activeIdRef.current
    const body = text.trim()
    if (!body || !partnerId || sendLockRef.current) return
    sendLockRef.current = true
    setSending(true)
    try {
      const requestId = stableRequestId(sendRequestRef, `${partnerId}:${body}`)
      const created = await apiPostIdempotent<DirectMessage>(`/social/messages/${partnerId}`, { text: body }, requestId)
      clearStableRequestId(sendRequestRef)
      if (activeIdRef.current === partnerId) {
        setMessages((prev) => {
          const list = prev ?? []
          return list.some((m) => m.id === created.id) ? list : [...list, created]
        })
      }
      setText('')
      loadConversations()
    } catch (err) {
      toast(errorText(err), 'error')
    } finally {
      sendLockRef.current = false
      setSending(false)
    }
  }

  const searchText = query.trim().toLowerCase()
  const matchesQuery = (person: SocialUser) => !searchText || person.name.toLowerCase().includes(searchText)
  // Search shows every match; otherwise list people the user does not follow yet.
  const discovery = (people ?? []).filter((person) => matchesQuery(person) && (searchText ? true : !person.isFollowing))
  const discoveryTitle = searchText ? 'Search results' : 'Suggested users to follow'
  const activeUser = active ?? conversations?.find((c) => c.user.id === activeId)?.user ?? null
  const ownBubble = farmer ? 'bg-leaf-600 text-white' : 'bg-orange-500 text-white'
  const unreadBadge = farmer ? 'bg-leaf-600' : 'bg-orange-500'

  return (
    <div className="mx-auto grid max-w-5xl gap-4 lg:h-[min(72vh,660px)] lg:min-h-[420px] lg:grid-cols-[320px_minmax(0,1fr)]">
      <aside className={`card min-w-0 p-4 sm:p-5 lg:min-h-0 lg:overflow-y-auto ${activeId ? 'hidden lg:block' : ''}`}>
        <h2 className="text-lg font-bold">Messages</h2>
        <p className="mt-0.5 text-xs text-ink-500">Follow people and chat directly with them.</p>

        <label className="relative mt-3 block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden />
          <input
            type="search"
            className="input pl-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search users to follow..."
            aria-label="Search users to follow"
          />
        </label>

        <section className="mt-5" aria-label="Chat list">
          <h3 className="text-xs font-bold uppercase tracking-wide text-ink-500">Chats</h3>
          {conversations === null ? (
            <p className="mt-3 text-sm text-ink-500">Loading chats…</p>
          ) : conversations.length === 0 ? (
            <p className="mt-3 text-sm text-ink-500">Follow someone to start a chat.</p>
          ) : (
            <ul className="mt-2 grid gap-1.5">
              {conversations.map((c) => (
                <li key={c.user.id}>
                  <button
                    type="button"
                    onClick={() => openChat(c.user)}
                    className={`flex w-full items-center gap-3 rounded-2xl p-2.5 text-left transition ${
                      activeId === c.user.id
                        ? farmer
                          ? 'bg-leaf-50 ring-1 ring-leaf-200'
                          : 'bg-orange-50 ring-1 ring-orange-200'
                        : 'hover:bg-ink-50'
                    }`}
                  >
                    <PersonAvatar person={c.user} className="h-10 w-10 text-sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-semibold">{c.user.name}</p>
                        {c.user.isFollowing && <span className="shrink-0 text-[10px] font-semibold text-ink-400">Following</span>}
                      </div>
                      <p className={`truncate text-xs ${c.unread > 0 ? 'font-semibold text-ink-800' : 'text-ink-500'}`}>
                        {c.lastMessage
                          ? `${c.lastMessage.senderId === user.id ? 'You: ' : ''}${c.lastMessage.text}`
                          : 'Start a conversation'}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {c.lastMessage && <span className="text-[10px] text-ink-400">{formatMessageTime(c.lastMessage.createdAt)}</span>}
                      {c.unread > 0 && (
                        <span className={`grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[10px] font-bold text-white ${unreadBadge}`}>
                          {c.unread > 99 ? '99+' : c.unread}
                        </span>
                      )}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-5" aria-label={discoveryTitle}>
          <h3 className="text-xs font-bold uppercase tracking-wide text-ink-500">{discoveryTitle}</h3>
          {people === null ? (
            <p className="mt-3 text-sm text-ink-500">Loading people…</p>
          ) : people.length === 0 ? (
            <p className="mt-3 text-sm text-ink-500">No other Vetzora users yet.</p>
          ) : discovery.length === 0 ? (
            <p className="mt-3 text-sm text-ink-500">
              {searchText ? 'No users match your search.' : 'You follow everyone here.'}
            </p>
          ) : (
            <ul className="mt-2 grid gap-2">
              {discovery.map((person) => (
                <li key={person.id} className="flex items-center gap-3 rounded-2xl border border-ink-100 p-2.5">
                  <PersonAvatar person={person} className="h-9 w-9 text-xs" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{person.name}</p>
                    <RoleBadge role={person.role} />
                  </div>
                  <FollowButton userId={person.id} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>

      <section className={`card min-w-0 flex-col overflow-hidden p-4 sm:p-5 lg:flex lg:min-h-0 ${activeId ? 'flex max-lg:fixed max-lg:inset-x-0 max-lg:bottom-[calc(4.05rem_+_env(safe-area-inset-bottom))] max-lg:top-16 max-lg:z-50 max-lg:min-h-0 max-lg:rounded-none max-lg:border-0 max-lg:p-0' : 'hidden lg:flex'}`}>
        {!activeId ? (
          <div className="grid h-full min-h-[280px] flex-1 place-items-center text-center">
            <div>
              <MessageCircle className="mx-auto h-8 w-8 text-ink-300" />
              <p className="mt-2 text-sm text-ink-500">Select a chat to start messaging.</p>
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col max-lg:px-4 max-lg:pb-3 max-lg:pt-3 lg:min-h-0">
            <header className="flex shrink-0 items-center gap-3 border-b border-ink-100 pb-3">
              <button
                type="button"
                onClick={closeChat}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-ink-500 text-white transition hover:bg-ink-600 active:scale-95"
                aria-label="Back to messages"
                title="Back to messages"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              {activeUser ? (
                <>
                  <PersonAvatar person={activeUser} className="h-11 w-11 text-sm ring-2 ring-ink-100" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{activeUser.name}</p>
                    <RoleBadge role={activeUser.role} />
                  </div>
                </>
              ) : (
                <p className="flex-1 text-sm text-ink-500">Loading chat…</p>
              )}
              {activeUser && <FollowButton userId={activeUser.id} />}
            </header>

            <div
              ref={messageListRef}
              onScroll={onThreadScroll}
              className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain py-3"
            >
              {chatError ? (
                <p className="py-6 text-center text-sm text-red-600">{chatError}</p>
              ) : messages === null ? (
                <p className="grid h-full place-items-center text-sm text-ink-500"><Loader2 className="h-4 w-4 animate-spin" /></p>
              ) : messages.length === 0 ? (
                <p className="grid h-full place-items-center text-sm text-ink-500">No messages yet. Say hello.</p>
              ) : (
                messages.map((m) => {
                  const mine = m.senderId === user.id
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${mine ? ownBubble : 'bg-ink-100 text-ink-800'}`}>
                        <p className="whitespace-pre-wrap break-words">{m.text}</p>
                        <p className={`mt-1 text-[10px] ${mine ? 'text-white/75' : 'text-ink-400'}`}>{formatMessageTime(m.createdAt)}</p>
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            <form onSubmit={send} className="flex shrink-0 items-center gap-2 border-t border-ink-100 pt-3">
              <div className="relative min-w-0 flex-1">
                <input
                  className="input w-full rounded-full py-3 pr-12"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Write a message..."
                  maxLength={1000}
                  disabled={sending}
                  aria-label="Write a message"
                />
                <button
                  type="submit"
                  className={`absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-white transition active:scale-95 disabled:opacity-50 ${farmer ? 'bg-leaf-600' : 'bg-orange-500'}`}
                  disabled={!text.trim() || sending}
                  aria-label="Send message"
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </button>
              </div>
            </form>
          </div>
        )}
      </section>
    </div>
  )
}
