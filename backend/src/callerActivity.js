const { platformSQL, platformKey } = require('./platform');
const { all, check, keys } = require('./crm');

function validDay(day) {
  if (typeof day !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day);
  return Number.isFinite(+date) && date.toISOString().startsWith(day);
}

module.exports = async ({ query: { from, to, segment, member, platform } }) => {
  check(validDay(from) && validDay(to) && from <= to, 'Choose a valid date range');
  check(!segment || keys.includes(segment), 'Invalid segment');
  check(!member || /^[1-9]\d{0,8}$/.test(member),'Invalid member');
  // Aggregate separately so multiple calls and tasks on one lead cannot multiply counts.
  const rows = await all(`
    WITH activity AS (
      SELECT a."userId" id,
        count(*) FILTER (WHERE a.type='call_logged')::int calls,
        count(*) FILTER (WHERE a.type='call_logged' AND a.meta->>'code' NOT IN
          ('Pending','No Response','Busy / Line Engaged','Switch Off / Unreachable','Invalid / Wrong Number'))::int connected,
        count(*) FILTER (WHERE a.type='demo_scheduled')::int booked
      FROM lead_activities a JOIN leads l ON l.id=a."leadId"
      WHERE a.type IN ('call_logged','demo_scheduled')
        AND a."createdAt" >= $1::timestamptz AND a."createdAt" < $2::timestamptz
        AND ($3::text IS NULL OR l.segment=$3) AND ($5::text IS NULL OR ${platformSQL}=$5)
      GROUP BY a."userId"
    ), tasks AS (
      SELECT f."assignedToId" id, count(*)::int outstanding,
        count(*) FILTER (WHERE f."dueAt" >= $1::timestamptz AND f."dueAt" < $2::timestamptz)::int pending
      FROM follow_ups f JOIN leads l ON l.id=f."leadId"
      WHERE f.status='pending' AND ($3::text IS NULL OR l.segment=$3) AND ($5::text IS NULL OR ${platformSQL}=$5)
      GROUP BY f."assignedToId"
    )
    , appointments AS (
      SELECT d."demoAgentId" id,count(*)::int appointments,
        count(*) FILTER (WHERE s.code='Demo Completed' OR EXISTS (
          SELECT 1 FROM lead_activities a WHERE a."leadId"=d."leadId" AND a.type='demo_done'
          AND a.meta->>'demoId'=d.id::text))::int delivered,
        count(*) FILTER (WHERE s.code='No-Show')::int absent,
        count(*) FILTER (WHERE s.code='Demo Cancelled')::int cancelled
      FROM demos d JOIN leads l ON l.id=d."leadId" JOIN lead_statuses s ON s.id=d."statusId"
      WHERE d."demoAgentId"=$4::int AND d."scheduledAt">=$1::timestamptz AND d."scheduledAt"<$2::timestamptz
        AND ($3::text IS NULL OR l.segment=$3) AND ($5::text IS NULL OR ${platformSQL}=$5)
      GROUP BY d."demoAgentId"
    )
    SELECT u.id,u.name,u."isActive",coalesce(d.appointments,0) appointments,
      coalesce(d.delivered,0) delivered,coalesce(d.absent,0) absent,coalesce(d.cancelled,0) cancelled,
      coalesce(a.calls,0) calls,coalesce(a.connected,0) connected,
      coalesce(a.booked,0) booked,coalesce(t.pending,0) pending,coalesce(t.outstanding,0) outstanding
    FROM users u LEFT JOIN activity a ON a.id=u.id LEFT JOIN tasks t ON t.id=u.id
    LEFT JOIN appointments d ON d.id=u.id
    WHERE u.id=$4::int OR ($4::int IS NULL AND u.role='calling_agent' AND (u."isActive" OR a.id IS NOT NULL OR t.id IS NOT NULL))
    ORDER BY calls DESC, u.name,u.id`,
    [from+'T00:00:00+05:30', new Date(Date.parse(to+'T00:00:00+05:30')+86400000).toISOString(), segment || null, member || null, platform ? platformKey(platform) : null]);
  return { from, to, rows };
};
