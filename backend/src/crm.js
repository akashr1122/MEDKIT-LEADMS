const { sequelize } = require('./config/database');
const { QueryTypes } = require('sequelize');
const { Setting } = require('./models');
const keys = [
  'website',
  'clinic',
  'pharmacy',
  'laboratory',
  'radiology',
];
const defaults = {
  segments: keys.map((key, i) => ({
    key,
    label: [
      'Website – Hot Leads',
      'Clinic & Hospital',
      'Pharmacy',
      'Laboratory',
      'Radiology & Imaging',
    ][i],
    enabled: true,
    auto: true,
  })),
  chips: [
    'Busy',
    'Call later',
    'Send details on WhatsApp',
    'Price high',
    'Already using software',
    'Wants demo',
  ],
  reasons: ['Budget', 'Competitor', 'No requirement', 'Other'],
  sla: 15,
  reminder: 10,
  sheetSegment: 'clinic',
};
const check = (ok, message = 'Invalid request', status = 400) => {
  if (!ok) throw Object.assign(new Error(message), { status });
};
const route = (fn) => async (req, res, next) => {
  try {
    const data = await fn(req, res);
    if (!res.headersSent) res.json(data ?? {});
  } catch (e) {
    if (e.name === 'SequelizeUniqueConstraintError')
      return res.status(409).json({ message: 'Already exists' });
    if ([502, 503].includes(e.status))
      return res.status(e.status).json({ message: e.message });
    if (['22P02', '22007', '22008', '22001', '23514'].includes(e.parent?.code))
      return res.status(400).json({ message: 'Check the submitted values.' });
    if (e.status && e.status < 500)
      return res.status(e.status).json({ message: e.message });
    next(e);
  }
};
const tx = (fn) => sequelize.transaction(fn);
const all = (sql, bind = [], transaction) =>
  sequelize.query(sql, {
    bind: bind.map((v) => v ?? null),
    transaction,
    type: QueryTypes.SELECT,
  });
const one = async (...args) => (await all(...args))[0];
async function config() {
  const saved = await Setting.findByPk('workspace');
  return { ...defaults, ...JSON.parse(saved?.value || '{}') };
}
function access(user, segment) {
  return (
    user.role === 'admin' ||
    !user.segments?.length ||
    user.segments.includes(segment)
  );
}
async function log(
  t,
  id,
  user,
  type,
  note = null,
  from = null,
  to = null,
  meta = {},
) {
  await all(
    'INSERT INTO lead_activities ("leadId","userId",type,note,"fromValue","toValue",meta) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [id, user?.id || null, type, note, from, to, JSON.stringify(meta)],
    t,
  );
}
const agentKey = (p) =>
  p === 'calling' ? 'assignedCallingAgentId' : 'assignedDemoAgentId';
async function pick(t, segment, pipeline, id, settings) {
  if (!id) return null;
  const auto = id === 'auto';
  if (auto && !settings.segments.find((s) => s.key === segment)?.auto)
    return null;
  const key = 'rotation:' + segment + ':' + pipeline;
  if (auto) await all('SELECT pg_advisory_xact_lock(hashtext($1))', [key], t);
  const agents = await all(
    `SELECT id FROM users WHERE "isActive" AND role=$1 AND (cardinality(segments)=0 OR $2=ANY(segments))
 AND (CASE WHEN $3::boolean THEN "autoAssign" ELSE id=$4 END) ORDER BY id`,
    [pipeline + '_agent', segment, auto, auto ? null : Number(id)],
    t,
  );
  if (!auto) {
    check(agents.length, 'Agent not eligible for this segment');
    return agents[0].id;
  }
  if (!agents.length) return null;
  const cursor = await Setting.findByPk(key, { transaction: t });
  const chosen = agents.find((x) => x.id > Number(cursor?.value)) || agents[0];
  await Setting.upsert({ key, value: String(chosen.id) }, { transaction: t });
  return chosen.id;
}
function stamp(v) {
  check(
    typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v),
    'Choose date and time',
  );
  const d = new Date(v + (/(Z|[+-]\d\d:\d\d)$/.test(v) ? '' : '+05:30'));
  check(Number.isFinite(+d), 'Invalid date');
  return d.toISOString();
}
module.exports = {
  all,
  one,
  tx,
  config,
  keys,
  access,
  route,
  check,
  log,
  pick,
  agentKey,
  stamp,
};
