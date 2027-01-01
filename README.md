# Vetzora

Pet vaccination tracker with a vaccine calendar, emergency collar QR (dynamic link), pet store, AI emotion analyzer and community.

- **Frontend:** React + TypeScript + Vite + Tailwind
- **Authentication:** [Firebase Authentication](https://firebase.google.com/docs/auth) (Sign in with Google + Email/Password) on the website, verified by the API and linked to the MongoDB account
- **Database & Records:** [MongoDB Atlas](https://www.mongodb.com/atlas) through the Node API in `server/` (Mongoose + JWT)
- **Node API:** Express service that owns all database access, login/signup, and the server-only Google Gemini keys (AI features)

## Run on your computer

### 1. MongoDB Atlas

1. Create a free cluster at [mongodb.com/atlas](https://www.mongodb.com/atlas).
2. Under **Database Access**, create a database user (username + password). This is separate from your MongoDB Atlas website login; the app authenticates this user against `admin` and stores its data in `petnexa`.
3. Under **Network Access**, add your current IP address (or `0.0.0.0/0` while testing).
4. Copy the cluster host from **Connect → Drivers**, for example `cluster0.ab1cd.mongodb.net` (without `mongodb+srv://`).

### 2. Fill `server/.env`

Copy `server/.env.example` to `server/.env` (never commit it). The database and AI settings are:

| Variable | Used by |
| --- | --- |
| `MONGO_USERNAME` | Atlas database username |
| `MONGO_PASSWORD` | Atlas database password (URL-encoded automatically) |
| `MONGO_HOST` | Atlas cluster host, for example `cluster0.ab1cd.mongodb.net` |
| `MONGO_URI` | Optional full connection string that replaces the three values above |
| `JWT_SECRET` | Optional signing secret for login tokens; if empty, one is derived from the DB password |
| `FIREBASE_PROJECT_ID` | Firebase project ID used to verify Firebase ID tokens; must match the website's `VITE_FIREBASE_PROJECT_ID` |
| `GEMINI_API_KEY_ANALYZER` | Pet video emotion analysis |
| `GEMINI_API_KEY_CHAT` | Vetzora-only help chat |
| `GEMINI_VIDEO_MODEL`, `GEMINI_CHAT_MODEL` | Optional model overrides (default `gemini-3.5-flash-lite`) |
| `FRONTEND_ORIGIN` | Optional comma-separated allowed site origins |
| `EMAIL_USER` | Gmail address used to send email via `smtp.gmail.com:465` |
| `EMAIL_PASS` | Google App Password for `EMAIL_USER` (not the normal account password) |
| `PORT` | API port (default `4000`) |

Test Gmail SMTP from the server folder with `npm run test:email` (sends a test message to `p99705270@gmail.com`).

### 3. Install and start

Terminal 1 — Node API:

```
cd server
npm install
npm start
```

You should see `MongoDB connected` and `Vetzora API running on http://localhost:4000`. The starter community posts and litter alerts are inserted on the first run only.

Terminal 2 — website, from the project root:

```
npm install
npm run dev
```

The root `.env.development` points local development at `http://localhost:4000/api`. The root `.env` holds the production API URL used by `npm run build` (`VITE_API_URL`). Never put secrets in root env files: Vite exposes them to the browser.

### Firebase Authentication

The website uses Firebase Authentication for **Sign in with Google** and **Email/Password**. No Firebase keys are hardcoded in source: copy `.env.example` to `.env` and fill the `VITE_FIREBASE_*` values from **Firebase Console → Project settings → Your apps → Web app config** (these values are browser-safe, but still deployment-specific).

- **Local:** set `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, and `VITE_FIREBASE_MEASUREMENT_ID` in the root `.env`.
- **GitHub Pages:** update the same names under **Settings → Secrets and variables → Actions → Variables**; `.github/workflows/deploy.yml` passes them to `npm run build`.
- **API hosting (Render etc.):** set `FIREBASE_PROJECT_ID` to the same project ID as `VITE_FIREBASE_PROJECT_ID`; the server verifies ID tokens with `firebase-admin` (project ID only, no service-account key needed). If it is missing, `/api/auth/firebase` returns a configuration error instead of using a stale project.
- In Firebase Console → **Authentication → Settings → Authorized domains**, add every site host you use (for example `localhost`, `coder-joe2.github.io`, and your production domain).
- The website sends the Firebase ID token to `POST /api/auth/firebase`; the server verifies it and creates/links the MongoDB user, then returns the app's 30-day JWT. New accounts start with `onboardingCompleted: false` so the in-app onboarding runs.
- Existing MongoDB accounts and the custom Gmail OTP reset / Profile Security password flows continue to work. If an in-app OTP reset changes the password, the API bcrypt hash becomes authoritative and any stale Firebase password is rejected on the next sign-in.

## GitHub Pages updates & cache busting

- Vite outputs content-hashed JS/CSS bundles under `dist/assets/` so a new deployment never reuses an old asset URL.
- Every build emits `dist/version.json` with a unique `version`/`buildId`, commit SHA (`GITHUB_SHA` in Actions) and build timestamp.
- `VersionUpdater` checks `version.json` on load, tab focus/visibility, reconnect and every 5 minutes using `cache: "no-store"`. When a newer build is found it shows **Updating to latest version…** and navigates once with a cache-busting query string so GitHub Pages serves the new `index.html`. A `sessionStorage` guard prevents reload loops and falls back to a **Reload** prompt if the page is still stale.
- No Service Worker is registered, so there are no app-shell caches to invalidate.
- The GitHub Actions workflow uploads `dist/` through `actions/upload-pages-artifact@v3` and deploys it with `actions/deploy-pages@v4`.

## What is saved in MongoDB

| Collection | Contents |
| --- | --- |
| `users` | Name, email, phone, city, avatar, saved litter-alert reminders, bcrypt password hash, linked `firebaseUid`, `onboardingCompleted` |
| `pets` | Owner, pet details, emergency tag info, lost flag, random `publicId` for the QR link, optional idempotency key |
| `vaccines` | Vaccine name, due date, given date, linked to a pet, reminder time, `scheduledFor` UTC timestamp, `reminderSent` / `deliveredAt`, optional idempotency key |
| `posts` | Community posts, tag, likes (`likedBy`), embedded comments (with per-comment idempotency keys), optional post idempotency key |
| `alerts` | Newborn litter announcements, with embedded comments/replies (author, text, timestamp, parent comment, mentioned author) and an idempotency key so retries never duplicate an alert |
| `notifications` | In-app notifications for Feed post comments and newborn alert comments/replies, read state, target post/alert/comment ids and a unique `dedupeKey` so each saved comment notifies a recipient once |

Products created from Admin > Store also store an optional `clientRequestId` so retried product submissions return the existing product.

The shopping cart still lives only in the browser.

## API overview

- `POST /api/auth/firebase` (verifies a Firebase ID token from Google or Email/Password and links/creates the MongoDB user)
- `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me` (login/signup remain for legacy local accounts)
- `POST /api/auth/logout` (clears any session cookie; the browser also removes its JWT, cached user and Firebase session)
- `POST /api/auth/forgot-password`, `POST /api/auth/verify-otp`, `POST /api/auth/reset-password` (Gmail OTP reset with 10-minute expiry, rate limits, hashed single-use OTPs and auto-login)
- `PATCH /api/auth/profile`, `POST /api/auth/change-password`, `DELETE /api/auth/account`

New accounts receive a "Welcome to Vetzora!" email after signup; a failed email never blocks the Add Pet page. Password changes and resets rotate the user's token version so old login tokens are rejected.
- `GET/POST /api/pets` (idempotent create via `Idempotency-Key` / `clientRequestId`), `PATCH/DELETE /api/pets/:id`
- `GET/POST /api/vaccines` (idempotent create via `Idempotency-Key` / `clientRequestId`; stores the exact local-time reminder instant as `scheduledFor`), `PATCH/DELETE /api/vaccines/:id`, `POST /api/vaccines/:id/reminder-delivered` (atomically claims the single reminder delivery for the signed-in owner)
- `GET/POST /api/posts` (idempotent create via `Idempotency-Key` / `clientRequestId`), `PATCH/PUT/DELETE /api/posts/:id` (author or admin/owner only; delete cascades notifications), `POST /api/posts/:id/like` (accepts explicit `{ liked }` so retries never toggle twice), `POST /api/posts/:id/comments` (atomic dedup via request id; notifies the post owner unless they commented on their own post)
- `GET/POST /api/alerts` (deduplicated with `Idempotency-Key` / `clientRequestId`), `PATCH/PUT/DELETE /api/alerts/:id` (author or admin/owner only; delete cascades notifications), `POST /api/alerts/:id/comments` (top-level comments and replies via `parentId`, atomic dedup via request id; notifies the alert owner and, for replies, the parent comment author without self-notifications or duplicates)
- `GET/PUT /api/activities` (whole-list replacement, naturally idempotent)
- `GET /api/notifications`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`, `DELETE /api/notifications/:id`
- `GET /api/public/pet/:publicId` (no login; safe fields only)
- `GET /api/health`
- `POST /api/ai/analyze-video`, `POST /api/ai/chat` (login required)

Logins return a 30-day JWT which the browser keeps in `localStorage` under `vetzora:token` and sends as `Authorization: Bearer <token>`. Account deletion removes the user's pets, vaccines and user record.

## Duplicate-submission protection

- **Client guards:** every mutating form/button uses `src/lib/mutationGuard.ts` (`useSubmitGuard`, `useKeyedSubmitGuard`). Each guard takes a synchronous `useRef` lock before the first `await`, keeps `busy` true through `finally`, and the UI disables inputs/buttons and shows a spinner/label while it runs. This blocks double-clicks, Enter-key repeats and overlapping row actions.
- **Request ids:** record-creating POSTs go through `apiPostIdempotent()` in `src/lib/api.ts`. It sends a `clientRequestId` in the JSON body **and** an `Idempotency-Key` header. Retries of the same payload reuse the same id (`stableRequestId`); a new id is generated after success or when the payload changes.
- **Server dedup:** `server/idempotency.js` reads the key from the header or body. `Post`, `Alert`, `Pet`, `Vaccine` and `Product` have a unique sparse `clientRequestId` index and return the existing record on a duplicate key (`E11000`). Comment pushes on posts and alerts check the embedded `clientRequestId` atomically in `findOneAndUpdate`; notifications are created only when the comment was actually inserted and use an upsert keyed by a unique `dedupeKey` (`kind:target:savedComment:recipient`), so retries or double-clicks never create duplicate notifications. Clicking a post-comment notification opens Community → Feed, focuses the post and opens/highlights its comment thread; alert notifications open Community → Newborn Alerts and expand the matching thread. Post likes accept explicit `{ liked: boolean }` and use `$addToSet`/`$pull`, so a retried request cannot toggle the like twice. Password reset claims the single-use OTP atomically, and signup/admin user creation rely on the unique email index (`E11000` → `409`).
- **Naturally idempotent routes:** login/logout, OTP verify, profile PATCH, notification read/read-all, deletes, and the full-list `PUT /api/activities` can safely be retried. Password reset/change (`POST /api/auth/reset-password`, `POST /api/auth/change-password`) and `POST /api/auth/forgot-password` are protected by client locks, single-use OTP/cooldown rules and token rotation; they do not store a replay response, so a network retry after a lost success response is rejected or starts a new OTP rather than duplicating data.
- **Calendar reminders (Pet Owner & Farmer):** Pinning a calendar entry confirms once immediately, then schedules one reminder at the exact date/time the user chose in their local timezone (the client saves the resulting UTC `scheduledFor` timestamp). The old 2-day/1-day reminder entries are removed. At the due instant the client wakes on a timer, shows one in-app (and optionally one browser) notification, and atomically claims `POST /api/vaccines/:id/reminder-delivered` so `reminderSent` + `deliveredAt` are stored on the `Vaccine` in MongoDB. Other tabs/devices see the claimed flag and never fire it again; dismissing a future reminder also claims/cancels it, with a local pending-claim retry queue for offline failures. Editing a pin's date/time resets the state and schedules a fresh single reminder.
- **Local testing mode:** `src/lib/testingMode.ts` mirrors the same request-id maps for pets, vaccines, posts, post comments, alerts and alert comments, plus vaccine scheduling/claim fields.

## Collar QR

The QR holds a link like `https://your-site/Petnexa-s-Joe/#/pet/a1b2c3d4e5f6`. The link never changes. Anyone who scans it sees the latest details saved from the Emergency QR page, without logging in. Generate the QR from the deployed site, not from localhost.

## AI features (Google Gemini)

Two separate Google AI Studio keys power two separate features. Both are read **only on the Node server** and are never sent to the browser.

- **AI Analyzer** (`/analyzer`): upload an MP4, MOV or WebM pet video (up to 25 MB, ideally 10 to 30 seconds with one pet in frame), optionally add a question or instruction about the clip, and press Analyze video. The result is written in a fun, witty, social-media-friendly tone while staying accurate about visible behaviour; replies match the input language (English, Tamil script, or Tanglish; empty prompts default to English) and answer the prompt directly. The page shows whether a pet was detected, the most likely mood, a confidence score, the prompt answer, intensity scores for Happy / Excited / Playful / Relaxed / Scared / Stressed with visible evidence, body-language cues, activities, and practical advice. It is an AI estimate, not a veterinary diagnosis.
- **Vetzora Assistant** (floating paw button, bottom-right on every page after login): opens a text-only chat that answers questions about Vetzora only. It refuses unrelated requests and cannot perform actions in the app; it explains which page or steps the user can take instead.

API endpoints (JWT login required, rate-limited per IP):

- `POST /api/ai/analyze-video` with `multipart/form-data` fields `video` and optional `prompt` (up to 500 characters) → `{ analysis }`. The server uploads the clip to the Gemini Files API, waits for processing, analyzes it, answers the prompt in a matching language (English / Tamil / Tanglish), and deletes the uploaded file afterwards.
- `POST /api/ai/chat` with `{ "messages": [{ "role": "user" | "assistant", "text": "..." }] }` → `{ "reply": "..." }`.

If a model name changes or is unavailable in your AI Studio project, update `GEMINI_VIDEO_MODEL` / `GEMINI_CHAT_MODEL` in `server/.env` and restart the API.

## Go live

- **API (Render or similar):** deploy the `server/` folder and set `MONGO_USERNAME`, `MONGO_PASSWORD`, `MONGO_HOST` (or `MONGO_URI`), `GEMINI_API_KEY_ANALYZER`, `GEMINI_API_KEY_CHAT`, `EMAIL_USER`, `EMAIL_PASS`, optional `JWT_SECRET`, and `FRONTEND_ORIGIN=https://your-site`. In Atlas → Network Access allow `0.0.0.0/0` so the host can connect.
- **Website:** set `VITE_API_URL=https://your-api-host/api` plus all `VITE_FIREBASE_*` values (see `.env.example`) in the environment used for `npm run build` (locally the root `.env`, in CI the GitHub Actions repository Variables), run `npm run build`, and publish `dist/` (for example GitHub Pages via the included workflow). Add the deployed host under Firebase Console → Authentication → Settings → Authorized domains.
- **API + Firebase:** set `FIREBASE_PROJECT_ID` to the same project ID as the website's `VITE_FIREBASE_PROJECT_ID` on the API host and redeploy the server so `/api/auth/firebase` can verify tokens.
- **Security:** keep `server/.env`, both Gemini keys and the Gmail App Password private. Secrets shared in chat during setup should be rotated in Google AI Studio, Google Account App Passwords, and MongoDB Atlas before a public launch.

## Structure

```
server/
  index.js                  connects MongoDB, seeds starter data, starts Express
  app.js                    Express app, routes, CORS, rate limits, error handling
  db.js                     builds the Atlas connection string and connects Mongoose
  models.js                 User, Pet, Vaccine, Post, Alert schemas
  seed.js                   starter posts and alerts for an empty database
  middleware.js             JWT sign/verify (requireAuth)
  firebase.js               verifies Firebase ID tokens with the project ID
  idempotency.js            reads Idempotency-Key / clientRequestId and detects duplicate-key errors
  gemini.js                 Gemini calls, video analysis schema + prompts, chat prompt
  email.js                  reusable Gmail SMTP sendEmail utility (Nodemailer)
  scripts/testEmail.js      quick SMTP test script (`npm run test:email`)
  routes/                   auth, pets, vaccines, posts, alerts, public, ai
  loadEnv.js                always reads server/.env
src/
  lib/api.ts                fetch helpers (Bearer token, JSON + multipart, idempotent POST)
  lib/mutationGuard.ts      shared submit locks, keyed row guards and stable request ids
  lib/firebase.ts           env-driven Firebase config + lazy Auth instance (Google / Email+Password)
  lib/publicPets.ts         public QR pet lookup
  context/                  Auth, Pet (pets + vaccines), Cart, Toast
  components/VaccineCalendar.tsx   curved calendar with syringes on upcoming dates
  components/ChatWidget.tsx        floating Vetzora Assistant chat button and panel
  components/VersionUpdater.tsx    checks version.json and auto-reloads stale tabs
  pages/                    Auth, Home, Vaccination, EmergencyQR, PublicPet, Community, Store, AIAnalyzer, Profile
```

## Vaccine schedule (CSV)

1. Make a Google Sheet with this first row: `pet_type,breed,vaccine_name,age_weeks,repeat_months,notes`
   (sample: `public/vaccine-schedule-template.csv`).
2. `pet_type`: Dog, Cat, Cow, Goat, ... exactly as in the website. `breed`: a breed name, or `All`.
3. One row per early dose (`age_weeks`). `repeat_months` = booster gap (`0` = no booster). Write "Optional" in `notes` for optional vaccines.
4. File > Download > Comma Separated Values (.csv).
5. Upload in the website: Admin > Schedule. (Or, inside `server`: `npm run import:vaccines -- path/to/file.csv`.)

Each upload replaces the whole schedule. Breed rows replace the `All` rows of the same vaccine for that breed.
Dogs and cats with no uploaded rows use the built-in general list. Rabbit and bird rows are in the sample; most pet birds have no routine vaccine. Verify the data with a vet.
