import { useEffect, useState } from 'react'
import { MessageCircle } from 'lucide-react'
import Modal from './Modal'
import FollowButton from './FollowButton'
import { useAuth } from '../context/AuthContext'
import { useSocial } from '../context/SocialContext'
import { api, errorText } from '../lib/api'
import { requestChat } from '../lib/messageFocus'
import { isFarmer } from '../lib/roles'
import type { Route } from '../hooks/useRoute'
import type { SocialUser } from '../types'
import { initials } from '../lib/utils'

type ListKey = 'followers' | 'following' | 'mutual'

interface FollowLists {
  followers: SocialUser[]
  following: SocialUser[]
  mutual: SocialUser[]
}

const EMPTY_LISTS: FollowLists = { followers: [], following: [], mutual: [] }

const TITLES: Record<ListKey, string> = {
  followers: 'Followers',
  following: 'Following',
  mutual: 'Mutual connections',
}

/**
 * Live Followers / Following / Mutual counts. Each count opens a list modal.
 * Follow buttons inside the modal update counts across Profile, Community and Messages.
 */
export default function FollowStats({ onNavigate }: { onNavigate: (r: Route) => void }) {
  const { user } = useAuth()
  const { counts, followTick } = useSocial()
  const farmer = isFarmer(user)
  const [open, setOpen] = useState<ListKey | null>(null)
  const [lists, setLists] = useState<FollowLists>(EMPTY_LISTS)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    setError('')
    api<FollowLists>('/social/follows')
      .then((data) => {
        if (cancelled) return
        setLists(data)
        setLoading(false)
      })
      .catch((e) => {
        if (cancelled) return
        setError(errorText(e))
        setLoading(false)
      })
    return () => { cancelled = true }
  }, [open, followTick])

  if (!user) return null

  const stats: { key: ListKey; label: string; value: number }[] = [
    { key: 'followers', label: 'Followers', value: counts.followers },
    { key: 'following', label: 'Following', value: counts.following },
    { key: 'mutual', label: 'Mutual', value: counts.mutual },
  ]

  const items = open ? lists[open] : []
  const emptyText = open === 'followers'
    ? 'No followers yet.'
    : open === 'following'
      ? 'You are not following anyone yet.'
      : 'No mutual connections yet.'

  const openMessage = (person: SocialUser) => {
    setOpen(null)
    requestChat(person.id)
    onNavigate('community')
  }

  return (
    <>
      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        {stats.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => setOpen(s.key)}
            aria-label={`View ${s.label.toLowerCase()}`}
            className="card group flex min-w-0 flex-col items-center p-3.5 text-center transition hover:-translate-y-0.5 hover:ring-2 hover:ring-brand-200 sm:p-4"
          >
            <span className="font-display text-2xl font-extrabold leading-none sm:text-3xl">{s.value}</span>
            <span className="mt-1.5 text-xs font-semibold text-ink-500 group-hover:text-ink-800 sm:text-sm">{s.label}</span>
          </button>
        ))}
      </div>

      <Modal open={Boolean(open)} onClose={() => setOpen(null)} title={open ? TITLES[open] : ''}>
        {loading ? (
          <p className="py-6 text-center text-sm text-ink-500">Loading…</p>
        ) : error ? (
          <p className="py-6 text-center text-sm text-red-600">{error}</p>
        ) : items.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-500">{emptyText}</p>
        ) : (
          <ul className="grid gap-2">
            {items.map((person) => (
              <li key={person.id} className="flex items-center gap-3 rounded-2xl border border-ink-100 p-2.5">
                {person.avatar ? (
                  <img src={person.avatar} alt={person.name} className="h-10 w-10 shrink-0 rounded-full object-cover" />
                ) : (
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-500 text-sm font-bold text-white">{initials(person.name)}</span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{person.name}</p>
                  <span className={`chip mt-0.5 ${person.role === 'farmer' ? 'bg-leaf-100 text-leaf-600' : 'bg-orange-100 text-orange-700'}`}>
                    {person.role === 'farmer' ? 'Farmer' : 'Pet Owner'}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {open === 'mutual' && (
                    <button
                      type="button"
                      onClick={() => openMessage(person)}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition active:scale-95 ${
                        farmer ? 'bg-leaf-600 text-white hover:bg-leaf-700' : 'bg-orange-500 text-white hover:bg-orange-600'
                      }`}
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> Message
                    </button>
                  )}
                  <FollowButton userId={person.id} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </>
  )
}
