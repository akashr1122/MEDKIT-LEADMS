require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { testConnection } = require('./config/database');
// Import routes
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const leadRoutes = require('./routes/leads');

const app = express();

// ─── Middleware ────────────────────────────────────────────
const allowedOrigins = [process.env.FRONTEND_URL].filter(Boolean);
if (process.env.NODE_ENV === 'development') {
  allowedOrigins.push('http://localhost:3000', 'http://127.0.0.1:3000');
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('CORS policy violation'));
    },
    credentials: true,
  }),
);
app.use('/api/integrations', require('./routes/integrations'));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// ─── Request Logger (dev only) ────────────────────────────
if (process.env.NODE_ENV === 'development') {
  app.use((req, res, next) => {
    console.log(`${req.method} ${req.url}`);
    next();
  });
}

// ─── Routes ───────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/statuses', require('./routes/statuses'));

// ─── Health Check ─────────────────────────────────────────
app.get('/api/health', (req, res) => {
  const sheet = require('./sheetSources').status();
  res.json({
    status: 'ok',
    clinicMetaSync: true,
    platformAnalytics: true,
    sheetAutoSync: process.env.SHEET_AUTO_SYNC === 'off' ? 'off' : sheet.started ? 'on' : 'not started',
    sheetLastTick: sheet.lastTick,
    sheetLastOk: sheet.lastOk,
    timestamp: new Date().toISOString(),
  });
});

// ─── 404 Handler ──────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ message: 'Route not found.' });
});

// ─── Error Handler ────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err.message);
  if (res.headersSent) return next(err);
  res.status(500).json({ message: 'Internal server error.' });
});

// ─── Start Server ─────────────────────────────────────────
const PORT = process.env.PORT || 5001;

const startServer = async () => {
  try {
    // Test database connection
    await testConnection();

    // Start Express
    app.listen(PORT, process.env.BIND_HOST, () => {
      if (process.env.SHEET_AUTO_SYNC !== 'off') require('./sheetSources').start();
      console.log(`🚀 Server running on http://localhost:${PORT}`);
      console.log(`📊 Environment: ${process.env.NODE_ENV || 'development'}`);
    });
  } catch (error) {
    console.error('❌ Failed to start server:', error);
    process.exit(1);
  }
};

if (require.main === module) {
  startServer();
  const tick = () =>
    require('./workflow')
      .missed()
      .catch((e) => console.error('Missed follow-ups', e.message));
  setInterval(tick, 300000).unref();
  tick();
}
module.exports = app;
