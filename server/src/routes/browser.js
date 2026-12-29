const express = require('express');
const { requireAuth } = require('../utils/auth');
const { HttpError, asyncHandler } = require('../utils/errors');
const { checkEmbeddable } = require('../utils/embed');

function createBrowserRouter() {
  const router = express.Router();
  router.use(requireAuth);

  // GET /api/browser/check?url=https://example.com
  // -> {embeddable: true|false|null, reason, url}
  // Reads the site's X-Frame-Options / CSP frame-ancestors so the UI
  // can show a proper error screen instead of a blank refused page.
  router.get(
    '/check',
    asyncHandler(async (req, res) => {
      const url = String(req.query.url || '').trim();
      if (!url) throw new HttpError(400, 'url is required');
      if (url.length > 2048) throw new HttpError(400, 'url is too long');
      try {
        res.json(await checkEmbeddable(url));
      } catch (err) {
        throw new HttpError(400, err.message || 'That URL cannot be checked');
      }
    })
  );

  return router;
}

module.exports = { createBrowserRouter };
