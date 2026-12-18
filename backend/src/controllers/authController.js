const jwt = require('jsonwebtoken');
const { User, Setting } = require('../models');
const { route, check } = require('../crm');

const viewKey = id => 'lead-view:' + id;

const columnsKey = id => 'lead-columns:' + id;

const widthsKey = id => 'lead-widths:' + id;
const saveLeadWidths = route(async ({ user, body }) => {
  const widths = body?.leadWidths;
  check(widths && typeof widths === 'object' && !Array.isArray(widths) &&
    Object.keys(widths).length <= 128 && Object.entries(widths).every(([key, px]) =>
      /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) && Number.isInteger(px) && px >= 80 && px <= 800
    ), 'Invalid column widths');
  await Setting.upsert({ key: widthsKey(user.id), value: JSON.stringify(widths) });
  return { leadWidths: widths };
});

const pageSizeKey = id => 'lead-page-size:' + id;
const pageSizes = [10, 25, 50, 100];

const saveLeadPageSize = route(async ({ user, body }) => {
  const leadPageSize = body?.leadPageSize;
  check(pageSizes.includes(leadPageSize), 'Invalid rows per page');
  await Setting.upsert({ key: pageSizeKey(user.id), value: String(leadPageSize) });
  return { leadPageSize };
});

const saveLeadColumns = route(async ({ user, body }) => {
  const columns = body?.leadColumns;
  check(Array.isArray(columns) && columns.length > 0 && columns.length <= 128 &&
    columns.every(key => typeof key === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key)) &&
    new Set(columns).size === columns.length, 'Invalid lead columns');
  await Setting.upsert({ key: columnsKey(user.id), value: JSON.stringify(columns) });
  return { leadColumns: columns };
});

async function profile(user) {
  const rows = await Setting.findAll({ where: { key: [viewKey(user.id), columnsKey(user.id), pageSizeKey(user.id), widthsKey(user.id)] } });
  const prefs = new Map(rows.map(row => [row.key, row.value]));
  const size = Number(prefs.get(pageSizeKey(user.id)));
  return {
    ...user.toJSON(),
    leadWidths: JSON.parse(prefs.get(widthsKey(user.id)) || '{}'),
    leadPageSize: pageSizes.includes(size) ? size : 25,
    leadView: prefs.get(viewKey(user.id)) ?? null,
    leadColumns: JSON.parse(prefs.get(columnsKey(user.id)) || 'null'),
  };
}

const saveLeadView = route(async ({ user, body }) => {
  const leadView = body?.leadView;
  check(['table', 'list', 'board'].includes(leadView), 'Invalid lead view');
  await Setting.upsert({ key: viewKey(user.id), value: leadView });
  return { leadView };
});

/**
 * Login - POST /api/auth/login
 */
const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required.' });
    }

    // Find user by email
    const user = await User.findOne({ where: { email: email.toLowerCase() } });

    if (!user) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    if (!user.isActive) {
      return res.status(401).json({ message: 'Account has been deactivated. Contact admin.' });
    }

    // Compare passwords
    const isMatch = await user.comparePassword(password);

    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    // Generate JWT
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    res.json({
      message: 'Login successful',
      token,
      user: await profile(user),
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ message: 'Internal server error.' });
  }
};

/**
 * Get Me - GET /api/auth/me
 */
const getMe = async (req, res) => {
  try {
    res.json({ user: await profile(req.user) });
  } catch (error) {
    console.error('GetMe error:', error);
    res.status(500).json({ message: 'Internal server error.' });
  }
};

module.exports = { login, getMe, saveLeadView, saveLeadColumns, saveLeadPageSize, saveLeadWidths };
