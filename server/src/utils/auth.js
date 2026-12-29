const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { HttpError, asyncHandler } = require('./errors');

function jwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable is not set');
  }
  return 'viberoom-dev-secret-change-me';
}

function signToken(user) {
  return jwt.sign({ sub: String(user._id) }, jwtSecret(), {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
}

/** Verify a token and load the user. Throws HttpError(401) on any failure. */
async function authenticateToken(token) {
  if (!token || typeof token !== 'string') {
    throw new HttpError(401, 'Authentication required');
  }
  let payload;
  try {
    payload = jwt.verify(token, jwtSecret());
  } catch {
    throw new HttpError(401, 'Invalid or expired token');
  }
  const user = await User.findById(payload.sub);
  if (!user) throw new HttpError(401, 'Invalid or expired token');
  return user;
}

/** Express middleware: requires `Authorization: Bearer <token>`. */
const requireAuth = asyncHandler(async (req, res, next) => {
  const header = req.get('authorization') || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw new HttpError(401, 'Authentication required');
  req.user = await authenticateToken(token);
  next();
});

module.exports = { signToken, authenticateToken, requireAuth };
