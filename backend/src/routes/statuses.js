const router = require('express').Router();
const { authenticate, authorize } = require('../middleware/auth');
const { Setting } = require('../models');
const { route, check, all, one, tx, keys, access } = require('../crm');
const admin = authorize('admin');
router.use(authenticate);
const allowed = async () =>
  (await Setting.findByPk('agentsCanAddStatus'))?.value !== 'false';
router.get(
  '/',
  route(async ({ user }) => {
    const statuses = await all(
      'SELECT s.*,u.name AS "creatorName" FROM lead_statuses s LEFT JOIN users u ON u.id=s."createdById" ORDER BY s."sortOrder",s.id',
    );
    return {
      statuses: statuses.filter((s) => !s.segment || access(user, s.segment)),
      agentsCanAddStatus: await allowed(),
    };
  }),
);
router.put(
  '/permissions',
  admin,
  route(async ({ body }) => {
    check(typeof body.enabled === 'boolean');
    await Setting.upsert({
      key: 'agentsCanAddStatus',
      value: String(body.enabled),
    });
  }),
);
function fields(b) {
  check(
    typeof b.name === 'string' && b.name.trim() && b.name.length <= 100,
    'Enter a status name',
  );
  check(
    /^#[a-f0-9]{6}$/i.test(b.color) &&
      ['open', 'won', 'lost'].includes(b.outcome),
  );
  check(!b.segment || keys.includes(b.segment));
  check(
    Number.isInteger(b.sortOrder) &&
      typeof b.groupName === 'string' &&
      b.groupName.trim(),
  );
  return [
    b.name.trim(),
    b.groupName.trim(),
    b.color,
    b.outcome,
    b.segment || null,
    b.sortOrder,
    !!b.requiresFollowUp,
    !!b.requiresNote,
    !!b.isActive,
  ];
}
router.post(
  '/',
  route(async ({ user, body: b }, res) => {
    const p = b.pipeline;
    check(['calling', 'demo'].includes(p));
    const isAdmin = user.role === 'admin';
    check(
      isAdmin || (user.role === p + '_agent' && (await allowed())),
      'Not permitted',
      403,
    );
    const data = {
      groupName: 'Custom',
      color: '#64748b',
      outcome: 'open',
      sortOrder: 1000,
      isActive: true,
      ...(isAdmin ? b : { name: b.name }),
    };
    const values = fields(data);
    check(
      !(await one(
        'SELECT id FROM lead_statuses WHERE pipeline=$1 AND (lower(name)=lower($2) OR lower(code)=lower($2))',
        [p, values[0]],
      )),
      'Status already exists',
      409,
    );
    const saved = await one(
      'INSERT INTO lead_statuses (name,"groupName",color,outcome,segment,"sortOrder","requiresFollowUp","requiresNote","isActive",pipeline,"createdById") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',
      [...values, p, user.id],
    );
    res.status(201);
    return saved;
  }),
);
router.put(
  '/order',
  admin,
  route(async ({ body }) =>
    tx(async (t) => {
      check(Array.isArray(body.ids) && body.ids.every(Number.isInteger));
      await all(
        'UPDATE lead_statuses s SET "sortOrder"=o.n,"updatedAt"=now() FROM unnest($1::int[]) WITH ORDINALITY o(id,n) WHERE s.id=o.id',
        [body.ids],
        t,
      );
    }),
  ),
);
router.patch(
  '/:id',
  admin,
  route(async ({ params, body }) =>
    tx(async (t) => {
      const s = await one(
        'SELECT * FROM lead_statuses WHERE id=$1 FOR UPDATE',
        [params.id],
        t,
      );
      check(s, 'Status not found', 404);
      const values = fields({ ...s, ...body });
      check(
        !s.isSystem || (values[8] && !values[4]),
        'System statuses must remain global and active',
      );
      check(
        !(await one(
          'SELECT id FROM lead_statuses WHERE pipeline=$1 AND id<>$2 AND (lower(name)=lower($3) OR lower(code)=lower($3))',
          [s.pipeline, s.id, values[0]],
          t,
        )),
        'Name reserved',
        409,
      );
      if (values[4] && values[4] !== s.segment)
        check(
          !(await one(
            'SELECT id FROM leads WHERE ("callStatusId"=$1 OR "demoStatusId"=$1) AND segment<>$2 LIMIT 1',
            [s.id, values[4]],
            t,
          )),
          'Status is still in use in another segment',
        );
      const saved = await one(
        'UPDATE lead_statuses SET name=$1,"groupName"=$2,color=$3,outcome=$4,segment=$5,"sortOrder"=$6,"requiresFollowUp"=$7,"requiresNote"=$8,"isActive"=$9,"updatedAt"=now() WHERE id=$10 RETURNING *',
        [...values, s.id],
        t,
      );
      const col = s.pipeline === 'calling' ? 'callStatus' : 'demoStatus';
      if (saved.name !== s.name)
        await all(
          `UPDATE leads SET "${col}"=$1 WHERE "${col}Id"=$2`,
          [saved.name, s.id],
          t,
        );
      return saved;
    }),
  ),
);
router.post(
  '/:id/merge',
  admin,
  route(async ({ user, params, body }) =>
    tx(async (t) => {
      const rows = await all(
        'SELECT * FROM lead_statuses WHERE id IN ($1,$2) ORDER BY id FOR UPDATE',
        [params.id, body.targetId],
        t,
      );
      const a = rows.find((s) => s.id === Number(params.id)),
        b = rows.find((s) => s.id === Number(body.targetId));
      check(
        a &&
          b &&
          a !== b &&
          !a.isSystem &&
          b.isActive &&
          a.pipeline === b.pipeline &&
          (!b.segment || a.segment === b.segment),
        'Incompatible merge',
      );

      const col = a.pipeline === 'calling' ? 'callStatusId' : 'demoStatusId';
      // Update outcomes only for the leads moved by this transaction.
      // A merge between two open labels must preserve the other pipeline's close.
      const reopen = a.outcome !== 'open' && b.outcome === 'open';
      const close = b.outcome !== 'open';
      const change = close || reopen;
      await all(
        `WITH moved AS (
          UPDATE leads SET "${col}"=$2,
            stage=CASE WHEN $6 THEN 'completed' WHEN $7 THEN $8 ELSE stage END,
            "wonAt"=CASE WHEN $9='won' THEN coalesce("wonAt",now()) WHEN $10 THEN NULL ELSE "wonAt" END,
            "lostAt"=CASE WHEN $9='lost' THEN coalesce("lostAt",now()) WHEN $10 THEN NULL ELSE "lostAt" END,
            "lostReason"=CASE WHEN $9='lost' THEN coalesce("lostReason",'Status merge') WHEN $10 THEN NULL ELSE "lostReason" END
          WHERE "${col}"=$1 RETURNING id
        )
        INSERT INTO lead_activities ("leadId","userId",type,"fromValue","toValue",note,meta)
        SELECT id,$3,'status_changed',$4,$5,'Status merged',$11::jsonb FROM moved`,
        [a.id, b.id, user.id, a.name, b.name, close, reopen, a.pipeline, b.outcome,
          change, JSON.stringify({ pipeline: b.pipeline, code: b.code, statusId: b.id })],
        t,
      );
      await all(
        'UPDATE demos SET "statusId"=$1 WHERE "statusId"=$2',
        [b.id, a.id],
        t,
      );
      await all(
        'UPDATE lead_statuses SET "isActive"=false,"updatedAt"=now() WHERE id=$1',
        [a.id],
        t,
      );
    }),
  ),
);
module.exports = router;
