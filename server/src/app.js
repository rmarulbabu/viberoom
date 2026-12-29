const http = require('http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Server } = require('socket.io');

const { Presence } = require('./utils/presence');
const { HttpError } = require('./utils/errors');
const { createAuthRouter } = require('./routes/auth');
const { createRoomsRouter } = require('./routes/rooms');
const { createBrowseRouter } = require('./routes/browse');
const { createSearchRouter } = require('./routes/search');
const { createBrowserRouter } = require('./routes/browser');
const { registerSocket } = require('./socket');

/**
 * Allowed browser origins from CLIENT_ORIGIN (comma-separated).
 * Unset in dev -> reflect any origin so local frontends just work.
 */
function corsOrigin() {
  const raw = process.env.CLIENT_ORIGIN;
  if (!raw || !raw.trim()) return true;
  const allowed = raw.split(',').map((o) => o.trim()).filter(Boolean);
  return (origin, callback) => {
    // Non-browser clients (curl, tests) send no Origin: allow them.
    if (!origin || allowed.includes(origin)) return callback(null, true);
    return callback(new HttpError(403, 'Origin not allowed'));
  };
}

/**
 * Build the Express app + HTTP server + Socket.IO instance without
 * listening or connecting to MongoDB, so tests can wire up their own
 * database (e.g. mongodb-memory-server) and an ephemeral port.
 *
 * @returns {{ app: import('express').Express, server: import('http').Server,
 *             io: import('socket.io').Server, presence: Presence }}
 */
function createApp() {
  const app = express();
  const presence = new Presence();
  const origin = corsOrigin();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin, credentials: true }));
  app.use(express.json({ limit: '100kb' }));

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 1000,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again later' },
  });
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 200,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts, please try again later' },
  });

  app.get('/health', (req, res) => res.json({ status: 'ok' }));

  // Socket.IO needs the HTTP server; routes need io to emit presence etc.
  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin, credentials: true } });
  registerSocket(io, presence);

  const browseLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many browse requests, please try again later' },
  });

  app.use('/api/auth', authLimiter, createAuthRouter());
  app.use('/api/rooms', apiLimiter, createRoomsRouter({ io, presence }));
  app.use('/api/browse', browseLimiter, createBrowseRouter());
  app.use('/api/search', browseLimiter, createSearchRouter());
  app.use('/api/browser', browseLimiter, createBrowserRouter());

  app.use((req, res) => res.status(404).json({ error: 'Not found' }));

  // Central error handler: every error leaves as JSON {error}.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Request body is not valid JSON' });
    }
    if (err && err.name === 'ValidationError') {
      const first = Object.values(err.errors || {})[0];
      return res.status(400).json({ error: first ? first.message : 'Validation failed' });
    }
    if (err && err.code === 11000) {
      return res.status(409).json({ error: 'That value is already in use' });
    }
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return { app, server, io, presence };
}

module.exports = { createApp, createServer: createApp };
