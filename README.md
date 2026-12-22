# π PiProof

**1 KYC-Verified Pioneer = 1 Pass.** PiProof is an anti-scalper event ticketing and door check-in app built for Pi Network. It lets hosts launch free drops, paid Pi tickets, or refundable anti-no-show deposit events with instant QR gate verification.

## Features
- **Pi Identity Authentication:** Verified `@username` and `pi_uid` login via the Pi SDK with JWT session handling and automatic 401 session reset.
- **Anti-Scalper Ticketing:** Free drops enforce one pass per verified Pioneer; duplicate claims are blocked server-side.
- **Pi Payments & Deposits:** Supports paid tickets and refundable no-show deposit stakes using `window.Pi.createPayment` with server approval and completion.
- **Event Discovery & Host Controls:** Filter by Free / Paid / Hosted by Me, search by title/city/`@host`, sort by newest/spots/popularity, edit capacity with validation, share `?event=slug` deep links, and delete events via a confirmation modal.
- **Zero-Bloat Event Covers:** Built-in gradient/grid presets plus optional HTTPS image URLs or compressed Cloudinary uploads.
- **Door Check-In & Host Roster:** Live camera QR scanner (`html5-qrcode`), manual secret-code verification, duplicate-scan rejection, searchable guest roster, manual check-in, and CSV export/copy.

## Tech Stack
- **Frontend:** React, Vite, Axios, `qrcode.react`, `html5-qrcode` (deployed on Vercel)
- **Backend:** Node.js, Express, MongoDB (deployed on Render)
- **Network:** Pi Network SDK v2.0

## Environment Variables
### Client (`client/.env`)
- `VITE_API_URL` — Backend API base URL ending in `/api`
- `VITE_PI_SANDBOX` — `true` for Pi Sandbox, `false` for production
- `VITE_CLOUDINARY_CLOUD_NAME` *(optional)* — Cloudinary cloud name for cover uploads
- `VITE_CLOUDINARY_UPLOAD_PRESET` *(optional)* — Unsigned upload preset

### Server (`server/.env`)
- `AUTH_SECRET` — 32-byte random hex string for signing session tokens
- `MONGO_URI` — MongoDB connection string
- `PI_API_KEY` — Pi Network developer API key

## Pi Browser WebView Note
PiProof runs natively inside Pi Browser for KYC authentication, Pi payments, and live QR door check-ins. Because Pi Browser's embedded WebView restricts `blob:` file downloads, new-tab spawns, and binary image clipboard writes, guests can use **Fullscreen QR** and **Copy Code** for gate entry, and hosts can use **Copy CSV** in the Host Guest Roster to export attendee records directly to a spreadsheet or notes app.
