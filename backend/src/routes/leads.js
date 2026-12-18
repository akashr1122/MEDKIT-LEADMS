const { cleanAdFields } = require('../utils/adFields');
const router = require('express').Router();
const { authenticate, authorize } = require('../middleware/auth');
const { Setting } = require('../models');
const {
  route,
  check,
  all,
  one,
  tx,
  keys,
  config,
  log,
  access,
} = require('../crm');
const {
  write,
  clean,
  locked,
  ingest,
  assign,
  follow,
  schedule,
  outcome,
  phone,
} = require('../workflow');
const {
  list,
  workspace,
  where,
  projection,
  joins,
  calendar,
  page,
} = require('../queries');
const admin = authorize('admin');
router.use(authenticate);
router.get('/website/stream', require('../bookingEvents').subscribe);
const sources = require('../sheetSources');
router.get('/sheet-reader', admin, route(async () => require('../utils/privateSheet').reader()));
router.get('/sheet-sources', admin, route(async ()=>(await sources.list()).filter(s=>s.id!=='mixed')));
router.post('/sheet-sources', admin, route(sources.save));
router.post('/sheet-sources/batch', admin, route(sources.addMany));
router.delete('/sheet-sources/:id', admin, route(sources.remove));
router.post('/sheet-sources/:id/csv', admin, route(sources.upload));
router.post('/sheet-sources/:id/sync', admin, route(sources.sync));
router.patch('/sheet-sources/:id/auto', admin, route(sources.toggle));
router.get('/sheet-config', admin, route(sources.mixedConfig));
router.post('/save-sheet-url', admin, route(sources.saveMixed));
router.post('/sync-sheet', admin, route(sources.syncMixed));
router.get('/workspace', route(workspace));
router.get('/website/new', route(workspace));
router.put(
  '/settings',
  admin,
  route(async ({ body: b }) => {
    const { segments, chips, reasons, reminder, sla, sheetSegment } = b;
    check(
      Array.isArray(segments) &&
        segments.length === keys.length &&
        keys.every((k) =>
          segments.some(
            (s) =>
              s.key === k &&
              s.label?.trim() &&
              typeof s.auto === 'boolean' &&
              typeof s.enabled === 'boolean',
          ),
        ),
    );
    check(
      [chips, reasons].every(
        (a) => Array.isArray(a) && a.every((v) => typeof v === 'string'),
      ) && keys.includes(sheetSegment),
    );
    check(
      [reminder, sla].every((n) => Number.isInteger(n) && n >= 0 && n <= 1440),
      'Use 0–1440 minutes',
    );
    if (b.secret) {
      check(
        typeof b.secret === 'string' && b.secret.length >= 20,
        'Use a longer secret',
      );
      await Setting.upsert({ key: 'webhookSecret', value: b.secret });
    }
    await Setting.upsert({
      key: 'workspace',
      value: JSON.stringify({
        segments,
        chips,
        reasons,
        reminder,
        sla,
        sheetSegment,
      }),
    });
  }),
);
router.get('/agenda', route(require('../queries').agenda));
router.get('/calendar', authorize('demo_agent', 'admin'), route(calendar));
router.get('/caller-activity', admin, route(require('../callerActivity')));
router.get('/stats', admin, route(require('../reports')));
router.get(
  '/export',
  admin,
  route(async (req, res) => {
    const { sql, binds } = where(req.user, req.query, (await config()).sla);
    const columns = [
      'id',
      'contactName',
      'businessName',
      'phone',
      'alternatePhone',
      'email',
      'city',
      'state',
      'address',
      'source',
      'segment',
      'stage',
      'priority',
      'tags',
      'callStatus',
      'demoStatus',
      'caller',
      'specialist',
      'nextFollowUpAt',
      'lastActivityAt',
      'lostReason',
      'customFields',
    ];
    res.attachment('leads.csv').type('text/csv');
    res.write('\ufeff' + columns.join(',') + '\r\n');
    const quote = (v) => {
      let s =
        v == null
          ? ''
          : v instanceof Date
            ? v.toISOString()
            : typeof v === 'object'
              ? JSON.stringify(v)
              : String(v);
      if (/^\s*[=+@-]/.test(s)) s = "'" + s;
      return '"' + s.replaceAll('"', '""') + '"';
    };
    let last = 0;
    while (!res.destroyed) {
      const rows = await all(
        'SELECT ' +
          projection +
          joins +
          ' WHERE ' +
          sql +
          ' AND l.id>' +
          Number(last) +
          ' ORDER BY l.id LIMIT 200',
        binds,
      );
      if (!rows.length) break;
      for (const row of rows)
        res.write(columns.map((k) => quote(row[k])).join(',') + '\r\n');
      last = rows.at(-1).id;
    }
    res.end();
  }),
);
router.post('/phone-matches', admin, route(async ({body}) => {
  check(typeof body.phone==='string' && body.phone.length<=100);
  return all(`SELECT id,"doctorName" AS name,"phoneNormalized",segment
    FROM leads WHERE "phoneNormalized"=lead_phone_normalized($1) ORDER BY id LIMIT 10`,[body.phone]);
}));
router.get(['/', '/my-leads', '/my-demos'], route(list));
router.post(
  '/',
  admin,
  route(async ({ user, body }, res) => {
    const result = await tx((t) => ingest(t, body, user));
    res.status(result.duplicate ? 200 : 201);
    return result;
  }),
);
router.post(
  '/bulk-delete',
  admin,
  route(async ({ body }) => {
    const ids = body.ids || body.leadIds;
    check(Array.isArray(ids) && ids.every(Number.isInteger));
    await all('DELETE FROM leads WHERE id=ANY($1::int[])', [ids]);
  }),
);
router.delete(
  '/:id',
  admin,
  route(async ({ params }) => {
    await all('DELETE FROM leads WHERE id=$1', [params.id]);
  }),
);
router.post(
  '/bulk-assign',
  admin,
  route(({ body, user }) =>
    tx(async (t) => {
      const ids = body.ids || body.leadIds;
      check(
        Array.isArray(ids) && ids.length <= 500 && ids.every(Number.isInteger),
      );
      for (const id of [...new Set(ids)].sort((a, b) => a - b))
        await assign(
          t,
          await locked(t, id, user),
          user,
          body.pipeline || body.agentType,
          body.agentId,
          body.move !== false,
        );
    }),
  ),
);
router.get(
  '/:id',
  route(async ({ params, user, query: q }) => {
    const { sql, binds } = where(user);
    const lead = await one(
      'SELECT ' +
        projection +
        joins +
        ' WHERE ' +
        sql +
        ' AND l.id=$' +
        (binds.length + 1),
      [...binds, params.id],
    );
    check(lead, 'Lead unavailable', 404);
    cleanAdFields(lead.customFields);
    const detail = { lead };
    for (const [name, select] of Object.entries({
      activities:
        'a.*,u.name actor FROM lead_activities a LEFT JOIN users u ON u.id=a."userId"',
      followUps:
        'a.*,u.name agent FROM follow_ups a LEFT JOIN users u ON u.id=a."assignedToId"',
      demos:
        'a.*,u.name agent,s.name status,s.color FROM demos a LEFT JOIN users u ON u.id=a."demoAgentId" LEFT JOIN lead_statuses s ON s.id=a."statusId"',
    })) {
      detail[name] = await all(
        'SELECT count(*) OVER()::int total,' +
          select +
          ' WHERE a."leadId"=$1 ORDER BY a.id DESC' +
          page({ ...q, page: q.tab === name ? q.page : 1 }),
        [lead.id],
      );
    }
    return detail;
  }),
);
async function change({ user, body: b, params }, action) {
  return tx(async (t) => {
    let l = await locked(t, params.id, user);
    if (action === 'assign-team') {
      check(user.role === 'admin', 'Forbidden', 403);
      const roles = ['calling', 'demo'].filter(p => Object.hasOwn(b, p));
      check(roles.length, 'Choose an agent');
      for (const p of roles) {
        const id = b[p];
        check(id === null || id === 'auto' || (Number.isSafeInteger(id) && id > 0), 'Invalid agent');
        const key = p === 'calling' ? 'assignedCallingAgentId' : 'assignedDemoAgentId';
        check(b.previous?.[p] === l[key], 'Assignment changed. Reopen this lead to refresh.', 409);
        l = await assign(t, l, user, p, id, b.move !== false);
      }
      return l;
    }
    if (action === 'assign' || action === 'assign-demo')
      return assign(
        t,
        l,
        user,
        action === 'assign-demo' ? 'demo' : 'calling',
        b.agentId ?? b.callingAgentId ?? b.demoAgentId,
        b.move !== false,
      );
    if (['status', 'call-status', 'demo-status'].includes(action)) {
      if (b.nextFollowUp && !b.dueAt)
        b.dueAt = b.nextFollowUp + 'T' + (b.followUpTime || '09:00');
      if (action !== 'status') b.pipeline = action.split('-')[0];
      return outcome(t, l, user, b);
    }
    if (action === 'note') {
      check(b.note?.trim(), 'Enter a note');
      await log(t, l.id, user, 'note', b.note);
      return;
    }
    if (action === 'follow') return follow(t, l, user, b);
    if (action === 'handback') {
      check(
        user.role === 'demo_agent' && l.assignedCallingAgentId,
        'Assign a caller first',
      );
      await follow(t, l, user, b, l.assignedCallingAgentId);
      await log(t, l.id, user, 'handed_back', b.note);
      return write(t, l.id, { stage: 'calling' });
    }
    if (action === 'follow-update') {
      check(['done', 'cancelled', 'rescheduled'].includes(b.status));
      const row = await one(
        `UPDATE follow_ups SET status=$1,"completedAt"=now(),"outcomeNote"=$2 WHERE id=$3 AND "leadId"=$4 AND status IN ('pending','missed') AND ($5::int IS NULL OR "assignedToId"=$5) RETURNING *`,
        [
          b.status,
          b.note,
          b.followId,
          l.id,
          user.role === 'admin' ? null : user.id,
        ],
        t,
      );
      check(row, 'Follow-up unavailable');
      if (b.status === 'rescheduled')
        await follow(t, l, user, { ...b, type: row.type }, row.assignedToId);
      await log(
        t,
        l.id,
        user,
        'follow_up_' + b.status,
        b.note,
        row.dueAt,
        b.dueAt,
        { id: row.id },
      );
      return;
    }
    if (action === 'demo') return schedule(t, l, user, b);
    check(action === 'edit' && user.role !== 'demo_agent', 'Forbidden', 403);
    if (b.segment === 'hospital') {
      check(user.role === 'admin', 'Forbidden', 403);
      b = {
        ...b,
        segment: 'clinic',
        customFields: {
          ...l.customFields,
          ...b.customFields,
          facilityType: 'hospital',
        },
      };
    }
    if ((b.segment || l.segment) === 'clinic' && b.customFields) {
      b.customFields.facilityType =
        b.customFields.facilityType || l.customFields.facilityType || 'clinic';
      check(
        ['clinic', 'hospital'].includes(b.customFields.facilityType),
        'Invalid facility type',
      );
    }
    const data = clean(b);
    if (user.role !== 'admin')
      for (const k of ['source', 'priority', 'tags', 'customFields'])
        delete data[k];
    if (data.phone !== undefined) {
      const n = await phone(t, data.phone);
      check(
        n === l.phoneNormalized ||
          !(await one(
            'SELECT id FROM leads WHERE "phoneNormalized"=$1 AND id<>$2',
            [n, l.id],
            t,
          )),
        'Phone belongs to another lead',
        409,
      );
    }
    if (b.segment && b.segment !== l.segment) {
      check(
        user.role === 'admin' &&
          (await config()).segments.some(
            (s) => s.key === b.segment && s.enabled,
          ),
        'Segment unavailable',
        403,
      );
      data.segment = b.segment;
      for (const [col, p] of [
        ['callStatusId', 'calling'],
        ['demoStatusId', 'demo'],
      ]) {
        const old = await one(
          'SELECT * FROM lead_statuses WHERE id=$1',
          [l[col]],
          t,
        );
        if (old.segment && old.segment !== b.segment) {
          const reset = await one(
            'SELECT * FROM lead_statuses WHERE pipeline=$1 AND code=$2',
            [p, p === 'calling' ? 'Pending' : 'Not Started'],
            t,
          );
          data[col] = reset.id;
          await log(
            t,
            l.id,
            user,
            'status_changed',
            'Segment changed',
            old.name,
            reset.name,
            { pipeline: p },
          );
        }
      }
      for (const [p, k] of [
        ['calling', 'assignedCallingAgentId'],
        ['demo', 'assignedDemoAgentId'],
      ]) {
        if (
          l[k] &&
          !access(
            await one('SELECT segments FROM users WHERE id=$1', [l[k]], t),
            b.segment,
          )
        )
          l = await assign(t, l, user, p, null, true);
      }
      await log(t, l.id, user, 'segment_changed', null, l.segment, b.segment);
    }
    if (Object.keys(data).length) l = await write(t, l.id, data);
    if (user.role === 'admin') {
      for (const [pipeline, k] of [
        ['calling', 'callStatus'],
        ['demo', 'demoStatus'],
      ])
        if (b[k] && l[k] !== b[k])
          l = await outcome(t, l, user, { ...b, pipeline });
    }
    await log(t, l.id, user, 'edited', b.note);
    return l;
  });
}
router.put(
  '/:id',
  route((req) => change(req, 'edit')),
);
router.patch(
  '/:id',
  route((req) => change(req, 'edit')),
);
router.patch(
  '/:id/:action',
  route((req) => change(req, req.params.action)),
);
module.exports = router;
