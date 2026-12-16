const express = require('express');
const router = express.Router();
const {
  getAll,
  create,
  update,
  deactivate,
} = require('../controllers/userController');
const { authenticate, authorize } = require('../middleware/auth');

// All routes require admin authentication
router.use(authenticate, authorize('admin'));

router.use((req, res, next) => {
  const { role, segments, autoAssign } = req.body || {};
  if (
    (role && !['calling_agent', 'demo_agent'].includes(role)) ||
    (segments !== undefined &&
      (!Array.isArray(segments) ||
        !segments.every((s) => require('../crm').keys.includes(s)))) ||
    (autoAssign !== undefined && typeof autoAssign !== 'boolean')
  )
    return res
      .status(400)
      .json({ message: 'Invalid role or segment selection' });
  next();
});
// GET /api/users - Get all users
router.get('/', getAll);

// POST /api/users - Create user
router.post('/', create);

// PUT /api/users/:id - Update user
router.put('/:id', update);

// DELETE /api/users/:id - Deactivate user
router.delete('/:id', deactivate);

module.exports = router;
