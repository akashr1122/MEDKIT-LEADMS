const { cleanAdFields } = require('./utils/adFields');
const { platformSQL, platformKey } = require('./platform');
const { one, all, check, config, access } = require('./crm');
// When the lead last came to us: created, booked on the website, or enquired again.
// Bookings are dated by bookedAt, because their activity is stamped with the import time.
const arrivedAt = `greatest(l."createdAt",l."bookedAt",(SELECT max(coalesce((r.meta->>'at')::timestamptz,r."createdAt"))
  FROM lead_activities r WHERE r."leadId"=l.id AND r.type='repeat_enquiry' AND r.note IS DISTINCT FROM 'New website booking'))`;
const arrivedOn = `(${arrivedAt} AT TIME ZONE 'Asia/Kolkata')::date`;
const arrivals = (day) => {
  const today = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;
  return {
    createdToday: `${day}=${today}`,
    createdYesterday: `${day}=${today}-1`,
    createdWeek: `${day}>${today}-7`,
  };
};
const arrivalCounts = Object.entries(arrivals('arrived'))
  .map(([key, sql]) => `count(*) FILTER(WHERE ${sql})::int "${key}"`).join(',');
const sorts = {
  newest: '"arrivedAt" DESC,l.id DESC',
  oldest: '"arrivedAt",l.id',
  followUp: '"personalDueAt" ASC NULLS LAST,"arrivedAt" DESC,l.id DESC',
};
// Use the same predicates for dashboard totals, lists, Kanban and CSV.
function funnel(sla) {
  return {
    ...arrivals(arrivedOn),
    contacted: `(l."firstCalledAt" IS NOT NULL OR EXISTS(SELECT 1 FROM lead_statuses cs WHERE cs.id=l."callStatusId" AND cs.code IS DISTINCT FROM 'Pending'))`,
    interested: `(EXISTS(SELECT 1 FROM lead_statuses cs WHERE cs.id=l."callStatusId" AND cs.code='Interested') OR EXISTS(SELECT 1 FROM lead_activities a WHERE a."leadId"=l.id AND a.meta->>'code'='Interested'))`,
    sheetOnly: `(l.sheet_row_id IS NOT NULL AND l."demoDate" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM demos d WHERE d."leadId"=l.id))`,
    scheduled: `EXISTS(SELECT 1 FROM demos d WHERE d."leadId"=l.id)`,
    done: `(EXISTS(SELECT 1 FROM demos d JOIN lead_statuses s ON d."statusId"=s.id WHERE d."leadId"=l.id AND s.code='Demo Completed') OR EXISTS(SELECT 1 FROM lead_activities a WHERE a."leadId"=l.id AND a.type='demo_done'))`,
    won: 'l."wonAt" IS NOT NULL',
    lost: 'l."lostAt" IS NOT NULL',
    breach: `l.segment='website' AND l."firstCalledAt" IS NULL AND coalesce(l."bookedAt",l."createdAt")<=now()-interval '${Number(sla)} minutes'`,
  };
}
function where(user, q = {}, sla) {
  if (q.segment === 'hospital') q = { ...q, segment: 'clinic' };
  const binds = [],
    filters = ['true'];
  const bind = (v) => {
    binds.push(v);
    return '$' + binds.length;
  };
  if (user.role !== 'admin') {
    filters.push(
      (user.role === 'calling_agent'
        ? 'l."assignedCallingAgentId"'
        : 'l."assignedDemoAgentId"') +
        '=' +
        bind(user.id),
    );
    if (user.segments.length)
      filters.push('l.segment=ANY(' + bind(user.segments) + '::text[])');
  }
  for (const key of ['campaignName', 'adSetName', 'adName']) {
    if (q[key]) {
      check(typeof q[key] === 'string', 'Invalid ad filter');
      filters.push(`trim(l."customFields"->>'${key}')=` + bind(q[key].trim()));
    }
  }
  if (q.platform) filters.push(platformSQL + '=' + bind(platformKey(q.platform)));
  if (q.origin === 'erp') filters.push(`l."externalSource"='medkit_website'`);
  for (const k of [
    'segment',
    'priority',
    'stage',
    'source',
    'assignedCallingAgentId',
    'assignedDemoAgentId',
    'callStatus',
    'demoStatus',
    'callStatusId',
    'demoStatusId',
  ])
    if (q[k]) filters.push('l."' + k + '"=' + bind(q[k]));
  if (q.assignment) {
    const caller = 'l."assignedCallingAgentId"';
    const demo = 'l."assignedDemoAgentId"';
    const assignments = {
      assigned: `(${caller} IS NOT NULL OR ${demo} IS NOT NULL)`,
      unassigned: `(${caller} IS NULL AND ${demo} IS NULL)`,
      callingAssigned: caller + ' IS NOT NULL',
      callingUnassigned: caller + ' IS NULL',
      demoAssigned: demo + ' IS NOT NULL',
      demoUnassigned: demo + ' IS NULL',
    };
    check(Object.hasOwn(assignments, q.assignment), 'Invalid assignment filter');
    filters.push(assignments[q.assignment]);
  }
  if (q.agent) {
    const a = bind(q.agent);
    filters.push(
      '(' + a + ' IN (l."assignedCallingAgentId",l."assignedDemoAgentId"))',
    );
  }
  if (q.queue === 'duplicates') {
    check(user.role === 'admin','Forbidden',403);
    filters.push('EXISTS (SELECT 1 FROM leads other WHERE other."phoneNormalized"=l."phoneNormalized" AND other.id<>l.id)');
  }
  if (q.search) {
    const term = String(q.search).trim();
    const text = `concat_ws(' ',l."doctorName",l."clinicName",l.phone,l."phoneNormalized",l.city) ILIKE ` + bind('%' + term + '%');
    const digits = term.replace(/[^0-9]/g, '');
    filters.push(digits.length >= 4 && /^[+()0-9 .-]+$/.test(term)
      ? '(' + text + ' OR l."phoneNormalized" LIKE ' + bind('%' + digits + '%') +
        ' OR l."phoneNormalized"=lead_phone_normalized(' + bind(term) + '))'
      : text);
  }
  if (q.tag) filters.push(bind(q.tag) + '=ANY(l.tags)');
  if (q.from)
    filters.push('l."createdAt">=' + bind(q.from + 'T00:00:00+05:30'));
  if (q.to)
    filters.push(
      'l."createdAt"<' +
        bind(q.to + 'T00:00:00+05:30') +
        "::timestamptz+interval '1 day'",
    );
  const actor =
    user.role === 'admin' ? 'true' : 'f."assignedToId"=' + Number(user.id);
  const pending = (condition) =>
    'EXISTS (SELECT 1 FROM follow_ups f WHERE f."leadId"=l.id AND ' +
    actor +
    " AND f.status='pending' AND " +
    condition +
    ')';
  const today = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
  if (q.demoDate) {
    const day = bind(q.demoDate);
    filters.push(`((l.sheet_row_id IS NOT NULL AND l."demoTime"=l."demoDate"::text AND l.stage<>'completed' AND l."demoDate"=${day}::date) OR EXISTS(SELECT 1 FROM demos m JOIN lead_statuses st ON st.id=m."statusId"
      WHERE m."leadId"=l.id AND st.code IN ('Demo Scheduled','Not Started')
      AND (m."scheduledAt" AT TIME ZONE 'Asia/Kolkata')::date=${day}
      ${user.role === 'demo_agent' ? 'AND m."demoAgentId"=' + Number(user.id) : ''}))`);
  }
  if (q.followUpDate)
    filters.push(
      pending(`(f."dueAt" AT TIME ZONE 'Asia/Kolkata')::date=${bind(q.followUpDate)}`),
    );
  if (q.queue === 'new')
    filters.push('l."firstCalledAt" IS NULL AND l.stage<>\'completed\'');
  if (q.queue === 'overdue') filters.push(pending('f."dueAt"<now()'));
  if (q.queue === 'today')
    filters.push(
      pending(`(f."dueAt" AT TIME ZONE 'Asia/Kolkata')::date=${today}`),
    );
  if (q.queue === 'missed')
    filters.push(
      `EXISTS(SELECT 1 FROM follow_ups f WHERE f."leadId"=l.id AND ${actor} AND f.status='missed')`,
    );
  if (q.queue === 'hot')
    filters.push(`l.segment='website' AND l."firstCalledAt" IS NULL`);
  const stages = funnel(sla);
  if (Object.hasOwn(stages, q.queue)) {
    check(q.queue !== 'breach' || sla !== undefined, 'Invalid view');
    filters.push(stages[q.queue]);
  }
  return { sql: filters.join(' AND '), binds };
}
const projection = `l.*,l."doctorName" AS "contactName",l."clinicName" AS "businessName",c.name AS caller,d.name AS specialist,
 cs.color AS "callColor", ds.color AS "demoColor", cs.code AS "callCode",ds.code AS "demoCode"`;
