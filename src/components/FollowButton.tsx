import { Loader2, UserCheck, UserPlus } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useSocial } from '../context/SocialContext'
import { isFarmer } from '../lib/roles'

/**
 * Follow / Following toggle. Hidden on the signed-in user's own content.
 * Theme matches the active workspace: leaf-green for Farmer, orange for Pet Owner.
 */
export default function FollowButton({
  userId,
  size = 'sm',
  className = '',
}: {
  userId?: string | null
  size?: 'xs' | 'sm'
  className?: string
}) {
  const { user } = useAuth()
  const { isFollowing, isBusy, toggleFollow } = useSocial()
  if (!user || !userId || userId === user.id) return null

  const following = isFollowing(userId)
  const busy = isBusy(userId)
  const farmer = isFarmer(user)
  const sizing = size === 'xs' ? 'gap-1 px-2 py-0.5 text-[11px]' : 'gap-1.5 px-2.5 py-1 text-xs'
  const tone = following
    ? farmer
      ? 'bg-white text-leaf-700 ring-1 ring-leaf-300 hover:bg-leaf-50'
      : 'bg-white text-orange-700 ring-1 ring-orange-300 hover:bg-orange-50'
    : farmer
      ? 'bg-leaf-600 text-white shadow-sm shadow-leaf-600/25 hover:bg-leaf-700'
      : 'bg-orange-500 text-white shadow-sm shadow-orange-500/25 hover:bg-orange-600'

  return (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        void toggleFollow(userId)
      }}
      disabled={busy}
      aria-pressed={following}
      aria-label={following ? 'Unfollow' : 'Follow'}
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full font-semibold transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-60 ${sizing} ${tone} ${className}`}
    >
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : following ? (
        <UserCheck className="h-3.5 w-3.5" />
      ) : (
        <UserPlus className="h-3.5 w-3.5" />
      )}
      {following ? 'Following' : 'Follow'}
    </button>
  )
}
