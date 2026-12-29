const express = require('express');
const { requireAuth } = require('../utils/auth');
const { HttpError, asyncHandler } = require('../utils/errors');
const { TYPES, search } = require('../utils/search');

function createSearchRouter() {
  const router = express.Router();
  router.use(requireAuth);

  // GET /api/search?q=&type=all|videos|images|news&page=1
  // -> {results, source, type, query, page, hasNext, note?}
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const query = String(req.query.q || '').trim();
      if (!query) throw new HttpError(400, 'q is required');
      if (query.length > 160) throw new HttpError(400, 'q is too long');
      const type = String(req.query.type || 'all').toLowerCase();
      if (!TYPES.includes(type)) {
        throw new HttpError(400, `type must be one of: ${TYPES.join(', ')}`);
      }
      const page = Number(req.query.page || 1);
      if (!Number.isInteger(page) || page < 1 || page > 10) {
        throw new HttpError(400, 'page must be an integer between 1 and 10');
      }
      res.json(await search({ query, type, page }));
    })
  );

  return router;
}

module.exports = { createSearchRouter };
