# 🎬 VibeRoom

Private watch-party rooms: create a room, share the invite link, watch
YouTube or direct video together in sync, and chat in real time.

Original branding and UI, functionally inspired by watch-party apps.
Only supported YouTube embeds and compatible direct video URLs are used;
platform restrictions and video access permissions are respected.

## Stack

- **Frontend:** React + Vite + Tailwind CSS (`client/`)
- **Backend:** Node.js + Express + Socket.IO (`server/`)
- **Database:** MongoDB via Mongoose
- **Auth:** JWT (Bearer) + bcrypt password hashing

## Features

- Register / login / logout, persistent session, profile (username, avatar colour)
- Dashboard: create room, join by code or invite link, recently joined rooms
- Private rooms with unique room ID + 6-character code + shareable invite link
- Participants list with live presence, owner controls (control mode:
  everyone / owner-only, close room), leave room
- Synchronized player: YouTube embeds and direct `.mp4` / `.webm` URLs,
  play / pause / seek / volume / fullscreen / progress, drift correction,
  late joiners land at the live position
- Real-time chat with timestamps and auto-scroll
- **Browse & Discover**: thumbnail grid, search by title, and
  Trending / Movies / Music / Entertainment categories. Tap a video and
  it starts in your room (pick an existing room or create one), synced
  for everyone. Home / Browse / Search / Browser / My Room navigation
  (bottom tab bar on mobile), plus Browse and Browser buttons in every room.
- **VibeRoom Search** (Google-style): big search bar with
  All / Videos / Images / News tabs, real result cards (title, site, URL,
  description, thumbnails), pagination, and ▶ Watch Together on video
  results. No fake results — provider failure shows an honest empty state.
- **Built-in Browser**: URL/search bar with back / forward / refresh / home.
  Words open VibeRoom Search; YouTube and direct video links become
  Watch Together in your room; other websites open in a sandboxed frame
  when they allow embedding. Before framing, the server reads the
  site's `X-Frame-Options` / CSP `frame-ancestors` headers
  (`GET /api/browser/check`); sites that refuse embedding are never
  framed and instead show a dark error screen with Open External
  Browser, search and back options — no blank "Refused to connect"
  page, and no restriction bypass.

## Run locally

Prerequisites: Node 18+, a MongoDB database (local or MongoDB Atlas free tier).

```bash
npm run install:all
cp .env.example server/.env   # then fill MONGODB_URI + JWT_SECRET
printf 'VITE_API_URL=http://localhost:5000\n' > client/.env
npm run dev:server            # terminal 1 — http://localhost:5000
npm run dev:client            # terminal 2 — http://localhost:5173
```

Open http://localhost:5173, register, create a room, and share the invite
link with a friend (second browser/incognito works for testing).

## Tests & build

```bash
npm test        # backend: auth, rooms, two-client chat + playback sync (in-memory MongoDB)
npm run build   # frontend production build -> client/dist
```

## API

All responses are JSON; errors are `{ "error": "message" }`.
Authenticated routes need `Authorization: Bearer <token>`.

| Method | Route | Body | Returns |
|---|---|---|---|
| POST | `/api/auth/register` | `{username,email,password}` | `{token,user}` |
| POST | `/api/auth/login` | `{email,password}` | `{token,user}` |
| GET | `/api/auth/me` | — | `{user}` |
| PATCH | `/api/auth/profile` | `{username?,avatarColor?}` | `{user}` |
| POST | `/api/rooms` | `{name}` | `{room}` |
| POST | `/api/rooms/join` | `{code}` (code or room ID) | `{room}` |
| GET | `/api/rooms/mine` | — | `{rooms}` recent first |
| GET | `/api/rooms/:id` | — | `{room,messages}` members only |
| POST | `/api/rooms/:id/leave` | — | `{ok}` |
| POST | `/api/rooms/:id/close` | — | `{ok}` owner only |
| PATCH | `/api/rooms/:id/settings` | `{controlMode}` | `{room}` owner only |
| GET | `/api/browse?category=&q=` | — | `{videos,source,category,query,categories}` |
| GET | `/api/search?q=&type=all\|videos\|images\|news&page=` | — | `{results,source,type,query,page,hasNext}` |
| POST | `/api/rooms/:id/playback` | `{playback}` | `{room,playback}` members only |
| GET | `/health` | — | `{status:"ok"}` |

### Socket.IO events

Connect with `auth: { token }`.

- Client → `join-room {roomId}` (ack `{ok,room,messages}` or `{error}`)
- Client → `chat-message {roomId,text}` · Server → `chat-message {message}`
- Client → `playback {roomId,playback}` · Server → `playback {playback,by}`
  (`playback = {sourceType,videoId,url,title,position,playing,updatedAt}`;
  enforced owner-only when the room control mode is `owner`)
- Server → `presence {participants}`, `system {text}`, `room-closed`

## Environment variables

See `.env.example`. Server: `PORT`, `MONGODB_URI`, `JWT_SECRET`,
`CLIENT_ORIGIN` (comma-separated allowed origins). Client: `VITE_API_URL`.
Never commit real secrets.

### Browse catalogue source

Browse works out of the box with no API key: the backend fetches public
YouTube search metadata (title, thumbnail, channel, duration) and
playback always uses the official YouTube embed, so embed permissions
are respected. Results are cached for 10 minutes. If the live catalogue
cannot be reached, a clearly labelled built-in demo catalogue of
embeddable videos is served instead.

Optional, for the official API: create a YouTube Data API v3 key in
Google Cloud Console (enable "YouTube Data API v3", create an API key,
restrict it to that API) and set `YOUTUBE_API_KEY` on the server.
Set `VIBEROOM_BROWSE_SOURCE=demo` to force the demo catalogue.

### Search API configuration

`/api/search` works with no keys: the backend parses public Bing
(web/news/images), DuckDuckGo (web) and YouTube (videos) result pages
server-side and caches results for 5 minutes. For official APIs, set
any of these **on the server only** (never in frontend code):

- `GOOGLE_SEARCH_API_KEY` + `GOOGLE_SEARCH_CX` — Google Programmable
  Search Engine (<https://programmablesearchengine.google.com/>; enable
  "Search the entire web" and image search in the engine settings).
- `BING_SEARCH_API_KEY` — Bing Web Search API v7
  (<https://www.microsoft.com/en-us/bing/apis/bing-web-search-api>).
- `YOUTUBE_API_KEY` — YouTube Data API v3 for video search (above).

Configured official APIs are tried first; rate-limit (429) and provider
errors return an empty list with an explanatory `note`, never fake
results. Embedding restrictions, CSP, X-Frame-Options and DRM are always
respected — blocked sites get an Open in Browser option.

## Deployment

1. **Database:** create a free MongoDB Atlas cluster, add a database user,
   allow network access, copy the connection string into `MONGODB_URI`.
2. **Backend (Render/Railway/Fly):** root directory `server`,
   build `npm install`, start `npm start`.
   Env: `MONGODB_URI`, `JWT_SECRET`, `CLIENT_ORIGIN=https://<your-frontend>`.
   Note the public backend URL.
3. **Frontend (Vercel/Netlify):** root directory `client`,
   build `npm run build`, output `dist`.
   Env: `VITE_API_URL=https://<your-backend>`.
   Add an SPA rewrite (all routes → `/index.html`) so invite links work.
4. Update backend `CLIENT_ORIGIN` to the real frontend origin and redeploy.

## Project structure

```
viberoom/
├── client/          # React + Vite + Tailwind frontend
├── server/          # Express + Socket.IO + Mongoose backend (+ tests)
├── .env.example
└── package.json     # convenience scripts
```

## License

MIT
