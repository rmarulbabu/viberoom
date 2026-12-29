require('dotenv').config();

const mongoose = require('mongoose');
const { createApp } = require('./app');
const { connectDB } = require('./db');

async function main() {
  if (!process.env.MONGODB_URI) {
    console.error(
      '[viberoom] ERROR: MONGODB_URI is not set, so the server cannot start.\n' +
        '  Copy server/.env.example to server/.env and set MONGODB_URI, e.g.\n' +
        '    MONGODB_URI=mongodb://127.0.0.1:27017/viberoom   (local MongoDB)\n' +
        '  or your MongoDB Atlas connection string. Also set a long random JWT_SECRET.'
    );
    process.exit(1);
  }
  if (!process.env.JWT_SECRET) {
    if (process.env.NODE_ENV === 'production') {
      console.error('[viberoom] ERROR: JWT_SECRET is not set. Refusing to start in production.');
      process.exit(1);
    }
    console.warn(
      '[viberoom] WARNING: JWT_SECRET is not set; using an insecure dev secret. ' +
        'Set JWT_SECRET in server/.env before deploying.'
    );
  }

  await connectDB();
  console.log('[viberoom] Connected to MongoDB');

  const { server } = createApp();
  const port = Number(process.env.PORT) || 5000;
  server.listen(port, () => {
    console.log(`[viberoom] Server listening on http://localhost:${port}`);
  });

  const shutdown = (signal) => {
    console.log(`[viberoom] ${signal} received, shutting down`);
    server.close(async () => {
      await mongoose.disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[viberoom] Failed to start:', err.message);
  process.exit(1);
});
