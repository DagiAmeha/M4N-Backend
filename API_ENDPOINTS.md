# Church Backend API Endpoints

This document describes all currently mounted HTTP endpoints in this repository and how to use them.

## Base Notes

- Base API prefix: `/api`
- The Flutter app defaults to `https://app.mfni.church/api`; the examples below use the Render host. Build the app with `API_BASE_URL` set to the host where this backend version is actually deployed.
- Health endpoint: `GET /health`
- Auth scheme for protected endpoints: `Authorization: Bearer <firebase_id_token>`
- Default response style is JSON with `success`, `message`, and/or `data`
- If route does not exist: `404` with `{ success: false, message: "Route <METHOD> <URL> not found" }`

## Auth & Role Rules

- `authMiddleware`: requires a Firebase ID token in `Authorization` header.
- `adminOnly` (some modules): allows users where DB `role === "admin"`.
- `adminMiddleware` (events module): allows users where DB `is_admin === true`.

## 1) Health

### `GET /health`

Basic service health check.

Example:

```bash
curl -X GET https://church-backend-s1rb.onrender.com/health
```

---

## 2) Auth (`/api/auth`)

### `POST /api/auth/register`

Register a local user record.

Body (JSON):

- `username` (string, required)
- `email` (string, required)
- `password` (string, required)
- `phone_number` (string, required)
- `firebaseUid` (string, required; created by Firebase sign-up)
- `profile_image` (string, optional)
- `role` can be sent by type, but should not be used by clients.

Example:

```bash
curl -X POST https://church-backend-s1rb.onrender.com/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "username": "john",
    "email": "john@example.com",
    "password": "secret123",
    "phone_number": "+251900000000",
    "firebaseUid": "<firebase_uid>"
  }'
```

### `POST /api/auth/session`

Verifies Firebase ID token and returns user profile from local DB.

Body (JSON):

- `idToken` (string, required)

Example:

```bash
curl -X POST https://church-backend-s1rb.onrender.com/api/auth/session \
  -H "Content-Type: application/json" \
  -d '{ "idToken": "<firebase_id_token>" }'
```

### `GET /api/auth/session` (Protected)

Checks the verified Firebase session and returns `204 No Content`. A revoked
session returns `401` with `code: "SESSION_REVOKED"`.

### `POST /api/auth/logout` (Protected)

Revokes Firebase sessions for the authenticated account on all devices. Send
the current Firebase ID token in the Authorization header. Success returns
`204 No Content`.

### `DELETE /api/auth/account` (Firebase)

Send a Firebase ID token issued for a sign-in or reauthentication within five minutes. The endpoint uses the token's UID and accepts no target account in the request. It returns `202` after removing the member profile and linked activity and saving a cleanup request for Firebase and hosted profile files. An expired or revoked token returns `401`, and an older sign-in returns `403`.

Deletion removes event registrations, notification records, device tokens, likes, and legacy comments. Transaction references, amounts, dates, and statuses remain available for reconciliation with the member identifier and donation note removed. Firebase and file cleanup retry automatically if interrupted. The app and the web portal use the same endpoint.

### `GET /api/auth/profile` (Protected)

Returns current user profile.

### `PUT /api/auth/profile` (Protected)

Update only allowed fields:

- `username` (optional)
- `profile_image` (optional)
- `phone_number` (optional)

Send JSON for text fields, or `multipart/form-data` with a `profile_image` file.

### `GET /api/auth/stats` (Protected)

Returns:

- `total_donations`
- `is_premium`
- `events_registered` (currently placeholder)

Example protected call:

```bash
curl -X GET https://church-backend-s1rb.onrender.com/api/auth/profile \
  -H "Authorization: Bearer <firebase_id_token>"
```

---

## 3) Sermons (`/api/sermons`)

### Category Endpoints

### `GET /api/sermons/categories` (Protected)

List categories.

### `POST /api/sermons/categories` (Protected + Admin)

`multipart/form-data`

- `name` (required)
- `description` (optional)
- `image` file (required)

### `PUT /api/sermons/categories/:id` (Protected + Admin)

`multipart/form-data`

- Any of: `name`, `description`, `image`

