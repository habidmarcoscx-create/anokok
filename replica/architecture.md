# Architecture: VeloxChat / WhisperRoom (Anonymous E2EE Chat & Secret Messages)

## Stack (Zero-Cost, Always-Operational)

| layer | choice | why |
| --- | --- | --- |
| web | React + TypeScript + Vite + Tailwind CSS | Fast static SPA, zero SSR cold-start complexity, served directly by the Node server or any CDN |
| realtime | Native WebSockets (`ws`) | True real-time messaging, presence count, and typing indicators with zero external Pusher/Ably cost |
| database | SQLite via Node 24 built-in `node:sqlite` | Zero external DB cost, never pauses (unlike free SaaS DBs), zero native-build issues, WAL mode for concurrency |
| crypto | Browser Web Crypto API (`PBKDF2` + `AES-GCM-256`) | True zero-knowledge E2EE in the browser; server never sees plaintext or encryption keys |
| auth | Anonymous + Ephemeral `creator_token` | No accounts, no emails, no tracking; creator gets a random token in `sessionStorage` to burn/close a room |
| jobs | In-process `setInterval` cleanup (every 60s) | Automatically purges expired rooms, messages, and read-once secrets without external cron services |
| hosting | Self-contained Node.js / Docker | Runs locally with `npm run dev` / `npm start`, or deploys to any $0/free Node/Docker host |

## Schema

Tables: 2 (`rooms`, `messages`). Access rules: data-layer checks (auth verifier hash + creator token + expiry/view-limit enforcement on every query).

See `replica/schema.sql`.

## API

### F01 / F02 — Rooms & Secret Messages
| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| `POST /api/rooms` | Create encrypted room or secret message | anyone (anon) | `{ kind, salt, authVerifier, expiresInMinutes, maxViews, encryptedTitle?, encryptedSecret?, secretIv? }` | `{ id, creatorToken, expiresAt }` | F01 |
| `GET /api/rooms/:id/meta` | Get public room metadata (salt, kind, expiry, view count) | anyone with link | `id` | `{ id, kind, salt, hasPassword, expiresAt, maxViews, viewCount, messageCount }` | F02 |
| `POST /api/rooms/:id/unlock` | Verify password / consume view & fetch encrypted history | anyone with password | `{ authVerifier }` | `{ room, messages[] }` | F02 |
| `DELETE /api/rooms/:id` | Burn/delete room immediately | creator (`x-creator-token`) | `id` + header | `{ deleted: true }` | F01 |
| `GET /api/health` | Healthcheck for uptime monitors | public / monitor | — | `{ ok: true, uptime, activeRooms }` | Ops |

### F03 — Real-Time Messaging (`WS /ws?roomId=...`)
| event | direction | payload | does |
| --- | --- | --- | --- |
| `auth` | client -> server | `{ authVerifier, nicknameHash? }` | Authenticates WS connection to room |
| `message` | client <-> server | `{ id, ciphertext, iv, senderCipher, senderIv, msgType, createdAt }` | Stores & broadcasts E2EE message to all connected peers |
| `typing` | client <-> server | `{ clientId, isTyping }` | Ephemeral typing indicator (not stored) |
| `presence` | server -> client | `{ onlineCount }` | Updates live participant count |
| `burned` | server -> client | `{ reason }` | Notifies all clients when creator burns room or room expires |

## The parts that bite
- **Zero-knowledge key separation:** `PBKDF2` derives 512 bits from `(password + salt)`. First 256 bits = AES-GCM key (stays in browser memory, never sent). Second 256 bits = `authVerifier` sent to server, where it is SHA-256 hashed before storage/comparison.
- **Burn-after-reading / maxViews race condition:** Checking and incrementing `view_count` (and deleting if `max_views = 1`) must happen atomically inside a SQLite transaction.
- **Rate limiting & payload size:** In-memory sliding-window rate limiter per IP on `POST /api/rooms` and `POST /api/rooms/:id/unlock` (brute-force protection) + 2MB max payload for encrypted images/files.
- **No-cost uptime:** Single process, WAL mode SQLite, `/api/health` endpoint ready for free UptimeRobot/Cron-job pings if hosted on a sleeping free tier.

## Build order
1. Vertical slice: `POST /api/rooms`, `GET /api/rooms/:id/meta`, `POST /api/rooms/:id/unlock`, `WS /ws`, E2EE crypto helper, S01 -> S02 -> S03 -> S04.
2. Must-haves: Password protection, custom/random nickname, copy link + QR code, real-time encrypted chat, time expiration, unlimited messages, secret one-time message mode.
3. Should-haves: Max views, burn room button, typing indicator + online count, encrypted image/file sharing, custom slug.
4. Polish: Multi-language ES/EN toggle (Spanish default), WCAG AA contrast verified, mobile-first responsive UI.
