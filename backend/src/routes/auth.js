const express = require('express');
const router = express.Router();
const { login, getMe, saveLeadView, saveLeadColumns, saveLeadPageSize, saveLeadWidths } = require('../controllers/authController');
const { authenticate } = require('../middleware/auth');

// POST /api/auth/login - Public
router.post('/login', login);

// GET /api/auth/me - Authenticated
router.get('/me', authenticate, getMe);

router.put('/me/lead-view', authenticate, saveLeadView);

router.put('/me/lead-columns', authenticate, saveLeadColumns);

router.put('/me/lead-page-size', authenticate, saveLeadPageSize);

router.put('/me/lead-widths', authenticate, saveLeadWidths);

module.exports = router;
