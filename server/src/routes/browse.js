const express = require('express');
const { requireAuth } = require('../utils/auth');
const { HttpError, asyncHandler } = require('../utils/errors');
const { CATEGORIES, getCatalogue } = require('../utils/catalogue');

function createBrowseRouter() {
  const router = express.Router();
  router.use(requireAuth);

  // GET /api/browse?category=trending|movies|music|entertainment&q=search
  // -> {videos, source, category, query, categories}
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const category = String(req.query.category || 'trending').toLowerCase();
      if (!CATEGORIES[category]) {
        throw new HttpError(400, `category must be one of: ${Object.keys(CATEGORIES).join(', ')}`);
      }
      const query = String(req.query.q || '').trim();
      if (query.length > 120) throw new HttpError(400, 'q is too long');
      const result = await getCatalogue({ category, query });
      res.json({
        ...result,
        categories: Object.entries(CATEGORIES).map(([id, c]) => ({ id, label: c.label })),
      });
    })
  );

  return router;
}

module.exports = { createBrowseRouter };