### `DELETE /api/sermons/categories/:id` (Protected + Admin)

Fails if sermons still reference the category.

### Sermon Endpoints

### `GET /api/sermons?categoryId=<mongoObjectId>` (Protected)

Required query:

- `categoryId`

### `GET /api/sermons/all` (Protected)

Lists teachings across categories. Premium audio URLs require an active subscription. Audio hosted by this backend uses an expiring playback URL.

### `GET /api/sermons/:slug` (Protected)

Fetch sermon by slug (or ObjectId fallback).
Premium audio URLs require an active subscription.

### `GET /api/sermons/:id/offline-license` (Protected)

Returns teaching metadata, the authenticated `ownerUid`, `contentVersion`, `issuedAt`, `expiresAt` and `downloadUrl`. A premium license lasts up to `SERMON_OFFLINE_DAYS` (default 7), capped at membership expiry. Free teachings have `expiresAt: null`. Renewal uses the same endpoint and can keep the existing offline copy when its `contentVersion` matches.

### `GET /api/sermons/:id/offline-file?token=...` (Protected)

Streams the teaching file for the same authenticated account that received the download URL. The link expires after 15 minutes, and the server rechecks premium access when it serves the file.

### `GET /api/sermons/:id/audio?token=...`

Streams teaching audio with an expiring playback URL issued by the teaching endpoints. Supports HTTP byte ranges and rechecks premium access for each stream request.

### `POST /api/sermons/create` (Protected + Admin)

`multipart/form-data`

- `title` (required)
- `pastor_name` (required)
- `date` (required, date string)
- `category` (required, category name; service resolves/creates category)
- `is_premium` (required boolean-like field)
- `cover_image` file (required)
- `audio_file` file (optional). External HTTP(S) URLs are supported for free teaching streams.

### `PUT /api/sermons/update/:slug` (Protected + Admin)

`multipart/form-data`

- Any sermon fields to update
- Optional files: `cover_image`, `audio_file`. External HTTP(S) audio URLs are supported for free teaching streams.

Images use `UPLOAD_DIR/public`. Teaching audio uploads use `UPLOAD_DIR/private/sermons/audio`. Existing API-hosted audio in `public/sermons/audio` remains usable through the protected routes. External premium files need a new audio upload through the dashboard.

### `DELETE /api/sermons/delete/:slug` (Protected + Admin)

Delete sermon by slug.

---

## 4) Books (`/api/books`)

### Public

### `GET /api/books`

List books for store.

### `GET /api/books/:id`

Book details (excludes `fileUrl`).

### Protected

### `GET /api/books/:id/content` (Protected)

Streams the private PDF to the authenticated purchaser for the mobile reader or offline download. Returns `403` without a completed purchase and `404` if the PDF is missing or still uses legacy storage. The response uses `Cache-Control: private, no-store` and contains no shareable file URL.

### `GET /api/books/:id/read` (Protected)

Legacy reader endpoint that checks if the user purchased the book, then returns a signed read URL.
Returns `403` if not purchased.
PDFs are stored under `UPLOAD_DIR/private` and the signed URL expires after one hour. Books with a legacy external file URL must be uploaded again by an administrator; the read endpoint returns `409` until migrated.

### `POST /api/books/:bookId/buy` (Protected)

Starts Chapa checkout for a book and returns `{ checkoutUrl: "..." }`.

### Admin

### `POST /api/books/create` (Protected + Admin)

`multipart/form-data`

- Files: `coverImage` (required), `file` (required)
- Plus book fields in body (title/author/price/category/description, etc.)

### `PUT /api/books/update/:id` (Protected + Admin)

`multipart/form-data`

- Any updatable fields
- Optional files: `coverImage`, `file`

### `DELETE /api/books/delete/:id` (Protected + Admin)

Delete a book.

Example create:

```bash
curl -X POST https://church-backend-s1rb.onrender.com/api/books/create \
  -H "Authorization: Bearer <firebase_id_token>" \
  -F "title=Sample Book" \
  -F "author=Author Name" \
  -F "price=100" \
  -F "category=Faith" \
  -F "description=Book description" \
  -F "coverImage=@./cover.jpg" \
  -F "file=@./book.pdf"
```