const joins = ` FROM leads l LEFT JOIN users c ON c.id=l."assignedCallingAgentId" LEFT JOIN users d ON d.id=l."assignedDemoAgentId"
 JOIN lead_statuses cs ON cs.id=l."callStatusId" JOIN lead_statuses ds ON ds.id=l."demoStatusId" `;
function page(q) {
  const size = Math.max(1, Math.min(100, parseInt(q.size) || 25)),
    offset = Math.max(0, (parseInt(q.page) || 1) - 1) * size;
  return ' LIMIT ' + size + ' OFFSET ' + offset;
}
async function list({ user, query: q }) {
  const sort = q.sort || 'newest';
  check(Object.hasOwn(sorts, sort), 'Invalid sort');
  const { sql, binds } = where(user, q, q.queue === 'breach' ? (await config()).sla : undefined);
  const { total } = await one(
    'SELECT count(*)::int total FROM leads l WHERE ' + sql,
    binds,
  );
  const personal = user.role === 'admin' ? 'l."nextFollowUpAt"' :
    `(SELECT min(f."dueAt") FROM follow_ups f WHERE f."leadId"=l.id AND f."assignedToId"=${Number(user.id)} AND f.status='pending')`;
  const leads = await all(
    'SELECT ' +
      projection + `, ${arrivedAt} AS "arrivedAt"` + (user.role==='admin' ? `, (SELECT count(*)::int FROM leads m
        WHERE m."phoneNormalized"=l."phoneNormalized") AS "phoneMatches"` : '') + ', ' + personal + ` AS "personalDueAt",
      (SELECT json_agg(n ORDER BY n."createdAt" DESC, n.id DESC) FROM (
        SELECT DISTINCT ON (a."createdAt", trim(a.note))
          a.id, a."createdAt", trim(a.note) AS note, u.name AS actor
        FROM lead_activities a LEFT JOIN users u ON u.id=a."userId"
        WHERE a."leadId"=l.id AND nullif(trim(a.note),'') IS NOT NULL
          AND (a.type IN ('note','created','edited','handed_back','call_logged',
            'demo_scheduled','demo_rescheduled','demo_outcome','demo_done',
            'follow_up_scheduled','follow_up_done','follow_up_cancelled','follow_up_rescheduled')
            OR (a.type='status_changed' AND a.note NOT IN ('Status merged','Segment changed','New booking')))
        ORDER BY a."createdAt" DESC, trim(a.note), a.id DESC LIMIT 3
      ) n) AS "recentNotes",
      (SELECT json_build_object('id',m.id,'scheduledAt',m."scheduledAt",'mode',m.mode,
        'meetingLink',m."meetingLink",'address',m.address,'durationMin',m."durationMin",'source',m.source)
        FROM demos m JOIN lead_statuses ms ON ms.id=m."statusId"
        WHERE m."leadId"=l.id AND ms.code='Demo Scheduled' AND m."scheduledAt" >= now()
          AND m."demoAgentId" IS NOT DISTINCT FROM l."assignedDemoAgentId"
        ORDER BY m."scheduledAt",m.id LIMIT 1) AS "nextDemo"` +
      joins +
      'WHERE ' +
      sql +
      ' ORDER BY ' + (q.queue==='duplicates' ? 'l."phoneNormalized",l.id' : sorts[sort]) +
      page(q),
    binds,
  );
  for (const l of leads) {
    l.nextFollowUpAt = l.personalDueAt;
    cleanAdFields(l.customFields);
  }
  return { leads, total };
}
async function workspace({ user, query: q }) {
  const settings = await config(),
    { sql, binds } = where(user);
  const counts = await all(
    `WITH mine AS MATERIALIZED (SELECT l.segment,l."firstCalledAt",${arrivedOn} AS arrived FROM leads l WHERE ${sql})
     SELECT segment,count(*)::int total,count(*) FILTER(WHERE "firstCalledAt" IS NULL)::int untouched,${arrivalCounts} FROM mine GROUP BY segment`,
    binds,
  );
  // Use the same access rules as the list, independent of pagination.
  const adOptions = await all(
    `SELECT DISTINCT l.segment,
       nullif(trim(l."customFields"->>'campaignName'),'') AS "campaignName",
       nullif(trim(l."customFields"->>'adSetName'),'') AS "adSetName",
       nullif(trim(l."customFields"->>'adName'),'') AS "adName"
     FROM leads l WHERE ${sql} AND l."customFields" ?| ARRAY['campaignName','adSetName','adName']`,
    binds,
  );
  const segments = settings.segments
    .filter((s) => access(user, s.key) && (s.enabled || user.role === 'admin'))
    .map((s) => ({ ...s, ...counts.find((c) => c.segment === s.key) }));
  const agents = await all(
    `SELECT id,name,role,segments,"autoAssign" FROM users WHERE "isActive" AND role<>'admin' ORDER BY name`,
  );
  // Preview the rotation without advancing it. pick() still locks and resolves at save.
  if (user.role !== 'demo_agent') {
    const cursors = await all("SELECT key,value FROM settings WHERE key LIKE 'rotation:%:demo'");
    for (const segment of segments) {
      if (!segment.auto) continue;
      const cursor = cursors.find(row => row.key === 'rotation:' + segment.key + ':demo');
      const pool = agents.filter(a => a.role === 'demo_agent' && a.autoAssign && access(a,segment.key))
        .sort((a,b) => a.id - b.id);
      segment.nextDemoAgentId = (pool.find(a => a.id > Number(cursor?.value)) || pool[0])?.id;
    }
  }
  const since = Number(q.since) || 0;
  const fromTime =
    typeof q.since === 'string' && q.since.includes('T')
      ? Date.parse(q.since)
      : NaN;
  const after = Number.isFinite(fromTime)
    ? 'a."createdAt">to_timestamp(' + fromTime + '/1000.0)'
    : 'a.id>' + (since > 0 && Number.isSafeInteger(since) ? since : 0);
  const queues = await one(
    `SELECT
 count(*) FILTER(WHERE l."firstCalledAt" IS NULL AND l.stage<>'completed')::int AS fresh,
 count(*) FILTER(WHERE EXISTS(SELECT 1 FROM follow_ups f WHERE f."leadId"=l.id AND f.status='pending' AND f."dueAt"<now() AND ${user.role === 'admin' ? 'true' : 'f."assignedToId"=' + Number(user.id)}))::int overdue,
 count(*) FILTER(WHERE EXISTS(SELECT 1 FROM follow_ups f WHERE f."leadId"=l.id AND f.status='pending' AND (f."dueAt" AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date AND ${user.role === 'admin' ? 'true' : 'f."assignedToId"=' + Number(user.id)}))::int today
 FROM leads l WHERE ${sql}`,
    binds,
  );
  for (const key of Object.keys(arrivals()))
    queues[key] = counts.reduce((sum, row) => sum + row[key], 0);
  const events = await all(
    `SELECT a.id,a.type,l.id AS "leadId",l."doctorName" AS name,
      d."scheduledAt" FROM lead_activities a JOIN leads l ON l.id=a."leadId"
      LEFT JOIN demos d ON d."leadId"=l.id AND d.id::text=a.meta->>'demoId' WHERE ${sql} AND ${after} AND a.type IN ('website_booking','demo_scheduled','demo_rescheduled','repeat_enquiry','assigned') ORDER BY a.id DESC LIMIT 20`,
    binds,
  );
  const actor =
    user.role === 'admin' ? 'true' : 'f."assignedToId"=' + Number(user.id);
  const reminders = await all(
    `SELECT f.*,l."doctorName" AS name,count(*) OVER()::int AS total FROM follow_ups f JOIN leads l ON l.id=f."leadId" WHERE ${sql} AND ${actor} AND f.status='pending' AND f."dueAt"<=now()+interval '${Number(settings.reminder)} minutes' ORDER BY f."dueAt" LIMIT 30`,
    binds,
  );
  return {
    ...settings,
    queues,
    adOptions: adOptions.map(cleanAdFields).filter(row => row.campaignName || row.adSetName || row.adName),
    segments,
    agents: agents.filter(
      (a) =>
        user.role === 'admin' ||
        a.id === user.id ||
        (a.role === 'demo_agent' && segments.some((s) => access(a, s.key))),
    ),
    events,
    reminders,
  };
}
async function calendar({ user, query: q }) {
  const { sql, binds } = where(user, q, q.queue === 'breach' ? (await config()).sla : undefined);
  const actor =
    user.role === 'admin' ? 'true' : 'd."demoAgentId"=' + Number(user.id);
  const conditions = [sql, actor];
  if (q.start) {
    binds.push(q.start + 'T00:00:00+05:30');
    conditions.push('d."scheduledAt">=$' + binds.length);
  }
  if (q.end) {
    binds.push(q.end + 'T00:00:00+05:30');
    conditions.push('d."scheduledAt"<$' + binds.length);
  }
  if (q.pending)
    conditions.push(
      `d."scheduledAt"<now() AND s.code IN ('Demo Scheduled','Not Started')`,
    );
  if (q.upcoming)
    conditions.push(
      `d."scheduledAt">=now() AND s.code IN ('Demo Scheduled','Not Started')`,
    );
  return all(
    `SELECT d.*,s.name status,s.color,l."doctorName" contact,l.phone,count(*) OVER()::int total FROM demos d JOIN leads l ON l.id=d."leadId" JOIN lead_statuses s ON s.id=d."statusId" WHERE ${conditions.join(' AND ')} ORDER BY d."scheduledAt"` +
      page(q),
    binds,
  );
}
async function agenda({ user, query: q }) {
  const { sql, binds } = where(user, { platform: q.platform, segment: q.segment, agent: q.agent, assignment: q.assignment, campaignName: q.campaignName, adName: q.adName, adSetName: q.adSetName, from: q.from, to: q.to });
  if (q.view === 'day') return require('./dayPlan')(user, q, sql, binds, page);
  const today = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
  const date = "(f.\"dueAt\" AT TIME ZONE 'Asia/Kolkata')::date";
  const ranges = {
    today: `f.status='pending' AND ${date}=${today}`,
    overdue: `f.status='pending' AND f."dueAt"<now()`,
    upcoming: `f.status='pending' AND ${date}>${today}`,
    missed: `f.status='missed'`,
  };
  const view = q.view || 'today';
  check(Object.hasOwn(ranges, view), 'Unknown follow-up view');
  const owner = user.role === 'admin' ? q.agent : user.id;
  const filter = [sql, ranges[view]];
  if (owner) filter.push('f."assignedToId"=$' + binds.push(owner));
  const from = ` FROM follow_ups f JOIN leads l ON l.id=f."leadId"
    LEFT JOIN users u ON u.id=f."assignedToId" WHERE ${filter.join(' AND ')}`;
  const { total } = await one('SELECT count(*)::int total' + from, binds);
  const items = await all(`SELECT f.id,f."leadId",f.type,f."dueAt",l."doctorName" AS "contactName",
    l.phone,l."phoneNormalized",l.segment,u.name AS agent,f."dueAt"<now() AS late` + from +
    ' ORDER BY f."dueAt",f.id' + page(q), binds);
  return { items, total };
}
module.exports = { agenda, arrivedAt, funnel, where, projection, joins, page, list, workspace, calendar };
