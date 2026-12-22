# CareSync — Next-Gen Telehealth & Specialist Care Booking Platform (Server)

Express + TypeScript + MongoDB backend for **CareSync**, a telehealth appointment booking platform with role-based dashboards, Stripe payments, and a Gemini-powered health assistant.

- [Live application](https://caresync-client-peach.vercel.app)
- [Live API health](https://caresync-server-delta.vercel.app/api/health)
- [Client repository](https://github.com/Asaduzzaman8088/caresync-client)

## Tech Stack

- Node.js 20+, TypeScript, Express 4
- MongoDB (official `mongodb` driver — no Mongoose)
- Zod validation, access JWTs, and rotating httpOnly refresh cookies
- Stripe Checkout (test mode) with verified, idempotent webhooks
- Google Gemini (`@google/genai`) for informational symptom triage
- Google Identity Services for Google login, ImgBB for avatar uploads
- Vitest + Supertest + `mongodb-memory-server` for tests

## Architecture

```
src/
├── config/        env validation, DB connection, indexes, Stripe, Gemini
├── middleware/    authenticate, authorize, validate, errorHandler, rateLimiter
├── modules/       auth, users, doctors, departments, clinics, slots,
│                  appointments, payments, prescriptions, reviews, wishlist,
│                  analytics, ai-assistant, admin
├── routes/        API router mounted at /api
├── types/         domain models and Express request augmentation
├── utils/         ApiError, ApiResponse, asyncHandler, jwt, password, helpers, stripeCheckout
├── app.ts         Express app (helmet, CORS, webhook raw body, JSON, cookies, routes)
└── server.ts      startup, DB connect, reservation sweeper, graceful shutdown
```

Every module follows `*.routes.ts` → `*.controller.ts` → `*.service.ts` → `*.validation.ts`. Services own all database access and authorization checks; controllers only translate HTTP.

### Database Structure

Database name: `DB_NAME` (default `caresync`). Collections:

| Collection | Key fields | Notes |
| --- | --- | --- |
| `users` | name, email, passwordHash, role (`Admin`/`Operator`/`User`), image, phone, bio, googleId, isActive | unique email, partial unique googleId |
| `doctors` | userId, fullName, departmentId, specialization, qualifications, experience, licenseNumber, licenseDocument, bio, consultationFee, clinicIds, location, languages, rating, totalReviews, verificationStatus, isVerified, isActive | unique userId, partial unique licenseNumber |
| `departments` | name, slug, description, icon, image, isActive | unique slug |
| `clinics` | name, address, location, phone, description, image, coordinates, isActive | 2dsphere index on coordinates |
| `slots` | doctorId, clinicId, date, startTime, endTime, startAt, endAt, consultationFee, consultationMode, status (`Available`/`Reserved`/`Booked`), reservedBy, reservationExpiresAt, appointmentId | unique `{doctorId, clinicId, date, startTime}` |
| `appointments` | patientId, doctorId, slotId, clinicId, appointmentDate, startTime, endTime, consultationFee, consultationMode, symptoms, medicalHistory, status, paymentStatus, transactionId, active, cancellationReason | partial unique `{slotId}` where `active: true` prevents duplicate active bookings |
| `transactions` | patientId, doctorId, appointmentId, stripeSessionId, stripePaymentIntentId, amount (minor units), currency, paymentStatus, paymentMethod, receiptUrl | partial unique indexes on session/intent ids |
| `prescriptions` | appointmentId, patientId, doctorId, diagnosis, medications[], instructions, consultationNotes | unique appointmentId |
| `reviews` | patientId, doctorId, appointmentId, rating (1–5), comment | unique appointmentId |
| `wishlists` | patientId, doctorIds[] | unique patientId |
| `refresh_tokens` | userId, tokenHash, expiresAt, revokedAt | unique tokenHash, TTL on expiresAt |
| `stripe_events` | eventId, type, processedAt | unique eventId, TTL 30 days (webhook idempotency) |

### Booking & Double-Booking Prevention

1. `POST /api/appointments` validates the doctor, slot, date/time and patient details.
2. The slot is atomically moved `Available → Reserved` with a reservation expiry (`SLOT_RESERVATION_MINUTES`); overlapping/reserved slots are rejected with `409 SLOT_UNAVAILABLE`.
3. Paid appointments create a Stripe Checkout Session; free appointments are confirmed immediately.
4. A partial unique index on `appointments.slotId` (`active: true`) guarantees only one active appointment per slot even under races.
5. Stripe webhooks confirm payment (or the `GET /api/payments/session/:sessionId` endpoint independently syncs the session status).
6. Unpaid reservations expire via a background sweeper (`sweepExpiredReservations`, 60s interval) and `checkout.session.expired`; slots are released or appointments cancelled with refunds where required.

## Environment Variables

Copy `.env.example` to `.env` and fill in values. Never commit `.env`.

```env
NODE_ENV=development
PORT=4000
CLIENT_URL=http://localhost:3000
CORS_ORIGINS=

MONGODB_URI=mongodb://localhost:27017
DB_NAME=caresync

JWT_SECRET=
JWT_EXPIRES_IN=15m
JWT_REFRESH_SECRET=
JWT_REFRESH_EXPIRES_IN=7d
COOKIE_DOMAIN=

GOOGLE_CLIENT_ID=

STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_CURRENCY=usd
STRIPE_SUCCESS_URL=
STRIPE_CANCEL_URL=

GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite

IMGBB_API_KEY=

RESEND_API_KEY=
EMAIL_FROM=
CRON_SECRET=

BCRYPT_ROUNDS=12
SLOT_RESERVATION_MINUTES=15

ADMIN_EMAIL=admin@caresync.test
ADMIN_PASSWORD=
ALLOW_DEMO_SEED=false
```

- `CORS_ORIGINS` is an optional comma-separated allowlist in addition to `CLIENT_URL`.
- Set `GOOGLE_CLIENT_ID` to the Google Identity Services Web client ID also used by the frontend. The frontend receives the ID token in a JavaScript callback, and the server verifies it against this client ID.
- Set `RESEND_API_KEY` and `EMAIL_FROM` to send password reset links. `EMAIL_FROM` must use a sender verified in Resend. In local development without those settings, the reset form can use the development token returned by the API.
- Set `CRON_SECRET` (at least 16 characters) on Vercel. The daily reservation cleanup runs at 03:00 UTC. Public availability also includes expired holds, which the booking service reclaims when a patient books. The standalone API runs a sweep every minute.
- `STRIPE_SUCCESS_URL` should point to your client, e.g. `http://localhost:3000/payment/success?session_id={CHECKOUT_SESSION_ID}`. `STRIPE_CANCEL_URL` e.g. `http://localhost:3000/payment/cancel`.

## Installation

```bash
npm install
npm run ensure-indexes
npm run seed                # departments + clinics; add ALLOW_DEMO_SEED=true for demo accounts/data
npm run create-admin        # creates/updates an Admin from ADMIN_EMAIL / ADMIN_PASSWORD
npm run dev                 # http://localhost:4000
```

Other scripts: `npm run build`, `npm start`, `npm run typecheck`, `npm run lint`, `npm run test`.

## API Overview

Base URL: `/api`. Successful responses use `{ success: true, data: ... }`; errors use `{ success: false, error: { code, message, details? } }`.

Auth: send `Authorization: Bearer <accessToken>` for protected routes. Refresh token is set as an httpOnly cookie by login/register/google and rotated by `/auth/refresh`.

- **Health**: `GET /health`
- **Support**: `POST /support/tickets` accepts a name, email, subject, and message. Administrators read tickets via `GET /admin/support-tickets` or the Support tab in the dashboard.
- **Auth**: `POST /auth/register`, `POST /auth/login`, `POST /auth/google`, `POST /auth/google/link` (authenticated), `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/forgot-password`, `POST /auth/reset-password`
- **Users**: `GET /users/profile`, `PATCH /users/profile`, `PATCH /users/password`, `POST /users/avatar` (multipart field `image`, uploaded to ImgBB server-side)
- **Departments**: `GET /departments`, `GET /departments/:id`, `POST /departments` (Admin), `PATCH /departments/:id` (Admin), `DELETE /departments/:id` (Admin)
- **Clinics**: `GET /clinics`, `GET /clinics/:id`, `POST /clinics` (Admin), `PATCH /clinics/:id` (Admin), `DELETE /clinics/:id` (Admin)
- **Doctors**: `GET /doctors` (filters: `department`, `minFee`, `maxFee`, `location`, `search`, `sort`, `page`, `pageSize`), `GET /doctors/featured`, `GET /doctors/:id`, `GET /doctors/me` (Operator), `POST /doctors` (Operator), `PATCH /doctors/me` (Operator), `GET /doctors/pending` (Admin), `PATCH /doctors/:id/verify` (Admin), `PATCH /doctors/:id/status` (Admin), `PATCH /doctors/:id` (Operator owner/Admin)
- **Slots**: `GET /slots` (`doctorId`, `departmentId`, `date`, `from`, `to`, `mode`, `status`; public sees `Available` only), `POST /slots` (Operator), `PATCH /slots/:id` (Operator owner), `DELETE /slots/:id` (Operator owner)
- **Appointments**: `POST /appointments` (User), `GET /appointments`, `GET /appointments/my`, `GET /appointments/:id`, `PATCH /appointments/:id/cancel`, `PATCH /appointments/:id/status` (Operator/Admin), `PATCH /appointments/:id/meeting` (owning Operator; paid confirmed online consultation link).
- **Payments**: `POST /payments/create-checkout-session` (User), `POST /payments/webhook` (Stripe signature, raw body), `GET /payments/session/:sessionId`, `GET /payments/history`, `GET /payments/transactions`, `GET /payments/:id`
- **Prescriptions**: `POST /prescriptions` (Operator), `GET /prescriptions`, `GET /prescriptions/my`, `GET /prescriptions/appointment/:appointmentId`, `GET /prescriptions/:id`, `PATCH /prescriptions/:id`
- **Reviews**: `GET /reviews`, `GET /reviews/doctor/:doctorId`, `GET /reviews/appointment/:appointmentId`, `POST /reviews` (User, completed appointment only), `PATCH /reviews/:id`, `DELETE /reviews/:id`
- **Wishlist** (User): `GET /wishlist`, `POST /wishlist/:doctorId`, `DELETE /wishlist/:doctorId`
- **Analytics**: `GET /analytics/operator` (Operator; aggregation pipeline with `$match`, `$group`, `$project` for earnings, monthly revenue/volume, ratings), `GET /analytics/admin` (Admin; totals, status breakdown, monthly revenue, top doctors, popular departments, recent appointments)
- **AI Assistant**: `POST /ai/symptom-checker` and `POST /ai/chat` / `POST /ai-assistant/chat` (authenticated, rate-limited; accepts `symptoms`, optional `age`, `gender`, `duration`, `additionalContext`, and follow-up `history[]`)
- **Admin**: `GET /admin/users`, `PATCH /admin/users/:id/status`, `PATCH /admin/users/:id/role`, `GET /admin/doctors`, `GET /admin/doctors/pending`, `PATCH /admin/doctors/:id/verify`, `GET /admin/transactions`

Role and ownership checks are enforced server-side on every protected endpoint. Unauthenticated requests return `401`; insufficient role/ownership returns `403`.

## Stripe Integration Setup

1. Create a Stripe account in **Test mode** and copy the secret key into `STRIPE_SECRET_KEY`.
2. Set `STRIPE_CURRENCY` (default `usd`) and the success/cancel URLs above.
3. Forward webhooks locally with the Stripe CLI:

```bash
stripe login
stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.expired,payment_intent.succeeded,payment_intent.payment_failed,charge.refunded --forward-to http://localhost:4000/api/payments/webhook
```

4. Copy the `whsec_...` signing secret printed by the CLI into `STRIPE_WEBHOOK_SECRET` and restart the server.

For deployment, register the same events on the deployed `/api/payments/webhook` endpoint in Stripe and configure that endpoint's own signing secret in the server deployment environment. Keep the webhook listener running during local testing. The payment success page also verifies the Checkout Session server-side and retrieves its receipt if available.

The webhook route is mounted with `express.raw({ type: 'application/json' })` **before** `express.json()`. Supported events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded`. Processed Stripe event IDs are stored in `stripe_events` to guarantee idempotency.

### Stripe Test Cards

Use the official Stripe test cards from https://docs.stripe.com/testing:
- Success: `4242 4242 4242 4242`, any future expiry, any CVC, any postal code.
- Decline: `4000 0000 0000 0002`.

Never trust the frontend success URL alone; the server confirms payment only from verified webhooks or a server-side Stripe session retrieval.

## Gemini Configuration

1. Create an API key in Google AI Studio and set `GEMINI_API_KEY` (server-side only; never expose to the client).
2. Optionally set `GEMINI_MODEL` (default `gemini-3.5-flash-lite`).
3. The assistant returns structured JSON triage with a fixed disclaimer, emergency red-flag guidance, and matched CareSync departments. It never diagnoses or prescribes. AI endpoints are authenticated and rate-limited.

## ImgBB Configuration

Set `IMGBB_API_KEY` on the server. Avatar uploads use `POST /api/users/avatar` (`multipart/form-data`, field `image`) and the key never reaches the browser.

## API Testing

```bash
npm run test
```

Tests run against an in-memory MongoDB instance and cover auth, doctor search/filtering, slot booking/double-booking prevention, Stripe checkout/webhook idempotency and refunds, and the AI assistant (mocked external services).

Manual smoke test:

```bash
curl http://localhost:4000/api/health
```

## Test Credentials

Demo data is only seeded when `ALLOW_DEMO_SEED=true` (`npm run seed`). Demo accounts use password `Demo@12345`:

- Patient: `patient@caresync.test`
- Doctor 1: `doctor1@caresync.test`
- Doctor 2: `doctor2@caresync.test`

The live assignment sandbox uses the same demo patient and specialist credentials listed above. The admin email is `admin@caresync.test`; its password is provided privately to evaluators. For a reproducible **local-only** admin account, set `ADMIN_EMAIL=admin@caresync.test` and `ADMIN_PASSWORD=LocalAdmin@12345` in a local test database environment, then run `npm run create-admin`. Demo seeding is for assessment and test databases only, never a real medical service.
