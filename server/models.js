import mongoose from 'mongoose'
import crypto from 'crypto'

const { Schema, model } = mongoose

// Every JSON response uses `id` (not `_id`) and never leaks the password hash.
const json = {
  virtuals: true,
  versionKey: false,
  transform: (_doc, ret) => {
    delete ret._id
    delete ret.passwordHash
    delete ret.tokenVersion
    delete ret.firebaseUid
    if (ret.createdAt && !ret.time) ret.time = ret.createdAt
    return ret
  },
}
const opts = { timestamps: true, toJSON: json }

const userSchema = new Schema({
  name: String,
  // unique creates the lookup index used by login/signup.
  email: { type: String, unique: true, lowercase: true, trim: true },
  phone: String,
  city: String,
  avatar: String,
  passwordHash: String,
  // Firebase Auth UID. Sparse so older/local-only accounts without it are allowed.
  firebaseUid: { type: String, unique: true, sparse: true },
  savedAlerts: { type: [String], default: [] },
  // Bumped on password changes/resets so tokens issued before the change stop working.
  tokenVersion: { type: Number, default: 0 },
  // The owner is chosen by the OWNER_EMAIL env variable, never stored or set from the website.
  // 'user' stays in the enum so older accounts remain readable; roleOf maps them to pet_owner.
  role: { type: String, enum: ['user', 'pet_owner', 'farmer', 'admin'], default: 'pet_owner' },
  // Active workspace (Pet Owner or Farmer). Admin/owner privilege stays in `role`
  // so switching workspaces never overwrites admin access.
  accountType: { type: String, enum: ['pet_owner', 'farmer'] },
  blocked: { type: Boolean, default: false },
  mustChangePassword: { type: Boolean, default: false },
  // New accounts start onboarding until the welcome/profile/animal/tour flow is finished.
  onboardingCompleted: { type: Boolean, default: true },
}, opts)

export const User = model('User', userSchema)

const passwordResetOtpSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  otpHash: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  used: { type: Boolean, default: false },
  attempts: { type: Number, default: 0 },
  sentAt: { type: Date, default: Date.now },
  usedAt: Date,
}, opts)
// Automatically remove expired OTP records; route handlers also check expiresAt explicitly.
passwordResetOtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export const PasswordResetOtp = model('PasswordResetOtp', passwordResetOtpSchema)

const petSchema = new Schema({
  ownerId: { type: Schema.Types.ObjectId, ref: 'User' },
  name: String,
  type: String,
  breed: { type: String, default: '' },
  gender: { type: String, default: 'Male' },
  birthDate: { type: String, default: '' },
  photo: { type: String, default: '' },
  emergency: Schema.Types.Mixed,
  isLost: { type: Boolean, default: false },
  // Keeps Pet Owner profiles and Farmer livestock profiles separate under one account.
  workspace: { type: String, enum: ['pet_owner', 'farmer'], default: 'pet_owner' },
  publicId: { type: String, unique: true, default: () => crypto.randomBytes(6).toString('hex') },
  // Client-generated key so retried or double-clicked submissions never create duplicate pets.
  clientRequestId: { type: String, unique: true, sparse: true },
}, opts)
// Covers the pet-list query and its createdAt sort without an in-memory sort.
petSchema.index({ ownerId: 1, createdAt: 1 })

export const Pet = model('Pet', petSchema)

const vaccineSchema = new Schema({
  ownerId: { type: Schema.Types.ObjectId, ref: 'User' },
  petId: { type: String },
  name: String,
  dueDate: String,
  givenDate: String,
  emoji: String,
  reminder: { type: Boolean, default: true },
  reminderTime: String,
  // Absolute UTC instant of the single reminder, computed from the user's local date + time.
  scheduledFor: { type: Date, default: null },
  // Set once when the scheduled reminder is delivered/claimed so no tab, device or retry fires it twice.
  reminderSent: { type: Boolean, default: false },
  deliveredAt: { type: Date, default: null },
  // Client-generated key so retried or double-clicked submissions never create duplicate entries.
  clientRequestId: { type: String, unique: true, sparse: true },
}, opts)
// Covers list-by-owner, list-by-owner+pet and cascade delete by pet.
vaccineSchema.index({ ownerId: 1, petId: 1 })
vaccineSchema.index({ reminderSent: 1, scheduledFor: 1 })

export const Vaccine = model('Vaccine', vaccineSchema)

// One row of the vaccine schedule CSV. An empty breed means the row applies to all breeds.
const vaccineRuleSchema = new Schema({
  petType: { type: String, required: true },
  breed: { type: String, default: '' },
  vaccine: { type: String, required: true },
  ageWeeks: { type: Number, required: true },
  repeatMonths: { type: Number, default: 0 },
  notes: { type: String, default: '' },
}, opts)

export const VaccineRule = model('VaccineRule', vaccineRuleSchema)

const commentSchema = new Schema({
  author: String,
  // Account that wrote the comment, used for reply notifications.
  authorId: { type: String, default: '' },
  text: String,
  createdAt: { type: Date, default: Date.now },
  // Client-generated key checked atomically on push so retried comments are not duplicated.
  clientRequestId: { type: String, default: '' },
}, { toJSON: json })