---

## 5) Payments (`/api/payments`)

### `POST /api/payments/initialize` (Protected)

Reserves a pending purchase before creating a Chapa checkout. The same account and book reuse an open checkout.

Body (JSON): `bookId` (required). The server uses the signed-in user's account details.

Response:

- `{ checkoutUrl: "..." }`
- `409 BOOK_ALREADY_OWNED` if the account already owns the book.
- `409 CHECKOUT_IN_PROGRESS` while the server is creating or confirming an existing checkout.

### `GET /api/payments/book/verify/:tx_ref`

Verifies a book payment and redirects to the configured payment result page.

Example initialize:

```bash
curl -X POST https://church-backend-s1rb.onrender.com/api/payments/initialize \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <firebase_id_token>" \
  -d '{
    "bookId": "<book_mongo_id>"
  }'
```

---

### `GET /api/payments/history` (Protected)

Returns `{ data: { purchases: [...], donations: [...], subscriptions: [...] } }` for the signed-in user. History shows verified payments. Clients should display `paidAt`, falling back to the legacy `startDate` for subscriptions or `createdAt` when the paid date is missing. A confirmed charge from an older duplicate checkout has status `duplicate` and needs review. It does not create another purchase or subscription period. Admin payment lists retain checkout attempts.

The server reconciles outstanding checkout attempts with Chapa in the background. It can mark a checkout abandoned after two days when Chapa explicitly reports it is unpaid. Late verified success can still complete the record. Registration, donation settlement, and subscription settlement use MongoDB transactions and require a replica set or sharded cluster, as provided by Atlas.

---

## Subscription (`/api/subscription`)

All subscription routes require a Firebase ID token.

- `GET /api/subscription/plans`: active plans in `data`, including `_id`, `price`, `currency`, and `durationDays`.
- `POST /api/subscription/:planId/initiate`: returns or reuses a Chapa checkout for the signed-in account and plan. The server determines the customer and plan price. While that paid period is active, the response is `409 PLAN_ALREADY_SUBSCRIBED`. The same plan can be purchased after it ends.
- `GET /api/subscription/my-subscription`: active subscription in `data`, or `null`.
- `DELETE /api/subscription/current/cancel`: cancels renewal; access lasts until `endDate`.
- `GET /api/payments/subscription/verify/:tx_ref`: verifies a pending Chapa payment and redirects to the configured payment result page.

Checkout needs a valid Chapa secret and a publicly reachable `BASE_URL` for callbacks. Paid access is determined from the active subscription record and its `endDate`.

---

## 6) Purchases (`/api/purchase`)

Note: mounted path is singular `purchase` (not `purchases`).

### `GET /api/purchase/library` (Protected)

Returns authenticated user library (completed purchases with populated book info).

Example:

```bash
curl -X GET https://church-backend-s1rb.onrender.com/api/purchase/library \
  -H "Authorization: Bearer <firebase_id_token>"
```

---

## 7) Events (`/api/events`)

### Public

### `GET /api/events`

Query params:

- `page` (optional, positive integer, default `1`)
- `limit` (optional, `1-100`, default `10`)
- `upcoming` (accepted for older clients, returns the event list because schedules are free text)

Returns events in newest-first order and a `pagination` object. Each event has a `type` of `regular` or `special`, with separate string fields `date` and `time`. Events created before the type field was added are returned as `regular`.

### `GET /api/events/:id`

Get single event by MongoDB id.

### `GET /api/events/my-events` (Protected)

Returns registrations for existing events in `data`. Each entry contains `event_id`, `user_id`, timestamps, and an `event` object with its title, `date`, and `time`.

### Admin

### `POST /api/events` (Protected + Admin via `is_admin`)

Body:

- `title` (required, min 3 chars)
- `description` (required)
- `type` (optional, `regular` or `special`, defaults to `regular`)
- `date` (required string, up to 120 characters, such as `Sunday` or an Amharic day/date)
- `time` (required string, up to 120 characters, such as `From 3:00` or an Amharic time)
- `location` (required)
- `cover_image` (optional URL string in JSON, or image file in multipart form data)
- `allows_registration` (optional boolean)
- `capacity` (optional positive integer or null for unlimited)

