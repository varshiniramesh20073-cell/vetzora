export type PetType =
  | 'Dog' | 'Cat' | 'Bird' | 'Rabbit' | 'Other'
  | 'Cow' | 'Bull / Ox' | 'Buffalo' | 'Goat' | 'Sheep' | 'Pig'
  | 'Chicken / Poultry' | 'Duck' | 'Quail' | 'Turkey'

/** Roles a person can choose when signing up. */
export type SignupRole = 'pet_owner' | 'farmer'
/** Stored account roles. Legacy 'user' accounts are treated as pet owners. */
export type UserRole = SignupRole | 'admin' | 'owner' | 'user'

export type FarmAnimalType =
  | 'cow' | 'bull_ox' | 'buffalo' | 'goat' | 'sheep' | 'chicken'
  | 'duck' | 'quail' | 'turkey' | 'pig' | 'rabbit'

export type FarmActivityKind = 'milk' | 'egg' | 'livestock'
export type PoultryVariant = 'Naattu Kozhi' | 'Broiler' | 'Layer'

export interface FarmActivityEntry {
  id: string
  date: string
  time?: string
  createdAt: string
  animalName?: string
  litres?: number
  morningLitres?: number
  eveningLitres?: number
  pricePerLitre?: number
  variant?: PoultryVariant
  eggCount?: number
  pricePerEgg?: number
  count?: number
  notes?: string
  revenue: number
  cost?: number
}

export interface FarmActivity {
  id: string
  name: string
  animalType: FarmAnimalType
  entries: FarmActivityEntry[]
  createdAt: string
  updatedAt?: string
}

export interface User {
  id: string
  name: string
  email: string
  phone: string
  city: string
  avatar?: string
  savedAlerts?: string[]
  /** Privilege/display role ('admin'/'owner' privileges are kept separate from the active workspace). */
  role?: UserRole
  /** Active workspace chosen at signup or in Profile > Account. */
  accountType?: SignupRole
  /** False only for brand-new accounts that still need the onboarding flow. */
  onboardingCompleted?: boolean
  mustChangePassword?: boolean
  createdAt: string
}

export interface AppNotification {
  id: string
  kind: 'welcome' | 'vaccine' | 'alert_comment' | 'post_comment' | 'follow' | 'message'
  title: string
  message: string
  createdAt: string
  /** Newborn alert notification target: the alert and comment thread to open. */
  alertId?: string
  /** Feed post notification target: the post and comment to open. */
  postId?: string
  commentId?: string
  replyId?: string
  /** Missed message notification target: the account that sent the message. */
  partnerId?: string
  /** Follow notification target: the account that started following. */
  followerId?: string
  actorId?: string
  actorName?: string
  /** Local date (YYYY-MM-DD) when this notification becomes due. Omit for immediate notifications. */
  remindOn?: string
  /** Local time (HH:MM) on remindOn. Omit for date-only/immediate notifications. */
  remindTime?: string
  /** Exact UTC timestamp for calendar/vaccine reminders that fire once at a scheduled instant. */
  scheduledFor?: string
  /** Set locally when the scheduled reminder has been delivered (mirrors the server flag). */
  reminderSent?: boolean
  // Timestamp when the scheduled reminder was delivered.
  deliveredAt?: string
  readAt?: string
  browserNotifiedAt?: string
  vaccineId?: string
  petId?: string
  petName?: string
  vaccineName?: string
  emoji?: string
  dueDate?: string
}

export interface EmergencyInfo {
  altPhone: string
  address: string
  vetName: string
  vetPhone: string
  bloodGroup: string
  medical: string
}

export interface Pet {
  id: string
  name: string
  type: PetType
  breed: string
  gender: 'Male' | 'Female'
  birthDate: string
  /** Optional uploaded animal photo, stored as a small resized data URL. */
  photo?: string
  emergency?: EmergencyInfo
  publicId?: string
  isLost?: boolean
  /** Which workspace this profile belongs to. Older records are derived from type. */
  workspace?: SignupRole
}

