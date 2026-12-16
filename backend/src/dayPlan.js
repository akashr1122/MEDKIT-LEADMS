const { all, one, check } = require('./crm');

// Count appointments, not distinct leads. A caller can track demos on their
// own leads, while a specialist sees only meetings assigned to them.
module.exports = async function dayPlan(user, q, sql, binds, page) {
  const kind = q.kind || 'all';
  check(['all', 'follow', 'demo'].includes(kind), 'Unknown task type');
  const today = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
  let date = today;
  if (q.date) {
    check(/^\d{4}-\d\d-\d\d$/.test(q.date), 'Choose a date');
    date = '$' + binds.push(q.date) + '::date';
  }
  const admin = user.role === 'admin';
  const owner = admin ? q.agent : user.id;
  const id = owner ? '$' + binds.push(owner) + '::int' : null;
  const follow = id ? 'AND f."assignedToId"=' + id : '';
  const demo = user.role === 'calling_agent' || !id ? '' :
    admin ? 'AND (' + id + '=l."assignedCallingAgentId" OR ' + id + '=d."demoAgentId")' :
    'AND d."demoAgentId"=' + id;
  const base = `WITH eligible AS (
    SELECT l.id,l."doctorName",l.phone,l."phoneNormalized",l.segment,l."assignedCallingAgentId",l."assignedDemoAgentId",l."demoDate",l."demoTime",l.sheet_row_id,l.stage
    FROM leads l WHERE ${sql}
  ), tasks AS (
    SELECT f.id, f."leadId", f."dueAt", f.type, f."assignedToId" AS owner, 'follow' AS kind, NULL::date AS untimed
    FROM follow_ups f JOIN eligible l ON l.id=f."leadId"
    WHERE f.status='pending' ${follow}
    UNION ALL
    SELECT d.id,d."leadId",d."scheduledAt",d.mode,d."demoAgentId",'demo',NULL::date
    FROM demos d JOIN eligible l ON l.id=d."leadId" JOIN lead_statuses s ON s.id=d."statusId"
    WHERE s.code IN ('Demo Scheduled','Not Started') AND d."scheduledAt" IS NOT NULL ${demo}
    UNION ALL
    SELECT -l.id,l.id,NULL::timestamptz,'Time not set',l."assignedDemoAgentId",'demo',l."demoDate"
    FROM eligible l WHERE l.sheet_row_id IS NOT NULL AND l."demoTime"=l."demoDate"::text AND l.stage<>'completed'
      ${admin && id ? 'AND ('+id+'=l."assignedCallingAgentId" OR '+id+'=l."assignedDemoAgentId")' : ''}
  ), plan AS (
    SELECT t.*, coalesce(t.untimed,(t."dueAt" AT TIME ZONE 'Asia/Kolkata')::date) AS day FROM tasks t
  ) `;
  const counts = await one(base + `SELECT
    count(*) FILTER(WHERE day=${today} AND kind='follow')::int AS "todayFollow",
    count(*) FILTER(WHERE day=${today} AND kind='demo')::int AS "todayDemo",
    count(*) FILTER(WHERE day=${today}+1 AND kind='follow')::int AS "tomorrowFollow",
    count(*) FILTER(WHERE day=${today}+1 AND kind='demo')::int AS "tomorrowDemo",
    count(*) FILTER(WHERE day=${date} AND kind='follow')::int AS follow,
    count(*) FILTER(WHERE day=${date} AND kind='demo')::int AS demo
    FROM plan`, binds);
  const filter = kind === 'all' ? '' : ' AND p.kind=$' + binds.push(kind);
  const items = await all(base + `SELECT p.id,p."leadId",p."dueAt",p.type,p.kind,
    l."doctorName" AS "contactName",l.phone,l."phoneNormalized",l.segment,
    u.name AS agent,p."dueAt"<now() AS late
    FROM plan p JOIN eligible l ON l.id=p."leadId" LEFT JOIN users u ON u.id=p.owner
    WHERE p.day=${date}${filter} ORDER BY p."dueAt",p.kind,p.id` + page(q), binds);
  return { items, counts, total: kind === 'all' ? counts.follow + counts.demo : counts[kind] };
};
