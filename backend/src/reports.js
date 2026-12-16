const { platformSQL } = require('./platform');
const { all, config } = require('./crm');
const { where, funnel } = require('./queries');
module.exports = async ({ user, query: q }) => {
  const { sla } = await config();
  const { sql, binds } = where(user, q, sla);
  const stages = funnel(sla);
  const run = (statement) =>
    all(
      'WITH filtered AS (SELECT l.* FROM leads l WHERE ' +
        sql +
        ') ' +
        statement,
      binds,
    );
  const [segments, agents, reasons, sources, breaches, platforms] = await Promise.all([
    run(`SELECT l.segment,count(*)::int total,
 ${['createdToday', 'contacted', 'interested', 'scheduled', 'done', 'won', 'lost']
   .map(k => `count(*) FILTER(WHERE ${stages[k]})::int ${k === 'createdToday' ? 'today' : k}`).join(', ')}
 FROM filtered l GROUP BY l.segment`),
    run(`SELECT u.id,u.name,u.role,u."isActive",c.*,f.*,d.*,o.*,

 (SELECT count(*) FROM filtered l WHERE u.id IN(l."assignedCallingAgentId",l."assignedDemoAgentId") AND "wonAt" IS NOT NULL) won,
 (SELECT round(avg(extract(epoch FROM ("firstCalledAt"-"createdAt"))/60),1) FROM filtered WHERE "assignedCallingAgentId"=u.id) response
 FROM users u
 CROSS JOIN LATERAL (SELECT count(*)::int assigned,
 count(*) FILTER(WHERE l."firstCalledAt" IS NULL AND l.stage<>'completed')::int untouched,
 count(*) FILTER(WHERE ${stages.scheduled})::int "withDemo",
 count(*) FILTER(WHERE ${stages.lost})::int lost
 FROM filtered l WHERE l."assignedCallingAgentId"=u.id)o
 CROSS JOIN LATERAL (SELECT count(*) FILTER(WHERE a.type='call_logged') calls,
 count(*) FILTER(WHERE a.type='call_logged' AND a.meta->>'code' NOT IN ('Pending','No Response','Busy / Line Engaged','Switch Off / Unreachable','Invalid / Wrong Number')) connected,
 count(*) FILTER(WHERE a.type='call_logged' AND a.meta->>'code'='Interested') interested,
 count(*) FILTER(WHERE a.type='demo_scheduled') booked
 FROM lead_activities a JOIN filtered l ON l.id=a."leadId" WHERE a."userId"=u.id)c
 CROSS JOIN LATERAL (SELECT count(*) FILTER(WHERE status='pending' AND "dueAt"<=now()) overdue,
 count(*) FILTER(WHERE status='pending') pending,count(*) FILTER(WHERE status='done') finished,count(*) FILTER(WHERE status='missed') missed
 FROM follow_ups f JOIN filtered l ON l.id=f."leadId" WHERE f."assignedToId"=u.id)f
 CROSS JOIN LATERAL (SELECT count(*) scheduled,count(*) FILTER(WHERE s.code='Demo Completed' OR EXISTS(SELECT 1 FROM lead_activities a WHERE a."leadId"=l.id AND a.type='demo_done' AND a.meta->>'demoId'=d.id::text)) done,
 count(*) FILTER(WHERE s.code='No-Show') absent,count(*) FILTER(WHERE s.code='Demo Cancelled') cancelled,
 count(*) FILTER(WHERE s.code='Rescheduled') rescheduled
 FROM demos d JOIN filtered l ON l.id=d."leadId" JOIN lead_statuses s ON s.id=d."statusId" WHERE d."demoAgentId"=u.id)d
 WHERE role<>'admin' ${q.agent ? ' AND u.id=' + Number(q.agent) : ''} ORDER BY name`),
    run(
      'SELECT "lostReason" label,count(*) total FROM filtered WHERE "lostAt" IS NOT NULL GROUP BY 1',
    ),
    run(
      `SELECT concat_ws(' · ',source,"customFields"->'utm'->>'utm_source',"customFields"->'utm'->>'utm_campaign') label,count(*) total FROM filtered GROUP BY 1 ORDER BY 2 DESC`,
    ),
    run(
      `SELECT id,"doctorName" name,coalesce("bookedAt","createdAt") since,count(*) OVER() total FROM filtered l WHERE ${stages.breach} ORDER BY since LIMIT 20`,
    ),
    run(`SELECT ${platformSQL} AS platform, count(*)::int total,
      count(*) FILTER (WHERE ${stages.scheduled})::int scheduled,
      count(*) FILTER (WHERE ${stages.sheetOnly})::int "sheetOnly",
      count(*) FILTER (WHERE ${stages.done})::int done
      FROM filtered l GROUP BY 1`),
  ]);
  return {
    platforms,
    segments,
    agents,
    reasons,
    sources,
    breaches,
    totalLeads: segments.reduce((a, s) => a + s.total, 0),
  };
};