export interface PublicPet {
  name: string
  type: PetType
  breed: string
  ownerName: string
  ownerPhone: string
  isLost: boolean
  emergency: EmergencyInfo
  updatedAt: number
}

export interface Vaccine {
  id: string
  petId: string
  name: string
  dueDate: string
  givenDate?: string
  /** Optional custom emoji shown on the calendar under the date. */
  emoji?: string
  /** Whether reminders are enabled for this entry. Older records omit it (treated as enabled). */
  reminder?: boolean
  /** Local time (HH:MM) when the single exact reminder should fire. */
  reminderTime?: string
  /** Exact UTC timestamp of the single scheduled reminder. */
  scheduledFor?: string | null
  /** True once the scheduled reminder has been claimed/delivered. */
  reminderSent?: boolean
  /** Timestamp when the reminder was delivered. */
  deliveredAt?: string | null
}

/** One row of the vaccine schedule uploaded as CSV. An empty breed means all breeds. */
export interface VaccineRule {
  id: string
  petType: PetType
  breed: string
  vaccine: string
  ageWeeks: number
  repeatMonths: number
  notes: string
}

export interface PostComment {
  id: string
  author: string
  /** Account that wrote the comment, used for the Follow button. */
  authorId?: string
  text: string
}

export interface Post {
  id: string
  author: string
  authorId?: string
  /** Public workspace role shown as a badge on community posts. */
  authorRole?: SignupRole
  text: string
  tag: string
  time: string
  likedBy: string[]
  comments: PostComment[]
}

export interface AlertComment {
  id: string
  author: string
  /** Account that wrote the comment/reply, used for the Follow button. */
  authorId?: string
  text: string
  createdAt: string
  /** Set on replies: the top-level comment id this reply belongs to. */
  parentId?: string | null
  /** Author mentioned with @username when this reply is rendered. */
  replyToAuthor?: string
}

export interface LitterAlert {
  id: string
  petType: PetType
  breed: string
  count: number
  city: string
  date: string
  author: string
  /** Account that posted the alert; used for edit/delete ownership checks. */
  authorId?: string
  comments?: AlertComment[]
}

export interface SocialUser {
  id: string
  name: string
  avatar?: string
  role: SignupRole
  isFollowing?: boolean
  isFollower?: boolean
}

export interface DirectMessage {
  id: string
  senderId: string
  recipientId: string
  text: string
  createdAt: string
  readAt?: string | null
}

export interface Conversation {
  user: SocialUser
  lastMessage: {
    id: string
    text: string
    senderId: string
    createdAt: string
    readAt?: string | null
  } | null
  unread: number
}

export type ProductCategory = 'Food' | 'Toys' | 'Care' | 'Beds' | 'Wear'

export type PetEmotion = 'happy' | 'excited' | 'playful' | 'relaxed' | 'scared' | 'stressed'

export interface EmotionScore {
  emotion: PetEmotion
  /** 0 to 100, how strongly the visible cues support this emotion. */
  score: number
  evidence: string
}

export interface VideoAnalysis {
  petDetected: boolean
  petType: string
  primaryEmotion: PetEmotion | 'unknown'
  /** 0 to 100, how clear and consistent the visible signals are. */
  confidence: number
  summary: string
  /** Direct answer to the optional user question/instruction (empty when none was asked). */
  answer?: string
  emotions: EmotionScore[]
  behaviors: string[]
  activities: string[]
  advice: string
}

export interface Product {
  id: string
  name: string
  category: ProductCategory
  price: number
  icon: 'bone' | 'fish' | 'bed' | 'shirt' | 'pill' | 'cookie' | 'bath' | 'gift' | 'heart' | 'dog'
  tone: string
  blurb: string
  rating: number
  imageUrl?: string
  affiliateUrl?: string
}
