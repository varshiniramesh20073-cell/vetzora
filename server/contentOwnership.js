import { roleOf } from './roles.js'

/** Admin and owner accounts may moderate any community item. */
export function isPrivilegedUser(user) {
  const role = roleOf(user)
  return role === 'admin' || role === 'owner'
}

/** Matches content stored with either the MongoDB user id or the linked Firebase uid. */
export function matchesAuthor(user, authorId) {
  if (!user || authorId === undefined || authorId === null) return false
  const id = String(authorId).trim()
  if (!id) return false
  const userId = String(user._id ?? user.id ?? '')
  if (userId && id === userId) return true
  const firebaseUid = typeof user.firebaseUid === 'string' ? user.firebaseUid : ''
  return Boolean(firebaseUid && id === firebaseUid)
}

/** Owners can edit/delete their own posts; admins/owners can moderate anything. */
export function canManageContent(user, item) {
  if (!user || !item) return false
  return isPrivilegedUser(user) || matchesAuthor(user, item.authorId)
}
