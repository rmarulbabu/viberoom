# VibeRoom Server

Backend for VibeRoom (watch together + chat). Node.js, Express, Socket.IO,
Mongoose (MongoDB), JWT auth.

## Run

```bash
cd server
npm install
cp .env.example .env   # set MONGODB_URI and JWT_SECRET
npm start              # or: npm run dev (auto-restart)
npm test               # in-memory MongoDB, no setup needed
```

Environment: `PORT` (default 5000), `MONGODB_URI` (required — the server
exits with a clear error if it is missing), `JWT_SECRET`,
`JWT_EXPIRES_IN` (default `7d`), `CLIENT_ORIGIN` (comma-separated allowed
browser origins; unset reflects any origin for local dev).

`src/app.js` exports `createApp()` returning `{ app, server, io, presence }`
without listening or connecting to MongoDB, so tests can supply their own
database and port. `src/index.js` is the production entry point
(connects + listens).

## REST API

All errors are JSON: `{ "error": "message" }`. Authenticated routes need
`Authorization: Bearer <token>`.

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/health` | – | `{status:'ok'}` |
| POST | `/api/auth/register` | `{username,email,password}` | `201 {token,user}` |
| POST | `/api/auth/login` | `{email,password}` | `{token,user}` |
| GET | `/api/auth/me` | – | `{user}` |
| PATCH | `/api/auth/profile` | `{username?,avatarColor?}` | `{user}` |
| POST | `/api/rooms` | `{name}` | `201 {room}` |
| POST | `/api/rooms/join` | `{code}` (6-char code or room id) | `{room}` |
| GET | `/api/rooms/mine` | – | `{rooms}` recent first, closed excluded |
| GET | `/api/rooms/:id` | – | `{room,messages}` members only, last 100 messages |
| POST | `/api/rooms/:id/leave` | – | `{ok:true}` |
| POST | `/api/rooms/:id/close` | – | `{ok:true}` owner only |
| PATCH | `/api/rooms/:id/settings` | `{controlMode}` | `{room}` owner only |

`user = {id, username, email, avatarColor}`

`room = {id, code, name, ownerId, ownerName, participants:[{id,username,avatarColor,online}], playback:{sourceType:'youtube'|'direct'|null, videoId, url, title, position, playing, updatedAt, updatedBy}, controlMode:'everyone'|'owner', closed, createdAt, updatedAt}`

Notes:

- If the owner leaves, ownership passes to the longest-standing remaining
  member; a room whose last member leaves is closed.
- `playback.position` is the position at `playback.updatedAt`. If
  `playing` is true, clients should extrapolate:
  `position + (Date.now() - Date.parse(updatedAt)) / 1000`.

## Socket.IO

Connect with `io(url, { auth: { token } })`.

Client → server:

- `join-room {roomId}` with ack callback → `{ok:true, room, messages}` or `{error}`
- `chat-message {roomId, text}` (optional ack `{ok,message}` / `{error}`)
- `playback {roomId, playback:{sourceType,videoId,url,title,position,playing}}`
  (optional ack `{ok,playback}` / `{error}`; rejected for non-owners when
  `controlMode` is `'owner'`)
- `leave-room {roomId}` (optional; leaves the live channel, keeps membership)

Server → client:

- `presence {participants}` — membership with live `online` flags
- `chat-message {message}` — broadcast to the whole room, sender included
- `playback {playback, by}` — broadcast to everyone *except* the sender;
  `by` is the sender's user id
- `room-closed {roomId, room}`
- `room-updated {room}` — e.g. control mode changed
- `system {text}` — join/leave notices and playback-control rejections