### `PUT /api/events/:id` (Protected + Admin)

Any update fields:

- `title`, `description`, `type`, `date`, `time`, `location`, `cover_image`, `allows_registration`, `is_full`, `capacity`
- Use `is_full` to set the manual override. Reads return effective `is_full` and the separate override in `manually_full`.

For multipart event updates, `cover_image` may be an image file. Boolean fields in multipart form data may be `true` or `false` strings.

### `DELETE /api/events/:id` (Protected + Admin)

Delete event.

### User Registration

### `POST /api/events/:id/register` (Protected)

Registers a user with a verified email while the event's registration is open and capacity is available. Free-text schedules do not automatically close registration.
Can return `409` for already registered/full/registration not allowed.

### `DELETE /api/events/:id/unregister` (Protected)

Unregister current user.
Can return `409` if not registered.

Example:

```bash
curl -X POST https://church-backend-s1rb.onrender.com/api/events/<event_id>/register \
  -H "Authorization: Bearer <firebase_id_token>"
```

---

## 8) Testimonies (`/api/testimonies`)

### Public

### `GET /api/testimonies`

List, search, and detail responses include `like_count` and `is_liked`. A valid optional Firebase token supplies the current viewer for `is_liked`. Responses omit member IDs and legacy comments.

Query params:

- `page` (optional, positive integer, default `1`)
- `limit` (optional, `1-100`, default `10`)

### `GET /api/testimonies/search?q=<term>`

Required query:

- `q` (non-empty)
  Optional:
- `page`, `limit`

### `GET /api/testimonies/:id`

`:id` must be positive integer.

### Authenticated

### `POST /api/testimonies/:id/like` (Protected)

Like testimony.

### `DELETE /api/testimonies/:id/like` (Protected)

Unlike testimony.

### Admin

### `POST /api/testimonies` (Protected + Admin)

Body:

- `title` (required, min 3)
- `text_content` (required, min 10)
- `posted_by` (required)
- `verse` (optional)
- `images` (optional, one uploaded image in multipart or an array with at most one URL in JSON)
- `youtube_video_id` (optional)

### `PUT /api/testimonies/:id` (Protected + Admin)

Same fields as create, all optional. At least one field required.
An uploaded image replaces the current image. Omit `images` to keep existing media or send an empty array to clear it.

### `DELETE /api/testimonies/:id` (Protected + Admin)

Delete testimony.

Example create:

```bash
curl -X POST https://church-backend-s1rb.onrender.com/api/testimonies \
  -H "Authorization: Bearer <firebase_id_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "God answered my prayer",
    "text_content": "I prayed and received help in a difficult season.",
    "posted_by": "John"
  }'
```

---

## Live status

- `GET /api/live` returns `{ data: { isLiveNow, youtubeVideoId } }` for the mobile home screen.
- When `YOUTUBE_DATA_API_KEY` is configured, the response also includes `youtubeLive` for the video selected in the dashboard. The mobile app uses that value to distinguish a scheduled, active, or ended YouTube broadcast.
- `POST /api/live/start` (Admin) accepts `{ youtubeVideoId, durationMinutes }`. The video ID must be 11 characters and the duration a whole number from 1 to 1440. The session is stored in MongoDB and expires automatically for status reads.
- `POST /api/live/stop` (Admin) stops the current session.
- `LIVE_YOUTUBE_VIDEO_ID` and `LIVE_IS_NOW` remain a fallback until the first live session is started or stopped through the dashboard.

## Admin dashboard

All routes below require a Firebase ID token and an admin account.

- `GET /api/auth/users?page=1&limit=20`: paginated user list.
- `GET /api/sermons/admin?categoryId=<mongoObjectId>` returns audio availability and `audio_needs_upload` for legacy external premium audio. Omit `categoryId` for all sermons.
- `GET /api/events/:id/registrations`: registered users and registration timestamps.
- `GET /api/purchase/all?page=1&limit=100`: paginated book purchases with book and user details.
- `GET /api/subscription/all?page=1&limit=100`: paginated subscriptions with plan and user details.
- `GET /api/donations/all?page=1&limit=100`: paginated donations with user details.
- `GET /api/dashboard/graph?year=2026`: monthly counts and amounts for completed book purchases, donations, and paid subscriptions.