const postSchema = new Schema({
  authorId: String,
  author: String,
  // Public workspace role at the time of posting, used for Pet Owner / Farmer badges.
  authorRole: { type: String, enum: ['pet_owner', 'farmer'], default: 'pet_owner' },
  text: String,
  tag: String,
  likedBy: { type: [String], default: [] },
  comments: { type: [commentSchema], default: [] },
  // Client-generated key so retried or double-clicked submissions never create duplicate posts.
  clientRequestId: { type: String, unique: true, sparse: true },
}, opts)
postSchema.index({ authorId: 1 })

export const Post = model('Post', postSchema)

const alertCommentSchema = new Schema({
  author: String,
  // Account that wrote the comment/reply, used to notify the parent comment author.
  authorId: { type: String, default: '' },
  text: String,
  createdAt: { type: Date, default: Date.now },
  // Set on replies: the top-level comment id they belong to and the author being replied to.
  parentId: { type: String, default: null },
  replyToAuthor: { type: String, default: '' },
  replyToAuthorId: { type: String, default: '' },
  // Client-generated key checked atomically on push so retried comments/replies are not duplicated.
  clientRequestId: { type: String, default: '' },
}, {
  versionKey: false,
  toJSON: {
    virtuals: true,
    transform: (_doc, ret) => {
      delete ret._id
      return ret
    },
  },
})

const alertSchema = new Schema({
  petType: String,
  breed: String,
  count: Number,
  city: String,
  date: String,
  author: String,
  // Account that posted the alert, so comment notifications can reach its owner.
  authorId: String,
  // Client-generated key so retried or double-clicked submissions never create duplicates.
  clientRequestId: { type: String, unique: true, sparse: true },
  // Replies from signed-in users asking about the newborn litter.
  comments: { type: [alertCommentSchema], default: [] },
}, opts)

export const Alert = model('Alert', alertSchema)

// In-app notifications generated by other users' activity (comments, follows, missed messages).
const notificationSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: ['alert_comment', 'post_comment', 'follow', 'message'], default: 'alert_comment' },
  title: String,
  message: String,
  // Alert comment target: alertId + top-level commentId (replyId when the notification is a reply).
  alertId: String,
  // Feed post comment target: postId + saved commentId.
  postId: String,
  commentId: String,
  replyId: String,
  // Message notification target: the account that sent the missed message.
  partnerId: String,
  // Follow notification target: the account that started following the recipient.
  followerId: String,
  actorId: String,
  actorName: String,
  // One notification per saved comment + recipient, enforced by the unique index.
  dedupeKey: { type: String, unique: true, sparse: true },
  readAt: Date,
}, opts)
notificationSchema.index({ userId: 1, createdAt: -1 })

export const Notification = model('Notification', notificationSchema)

const productSchema = new Schema({
  // String ids keep the original pr1..pr10 ids, so existing carts keep working.
  _id: { type: String, default: () => crypto.randomBytes(8).toString('hex') },
  name: { type: String, required: true },
  category: { type: String, enum: ['Food', 'Toys', 'Care', 'Beds', 'Wear'], required: true },
  price: { type: Number, required: true, min: 0 },
  blurb: { type: String, default: '' },
  imageUrl: { type: String, default: '' },
  affiliateUrl: { type: String, default: '' },
  icon: { type: String, default: 'gift' },
  tone: { type: String, default: 'bg-brand-100 text-brand-700' },
  rating: { type: Number, default: 4.5 },
  // Client-generated key so retried admin product submissions return the same product.
  clientRequestId: { type: String, unique: true, sparse: true },
}, opts)

export const Product = model('Product', productSchema)

const activitySchema = new Schema({
  ownerId: { type: Schema.Types.ObjectId, ref: 'User' },
  name: String,
  animalType: String,
  entries: { type: [Schema.Types.Mixed], default: [] },
}, opts)
activitySchema.index({ ownerId: 1, createdAt: 1 })

export const Activity = model('Activity', activitySchema)

// Follow relationship between two accounts. The unique compound index stops duplicate follows.
const followSchema = new Schema({
  followerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  followingId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, opts)
followSchema.index({ followerId: 1, followingId: 1 }, { unique: true })
followSchema.index({ followingId: 1 })

export const Follow = model('Follow', followSchema)

// One-to-one direct message between two accounts. Persisted in MongoDB.
const messageSchema = new Schema({
  senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  recipientId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  text: { type: String, required: true, maxlength: 1000 },
  readAt: { type: Date, default: null },
  // When the 30-minute unread nudge becomes due, and when it was actually sent.
  nudgeAt: { type: Date, default: null },
  nudgedAt: { type: Date, default: null },
  // Client-generated key so retried or double-clicked sends never create duplicate messages.
  clientRequestId: { type: String, unique: true, sparse: true },
}, opts)
messageSchema.index({ senderId: 1, recipientId: 1, createdAt: 1 })
messageSchema.index({ recipientId: 1, readAt: 1 })
messageSchema.index({ nudgeAt: 1, nudgedAt: 1 })

export const Message = model('Message', messageSchema)

// Remembers one-time jobs, so deleted starter products do not come back on restart.
export const Flag = model('Flag', new Schema({ _id: String }))
