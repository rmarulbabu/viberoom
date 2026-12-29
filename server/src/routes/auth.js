const express = require('express');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const { HttpError, asyncHandler } = require('../utils/errors');
const { signToken, requireAuth } = require('../utils/auth');
const { serializeUser } = require('../utils/serialize');
const {
  pickAvatarColor,
  requireObject,
  validateUsername,
  validateEmail,
  validatePassword,
  validateAvatarColor,
} = require('../utils/validate');

function createAuthRouter() {
  const router = express.Router();

  router.post(
    '/register',
    asyncHandler(async (req, res) => {
      const body = requireObject(req.body);
      const username = validateUsername(body.username);
      const email = validateEmail(body.email);
      const password = validatePassword(body.password);
      const avatarColor =
        body.avatarColor === undefined
          ? pickAvatarColor(email)
          : validateAvatarColor(body.avatarColor);

      const existing = await User.findOne({ email });
      if (existing) throw new HttpError(409, 'An account with this email already exists');

      const passwordHash = await bcrypt.hash(password, 10);
      const user = await User.create({ username, email, passwordHash, avatarColor });
      res.status(201).json({ token: signToken(user), user: serializeUser(user) });
    })
  );

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const body = requireObject(req.body);
      const email = validateEmail(body.email);
      if (typeof body.password !== 'string' || !body.password) {
        throw new HttpError(400, 'password is required');
      }
      const user = await User.findOne({ email });
      // Same message either way so we don't reveal which emails are registered.
      if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) {
        throw new HttpError(401, 'Invalid email or password');
      }
      res.json({ token: signToken(user), user: serializeUser(user) });
    })
  );

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: serializeUser(req.user) });
  });

  router.patch(
    '/profile',
    requireAuth,
    asyncHandler(async (req, res) => {
      const body = requireObject(req.body);
      if (body.username === undefined && body.avatarColor === undefined) {
        throw new HttpError(400, 'Provide username and/or avatarColor to update');
      }
      if (body.username !== undefined) req.user.username = validateUsername(body.username);
      if (body.avatarColor !== undefined) {
        req.user.avatarColor = validateAvatarColor(body.avatarColor);
      }
      await req.user.save();
      res.json({ user: serializeUser(req.user) });
    })
  );

  return router;
}

module.exports = { createAuthRouter };