## Donations

- `POST /api/donations/initialize` (Protected) accepts `{ amount, message? }` and returns `{ checkoutUrl }`. The server uses the authenticated user's email and creates a pending donation.
- The app opens the portal’s `/#/donations` page in the device browser. The form uses the donor’s signed-in website account to start Chapa checkout.
- `GET /api/donations/verify/:txRef` checks the payment with Chapa, verifies amount and currency, marks the donation complete once, and redirects to `PAYMENT_RETURN_URL` with a status query parameter.
- `CHAPA_SECRET` (or `CHAPA_TEST_SECRET_KEY`) and a public `BASE_URL` are required in the deployed backend environment. `BASE_URL` is the origin without `/api`.

## Notifications

- `POST /api/users/fcm-token` (Protected) accepts `{ token }` and saves the token for the authenticated user without duplicates.
- `DELETE /api/users/fcm-token` (Protected) accepts `{ token }` and removes that device token from the signed-in account. It returns `204` when the token is removed or already absent.
- `GET /api/users/notifications` (Protected) returns recent public teaching announcements and alerts for the signed-in account. Each item has `id`, `type`, `title`, `body`, and `receivedAt`.
- Alerts are queued for newly published teachings, verified donations, book purchases, and subscriptions. The reminder job queues one alert when the account's teaching access is within three days of ending.
- Pushes use the same stable event ID as the saved inbox. Payment and expiry pushes target the account's registered Firebase devices.

## cPanel file storage

- Deploy this backend as the Node application serving your HTTPS API domain. Images, teaching audio, and book PDFs are stored on the cPanel server's local disk. Teaching audio and book PDFs use private directories.
- Set `UPLOAD_DIR` to an **absolute, writable, persistent path outside `public_html`**, for example `/home/CPANEL_USER/church-backend/uploads`. Ensure the Node process can create directories there. Do not use a temporary directory or a path erased by redeployment.
- Set `UPLOAD_PUBLIC_URL` to the exact public prefix for media, for example `https://app.mfni.church/uploads`. The backend serves this prefix itself through `GET /uploads/...`; configure the cPanel proxy to forward that path to the Node app as well as `/api`. If `UPLOAD_PUBLIC_URL` is absent, the backend uses `BASE_URL/uploads`.
- Ensure `BASE_URL` is the public HTTPS origin of this backend, without `/api`; it is used for signed book links and payment callbacks. Example: `https://app.mfni.church`.
- New uploads are limited to 100 MB each. The cPanel web server or proxy may have a smaller body-size limit and must permit the intended audio size. Allowed files: JPEG/PNG/WebP/GIF/AVIF images, MP3/M4A/AAC/WAV/OGG/WebM audio, and PDF books.
- Back up `UPLOAD_DIR` together with MongoDB. Preserve existing teaching files in `public/sermons/audio` when deploying. For premium teachings whose audio still points to an external provider, upload the source file through the dashboard.
- Test a multipart teaching upload after deployment and open its returned `cover_image` and `audio_file` HTTPS URLs from a device. Restart the Node app after changing environment variables.

## Quick Error Reference

## Payment return page

After checkout, book, subscription, and donation browsers return to the backend verification endpoint. The backend verifies the transaction with Chapa before redirecting to `PAYMENT_RETURN_URL` with `status=success|failed|pending`, `type=book|subscription|donation`, and `reference`.

For the Mission For Nation portal, set `PAYMENT_RETURN_URL=https://mfni.church/portal/#/payment-result`. A completed book purchase points to My Library in the mobile app. The website shows plan access and payment history for the signed-in account. URL parameters never grant access.

If `PAYMENT_RETURN_URL` is omitted, the backend serves a standalone result page at `BASE_URL/payment-result`, with an account link to the portal. Pending payments should be checked in the account before retrying.

- `400`: validation or malformed input
- `401`: missing/invalid auth token
- `403`: forbidden (admin or purchase requirement not met)
- `404`: not found
- `409`: conflict (duplicate like/register states, event state)
- `500`: server/internal failure
