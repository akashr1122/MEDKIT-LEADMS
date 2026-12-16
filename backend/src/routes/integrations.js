const crypto = require('node:crypto');
const express = require('express');
const router = express.Router();
const { Setting } = require('../models');
const { authenticate, authorize } = require('../middleware/auth');
const { tx, route, check, one, all, log, stamp } = require('../crm');
const { ingest, write } = require('../workflow');
const buckets = new Map();
function limit(req, res, next) {
  const now = Date.now();
  for (const [ip, b] of buckets) if (now > b.until) buckets.delete(ip);
  const b = buckets.get(req.ip) || { until: now + 60000, count: 0 };
  buckets.set(req.ip, b);
  if (++b.count > 90) return res.sendStatus(429);
  next();
}
async function booking(t, b, historical = false) {
  check(
    b &&
      b.id &&
      (b.phone || (historical && b.email)) &&
      b.fullName &&
      b.startsAt,
    'Booking fields missing',
  );
  const statuses = {
    PENDING: 'Demo Scheduled',
    CONFIRMED: 'Demo Scheduled',
    COMPLETED: 'Demo Completed',
    CANCELLED: 'Demo Cancelled',
    NO_SHOW: 'No-Show',
  };
  check(Object.hasOwn(statuses, b.status), 'Unknown booking status');
  const id = String(b.id),
    start = stamp(b.startsAt);
  await all('SELECT pg_advisory_xact_lock(hashtext($1))', ['booking:' + id], t);
  const old = await one('SELECT * FROM demos WHERE "externalId"=$1', [id], t);
  if (
    old &&
    (require('node:util').isDeepStrictEqual(old.bookingData, b) ||
      (old.bookingData?.updatedAt &&
        b.updatedAt &&
        Date.parse(old.bookingData.updatedAt) >= Date.parse(b.updatedAt)))
  )
    return { leadId: old.leadId, repeated: true, unchanged: true };
  const { lead: l, duplicate } = await ingest(
    t,
    {
      segment: 'website',
      contactName: b.fullName,
      phone: b.phone || null,
      email: b.email || null,
      source: 'website:' + (b.source || 'booking_page'),
      customFields: {
        utm: b.utm || {},
        bookingSource: b.source || 'booking_page',
        startsAt: start,
      },
    },
    null,
    'website',
    b,
  );
  const s = await one(
    "SELECT * FROM lead_statuses WHERE pipeline='demo' AND code=$1",
    [statuses[b.status]],
    t,
  );
  await all(
    `INSERT INTO demos ("leadId","demoAgentId","scheduledAt","externalId","statusId",source,"bookingData") VALUES ($1,$2,$3,$4,$5,'website',$6)
 ON CONFLICT ("externalId") DO UPDATE SET "scheduledAt"=excluded."scheduledAt","statusId"=excluded."statusId","bookingData"=excluded."bookingData","updatedAt"=now()`,
    [l.id, l.assignedDemoAgentId, start, id, s.id, JSON.stringify(b)],
    t,
  );
  if (
    l.externalId === id &&
    (!old ||
      old.statusId !== s.id ||
      new Date(old.scheduledAt).toISOString() !== start)
  ) {
    await write(t, l.id, {
      demoStatusId: s.id,
      demoTime: start,
      demoDate: b.date?.slice(0, 10) || start.slice(0, 10),
    });
    if (l.demoStatusId !== s.id)
      await log(
        t,
        l.id,
        null,
        'status_changed',
        b.notes,
        l.demoStatus,
        s.name,
        { pipeline: 'demo', code: s.code },
      );
  }
  await log(
    t,
    l.id,
    null,
    'website_booking',
    b.notes,
    old?.bookingData?.status,
    b.status,
    { externalId: id, startsAt: start },
  );
  return { owners: [l.assignedCallingAgentId, l.assignedDemoAgentId], leadId: l.id, repeated: !!old, merged: duplicate && !old };
}
router.post(
  '/website-leads',
  limit,
  express.raw({ type: 'application/json', limit: '64kb' }),
  route(async (req) => {
    const secret =
      (await Setting.findByPk('webhookSecret'))?.value ||
      process.env.LMS_WEBHOOK_SECRET;
    const ts = req.get('X-Medkit-Timestamp'),
      sig = req.get('X-Medkit-Signature') || '';
    check(
      secret &&
        Buffer.isBuffer(req.body) &&
        /^\d{10}$/.test(ts) &&
        Math.abs(Date.now() / 1000 - Number(ts)) <= 300 &&
        /^[a-f0-9]{64}$/i.test(sig),
      'Invalid signature',
      401,
    );
    const expected = crypto
      .createHmac('sha256', secret)
      .update(ts + '.')
      .update(req.body)
      .digest();
    check(
      crypto.timingSafeEqual(expected, Buffer.from(sig, 'hex')),
      'Invalid signature',
      401,
    );
    let body;
    try {
      body = JSON.parse(req.body);
    } catch {
      check(false, 'Invalid JSON');
    }
    const { owners, ...result } = await tx(async (t) => {
      await all(
        "DELETE FROM webhook_receipts WHERE received<now()-interval '11 minutes'",
        [],
        t,
      );
      const accepted = await one(
        'INSERT INTO webhook_receipts(signature) VALUES($1) ON CONFLICT DO NOTHING RETURNING signature',
        [sig.toLowerCase()],
        t,
      );
      if (!accepted) return { repeated: true };
      return booking(t, body);
    });
    if (owners) require('../bookingEvents').publish(owners);
    return result;
  }),
);
// Local admin-only import. An ERP export can include browser metadata, which
// must not be copied into the lead history. Keep the same identity as the webhook.
const columns = [
  'id',
  'fullName',
  'phone',
  'email',
  'notes',
  'date',
  'timeSlot',
  'startsAt',
  'timezone',
  'status',
  'source',
  'utm',
  'createdAt',
  'updatedAt',
];
function readExport(content) {
  let parsed;
  try {
    const raw = content.replace(/^\uFEFF/, '').trim();
    parsed = /^[\[{]/.test(raw)
      ? JSON.parse(raw)
      : require('csv-parse/sync').parse(raw, {
          columns: true,
          skip_empty_lines: true,
          trim: true,
        });
  } catch {
    check(false, 'Invalid ERP JSON or CSV');
  }
  const payload = parsed?.data || parsed;
  const rows = Array.isArray(payload)
    ? payload
    : payload?.bookings || payload?.rows;
  check(Array.isArray(rows) && rows.length, 'No bookings found');
  check(
    !payload.cursor && !(Number(payload.counts?.all) > rows.length),
    'Export is incomplete. Provide all booking pages together.',
  );
  return rows
    .map((row, i) => {
      const b = Object.fromEntries(
        columns
          .filter((k) => row?.[k] != null && row[k] !== '')
          .map((k) => [k, row[k]]),
      );
      if (!b.startsAt && b.date && b.timeSlot)
        b.startsAt = b.date.slice(0, 10) + 'T' + b.timeSlot;
      if (typeof b.utm === 'string') {
        try {
          b.utm = JSON.parse(b.utm);
        } catch {
          check(false, 'Invalid UTM on row ' + (i + 1));
        }
      }
      if (b.phone) b.phone = String(b.phone).trim();
      if (b.status)
        b.status = String(b.status).toUpperCase().replaceAll(' ', '_');
      check(
        b.id &&
          b.fullName &&
          b.status &&
          b.startsAt &&
          b.createdAt &&
          Number.isFinite(Date.parse(b.createdAt)),
        'Missing booking details on row ' + (i + 1),
      );
      return b;
    })
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}
if (process.env.NODE_ENV !== 'production') {
  router.post(
    '/website-export',
    authenticate,
    authorize('admin'),
    express.text({ type: 'text/plain', limit: '20mb' }),
    route(async (req) => {
      check(
        ['127.0.0.1', 'localhost'].includes(process.env.DB_HOST) &&
          !process.env.DATABASE_URL,
        'Local database required',
        403,
      );
      check(typeof req.body === 'string');
      const rows = readExport(req.body);
      const result = {
        total: rows.length,
        created: 0,
        merged: 0,
        updated: 0,
        unchanged: 0,
        missingContact: 0,
      };
      const leads = new Set();
      await tx(async (t) => {
        for (const row of rows) {
          if (!row.phone && !row.email) {
            result.missingContact++;
            continue;
          }
          const r = await booking(t, row, true);
          leads.add(r.leadId);
          result[
            r.unchanged
              ? 'unchanged'
              : r.repeated
                ? 'updated'
                : r.merged
                  ? 'merged'
                  : 'created'
          ]++;
        }
      });
      return { ...result, distinctLeads: leads.size };
    }),
  );
}
router.post(
  '/backfill',
  authenticate,
  authorize('admin'),
  express.json(),
  route(async (req) => {
    const { ERP_BOOKINGS_URL: url, ERP_BOOKINGS_TOKEN: token } = process.env;
    check(
      url && token && token.length >= 32,
      'Configure ERP_BOOKINGS_URL and ERP_BOOKINGS_TOKEN first',
      503,
    );
    check(
      /^https:\/\//.test(url) ||
        /^http:\/\/(localhost|127\.0\.0\.1):/.test(url),
    );
    let cursor = '',
      count = 0,
      skipped = 0;
    do {
      const u = new URL(url);
      u.searchParams.set(
        'days',
        Math.min(90, Math.max(1, Number(req.body.days) || 7)),
      );
      if (cursor) u.searchParams.set('cursor', cursor);
      const ts = String(Math.floor(Date.now() / 1000));
      const nonce = crypto.randomBytes(16).toString('hex');
      const signature = crypto.createHmac('sha256', token)
        .update(['GET', u.pathname + u.search, ts, nonce].join('\n')).digest('hex');
      const r = await fetch(u, {
        headers: { 'X-LMS-Time': ts, 'X-LMS-Nonce': nonce, 'X-LMS-Signature': signature },
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
      });
      check(r.ok, 'ERP unavailable', 502);
      const payload = await r.json();
      for (const row of payload.rows) {
        if (!row.phone) {
          skipped++;
          continue;
        }
        await tx((t) => booking(t, row));
        count++;
      }
      cursor = payload.cursor;
    } while (cursor);
    return { count, skipped };
  }),
);
module.exports = router;
