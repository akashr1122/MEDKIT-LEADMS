const crypto = require('node:crypto');
const request = require('supertest');
if (
  !/^leadms_test_\d+$/.test(process.env.DB_NAME) ||
  process.env.DB_HOST !== '127.0.0.1' ||
  process.env.DATABASE_URL
)
  throw Error('Use bash tests/api.sh');
const app = require('../src/server');
const { sequelize } = require('../src/config/database');
const { all, one } = require('../src/crm');
const { missed } = require('../src/workflow');
const { User } = require('../src/models');
let admin, a, b, d, lead;
const accounts = [];
const api = (token, method, path, body) =>
  request(app)
    [method]('/api/' + path)
    .set('Authorization', 'Bearer ' + token)
    .send(body);
async function login(email, password) {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email, password })
    .expect(200);
  return res.body.token;
}
beforeAll(async () => {
  admin = await login(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
  for (const [i, role] of [
    'calling_agent',
    'calling_agent',
    'demo_agent',
    'demo_agent',
  ].entries()) {
    const email = 'test' + i + '@local.test';
    const u = await User.create({
      email,
      password: 'localpass',
      role,
      name: 'Test ' + i,
      segments: i === 0 ? ['clinic', 'website'] : [],
      autoAssign: true,
    });
    accounts.push({ id: u.id, token: await login(email, 'localpass') });
  }
  [a, b, d] = accounts;
  const res = await api(admin, 'post', 'leads', {
    contactName: 'Clinic',
    phone: '9000000000',
    assignedCallingAgentId: 'auto',
  }).expect(201);
  lead = res.body.lead;
}, 20000);
afterAll(() => sequelize.close());
test('round robin, segment and owner checks, normalized duplicate', async () => {
  expect(lead.assignedCallingAgentId).toBe(a.id);
  const c = await api(admin, 'post', 'leads', {
    doctorName: 'Other',
    phone: '9000000001',
    assignedCallingAgentId: 'auto',
  }).expect(201);
  expect(c.body.lead.assignedCallingAgentId).toBe(b.id);
  await api(a.token, 'get', 'leads/' + c.body.lead.id).expect(404);
  await api(a.token, 'patch', 'leads/' + lead.id, {
    segment: 'radiology',
  }).expect(403);
  await api(admin, 'post', 'leads', {
    segment: 'radiology',
    phone: '9000000002',
    doctorName: 'Test',
    assignedCallingAgentId: a.id,
  }).expect(400);
  const dup = await api(admin, 'post', 'leads', {
    phone: '+91 9000000000',
    contactName: 'Match',
  }).expect(200);
  expect(dup.body.lead.id).toBe(lead.id);
  await all("UPDATE users SET segments=ARRAY['website'] WHERE id=$1", [a.id]);
  await api(a.token, 'get', 'leads/' + lead.id).expect(404);
  expect((await api(a.token, 'get', 'leads')).body.total).toBe(0);
  await all("UPDATE users SET segments=ARRAY['website','clinic'] WHERE id=$1", [
    a.id,
  ]);
});
test('status CRUD, required fields, merge, timeline and missed job', async () => {
  const path = 'leads/' + lead.id + '/status';
  const custom = (
    await api(a.token, 'post', 'statuses', {
      pipeline: 'calling',
      name: 'Later',
    }).expect(201)
  ).body;
  await api(a.token, 'post', 'statuses', {
    pipeline: 'demo',
    name: 'Forbidden',
  }).expect(403);
  await api(admin, 'patch', 'statuses/' + custom.id, {
    name: 'Retry later',
    requiresNote: true,
    requiresFollowUp: true,
  }).expect(200);
  const data = { pipeline: 'calling', statusId: custom.id };
  await api(a.token, 'patch', path, data).expect(400);
  await api(a.token, 'patch', path, {
    ...data,
    note: 'Call',
    dueAt: '2025-01-01T12:00',
  }).expect(200);
  const target = (
    await one("SELECT id FROM lead_statuses WHERE code='Interested'")
  ).id;
  await api(admin, 'post', 'statuses/' + custom.id + '/merge', {
    targetId: target,
  }).expect(200);
  expect((await missed()).length).toBe(1);
  expect((await missed()).length).toBe(0);
  const result = (await api(a.token, 'get', 'leads/' + lead.id).expect(200))
    .body;
  expect(result.lead.callStatus).toBe('Interested');
  expect(result.followUps[0].status).toBe('missed');
  expect(
    result.activities.some(
      (x) => x.type === 'status_changed' && x.fromValue === 'Retry later',
    ),
  ).toBe(true);
  expect(result.lead.nextFollowUpAt).toBeNull();
});
test('schedule, reschedule, demo outcomes, handback', async () => {
  const path = 'leads/' + lead.id + '/';
  const first = await api(a.token, 'patch', path + 'demo', {
    scheduledAt: '2027-02-02T12:00',
    demoAgentId: d.id,
  }).expect(200);
  const next = await api(d.token, 'patch', path + 'demo', {
    scheduledAt: '2027-02-02T13:00',
    demoId: first.body.id,
  }).expect(200);
  expect(next.body.rescheduleCount).toBe(1);
  await api(d.token, 'patch', path + 'status', {
    demoStatus: 'Demo Completed',
    demoId: next.body.id,
  }).expect(200);
  await api(d.token, 'patch', path + 'handback', {
    dueAt: '2027-02-03T11:00',
  }).expect(200);
  expect((await api(d.token, 'get', 'leads/calendar')).body.length).toBe(2);
});
test('signed booking, replay, duplicate phone, cancellation, SLA', async () => {
  const b = {
    id: 'one',
    fullName: 'Someone',
    phone: '9000000011',
    status: 'PENDING',
    startsAt: '2027-01-01T10:00:00Z',
    createdAt: '2026-01-01T10:00:00Z',
  };
  function send(
    body,
    secret = process.env.LMS_WEBHOOK_SECRET,
    ts = Math.floor(Date.now() / 1000),
  ) {
    const raw = JSON.stringify(body);
    return request(app)
      .post('/api/integrations/website-leads')
      .set('Content-Type', 'application/json')
      .set('X-Medkit-Timestamp', String(ts))
      .set(
        'X-Medkit-Signature',
        crypto
          .createHmac('sha256', secret)
          .update(ts + '.' + raw)
          .digest('hex'),
      )
      .send(raw);
  }
  await send(b, 'bad').expect(401);
  await send(b, undefined, 1234567890).expect(401);
  const r = await send(b).expect(200);
  await send(b).expect(200);
  await send({ ...b, id: 'two' }).expect(200);
  await send({ ...b, status: 'CANCELLED' }).expect(200);
  const l = (await api(admin, 'get', 'leads/' + r.body.leadId).expect(200))
    .body;
  expect(l.demos.length).toBe(2);
  expect(l.demos.find((x) => x.externalId === 'one').status).toBe(
    'Demo Cancelled',
  );
  expect(l.lead.assignedDemoAgentId).toBeTruthy();
  expect(
    (await api(admin, 'get', 'leads/stats').expect(200)).body.breaches.length,
  ).toBe(1);
  await api(admin, 'get', 'leads/workspace').expect(200);
  await api(admin, 'get', 'leads/export?segment=website').expect(200);
});
test('rename, reorder, archive, access toggle and restore', async () => {
  const item = (
    await api(admin, 'post', 'statuses', {
      name: 'Pilot',
      pipeline: 'demo',
      segment: 'clinic',
    }).expect(201)
  ).body;
  await api(admin, 'put', 'statuses/order', { ids: [item.id] }).expect(200);
  await api(admin, 'patch', 'statuses/' + item.id, { isActive: false }).expect(
    200,
  );
  await api(admin, 'patch', 'statuses/' + item.id, { isActive: true }).expect(
    200,
  );
  await api(admin, 'put', 'statuses/permissions', { enabled: false }).expect(
    200,
  );
  await api(a.token, 'post', 'statuses', {
    name: 'Denied',
    pipeline: 'calling',
  }).expect(403);
  await api(admin, 'put', 'statuses/permissions', { enabled: true }).expect(
    200,
  );
  const s = await one("SELECT id FROM lead_statuses WHERE code='Pending'");
  await api(admin, 'patch', 'statuses/' + s.id, { name: 'Waiting' }).expect(
    200,
  );
  const fresh = (
    await api(admin, 'post', 'leads', {
      contactName: 'Fresh',
      phone: '9000000023',
    }).expect(201)
  ).body.lead;
  expect(fresh.callStatus).toBe('Waiting');
  await api(admin, 'patch', 'statuses/' + s.id, { isActive: false }).expect(
    400,
  );
  await api(admin, 'patch', 'statuses/' + s.id, { name: 'Pending' }).expect(
    200,
  );
});
test('segment move, assignments, notes, admin filters and guards', async () => {
  await api(admin, 'patch', 'leads/' + lead.id, {
    segment: 'radiology',
    customFields: { modalities: ['CT'] },
  }).expect(200);
  await api(a.token, 'get', 'leads/' + lead.id).expect(404);
  await api(admin, 'post', 'leads/bulk-assign', {
    ids: [lead.id],
    pipeline: 'calling',
    agentId: b.id,
    move: true,
  }).expect(200);
  await api(b.token, 'patch', 'leads/' + lead.id + '/note', {
    note: 'Updated contact',
  }).expect(200);
  await api(b.token, 'patch', 'leads/' + lead.id + '/assign', {
    agentId: a.id,
  }).expect(403);
  await api(b.token, 'delete', 'leads/' + lead.id).expect(403);
  await api(b.token, 'get', 'leads/export').expect(403);
  const query =
    '?segment=radiology&agent=' + b.id + '&from=2020-01-01&to=2099-01-01';
  const stats = (await api(admin, 'get', 'leads/stats' + query).expect(200))
    .body;
  expect(stats.totalLeads).toBe(1);
  expect(
    (await api(admin, 'get', 'leads' + query).expect(200)).body.total,
  ).toBe(stats.totalLeads);
  const detail = (await api(b.token, 'get', 'leads/' + lead.id)).body;
  expect(detail.activities.some((r) => r.type === 'segment_changed')).toBe(
    true,
  );
  expect(detail.lead.customFields.modalities).toEqual(['CT']);
});
test('read-only backfill and sheet sync are idempotent', async () => {
  const axios = require('axios');
  const saved = global.fetch;
  const payload = {
    id: 'backfill-1',
    fullName: 'Imported',
    phone: '9000000077',
    source: 'popup',
    status: 'CONFIRMED',
    startsAt: '2026-12-20T09:00:00Z',
    updatedAt: '2026-12-18T09:00:00Z',
  };
  process.env.ERP_BOOKINGS_URL = 'http://localhost:5177/example';
  process.env.ERP_BOOKINGS_TOKEN = crypto.randomBytes(32).toString('hex');
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({ rows: [payload], cursor: null }),
  }));
  const get = jest.spyOn(axios, 'get').mockResolvedValue({
    data: 'Contact Name,Business Name,Phone,Segment\nSample,Fixture,9000000055,pharmacy\n',
  });
  try {
    for (let i = 0; i < 2; i++) {
      await api(admin, 'post', 'integrations/backfill', { days: 5 }).expect(
        200,
      );
      const out = await api(admin, 'post', 'leads/sync-sheet', {
        sheetUrl: 'https://docs.google.com/spreadsheets/d/test-fixture/',
      }).expect(200);
      expect(out.body.results.errors).toBe(0);
      expect(out.body.results.created).toBe(i === 0 ? 1 : 0);
    }
    expect((await api(admin, 'get', 'leads?segment=pharmacy')).body.total).toBe(
      1,
    );
    expect(
      (
        await one(
          'SELECT count(*)::int n FROM demos WHERE "externalId"=\'backfill-1\'',
        )
      ).n,
    ).toBe(1);
    const headers = global.fetch.mock.calls[0][1].headers;
    expect(headers.Authorization).toBeUndefined();
    expect(headers['X-LMS-Nonce']).not.toBe(global.fetch.mock.calls[1][1].headers['X-LMS-Nonce']);
    expect(headers['X-LMS-Signature']).toBe(
      crypto.createHmac('sha256', process.env.ERP_BOOKINGS_TOKEN)
        .update(['GET', '/example?days=5', headers['X-LMS-Time'], headers['X-LMS-Nonce']].join('\n')).digest('hex'),
    );
  } finally {
    global.fetch = saved;
    get.mockRestore();
  }
});
test('follow-up ownership, reschedule history, won and lost', async () => {
  const p = 'leads/' + lead.id + '/';
  const f = (
    await api(b.token, 'patch', p + 'follow', {
      dueAt: '2027-01-02T10:30',
    }).expect(200)
  ).body;
  await api(d.token, 'patch', p + 'follow-update', {
    followId: f.id,
    status: 'done',
  }).expect(400);
  await api(b.token, 'patch', p + 'follow-update', {
    followId: f.id,
    status: 'rescheduled',
    dueAt: '2027-01-03T17:00',
  }).expect(200);
  await api(b.token, 'patch', p + 'status', {
    callStatus: 'Not Interested',
  }).expect(400);
  await api(b.token, 'patch', p + 'status', {
    callStatus: 'Not Interested',
    lostReason: 'Budget',
  }).expect(200);
  expect((await api(b.token, 'get', p)).body.lead.lostAt).toBeTruthy();
  await api(b.token, 'patch', p + 'status', {
    callStatus: 'Converted / Won',
  }).expect(200);
  const l = (await api(b.token, 'get', p)).body;
  expect(l.lead.wonAt).toBeTruthy();
  expect(l.lead.lostAt).toBeNull();
  expect(l.followUps.find((x) => x.id === f.id).status).toBe('rescheduled');
});
test('local full-history import is repeatable, private and independent of the 90-day range', async () => {
  const old = {
    id: 'historical',
    phone: '9123456799',
    fullName: 'History',
    createdAt: '2020-01-01T10:00:00Z',
    startsAt: '2020-01-02T10:00:00Z',
    status: 'COMPLETED',
    ipAddress: 'ignored',
  };
  const bookings = [
    old,
    {
      ...old,
      id: 'later',
      createdAt: '2020-02-01T10:00:00Z',
      phone: '+919123456799',
    },
    { ...old, id: 'legacy', phone: null, email: 'test@local.test' },
  ];
  const send = (token, body) =>
    request(app)
      .post('/api/integrations/website-export')
      .set('Authorization', 'Bearer ' + token)
      .type('text')
      .send(body);
  const raw = JSON.stringify({ data: { bookings, counts: { all: 3 } } });
  await send(a.token, raw).expect(403);
  await send(
    admin,
    JSON.stringify({ data: { bookings, counts: { all: 4 } } }),
  ).expect(400);
  expect((await send(admin, raw).expect(200)).body).toMatchObject({
    created: 2,
    merged: 1,
    distinctLeads: 2,
  });
  expect((await send(admin, raw).expect(200)).body.unchanged).toBe(3);
  const h = await api(
    admin,
    'get',
    'leads?origin=erp&from=2020-01-01&to=2020-12-31',
  ).expect(200);
  expect(h.body.total).toBe(2);
  expect(
    (
      await one(
        'select "bookingData" from demos where "externalId"=\'historical\'',
      )
    ).bookingData.ipAddress,
  ).toBeUndefined();
  await send(
    admin,
    'id,fullName,phone,createdAt,startsAt,status\nhistorical,History,9123456799,2020-01-01T10:00:00Z,2020-01-02T10:00:00Z,COMPLETED',
  ).expect(200);
});
test('clinic and hospital share one list, dashboard and assignment pool', async () => {
  const r = await api(admin, 'post', 'leads', {
    contactName: 'Test ward',
    phone: '9123456333',
    segment: 'hospital',
    customFields: { beds: 90 },
    assignedCallingAgentId: a.id,
  }).expect(201);
  expect(r.body.lead.segment).toBe('clinic');
  expect(r.body.lead.customFields).toMatchObject({
    facilityType: 'hospital',
    beds: 90,
  });
  const ws = (await api(admin, 'get', 'leads/workspace')).body;
  expect(ws.segments).toHaveLength(5);
  expect(ws.segments.find((s) => s.key === 'clinic').label).toBe(
    'Clinic & Hospital',
  );
  const list = (await api(admin, 'get', 'leads?segment=clinic')).body;
  expect(list.leads.some((l) => l.id === r.body.lead.id)).toBe(true);
  expect(list.total).toBe(
    (await api(admin, 'get', 'leads/stats?segment=clinic')).body.totalLeads,
  );
});

test('every dashboard funnel count opens the same filtered leads', async () => {
  for (const suffix of ['', '&agent=' + a.id]) {
    const stats = (await api(admin, 'get', 'leads/stats?from=2019-01-01' + suffix).expect(200)).body;
    expect(stats.totalLeads).toBeGreaterThan(0);
    for (const group of stats.segments) {
      for (const key of ['today', 'contacted', 'interested', 'scheduled', 'done', 'won', 'lost']) {
        const queue = key === 'today' ? 'createdToday' : key;
        const path = 'leads?from=2019-01-01&segment=' + group.segment + '&queue=' + queue + suffix;
        const list = (await api(admin, 'get', path).expect(200)).body;
        expect(list.total).toBe(group[key]);
      }
    }
    const breached = (await api(admin, 'get', 'leads?from=2019-01-01&queue=breach' + suffix).expect(200)).body;
    expect(breached.total).toBe(Number(stats.breaches[0]?.total || 0));
  }
});

test('follow-up agenda respects owner, IST dates, paging and non-digit phone formatting', async () => {
  const { body: { lead: item } } = await api(admin, 'post', 'leads', {
    contactName: 'Shared test clinic', segment: 'clinic', phone: '9123456123',
    assignedCallingAgentId: a.id, assignedDemoAgentId: d.id,
  }).expect(201);
  const path = 'leads/' + item.id + '/follow';
  await api(d.token, 'patch', path, { dueAt: '2033-05-09T00:05', type: 'demo' }).expect(200);
  for (const time of ['11:30', '10:30'])
    await api(a.token, 'patch', path, { dueAt: '2033-05-10T' + time }).expect(200);
  const filter = 'leads?followUpDate=2033-05-09&search=91234%2056123';
  expect((await api(a.token, 'get', filter).expect(200)).body.total).toBe(0);
  expect((await api(d.token, 'get', filter).expect(200)).body.total).toBe(1);
  const list = (await api(a.token, 'get', 'leads?search=91234-56123').expect(200)).body;
  expect(list.leads[0].nextFollowUpAt).toBe('2033-05-10T05:00:00.000Z');
  const url = 'leads/agenda?view=upcoming&segment=clinic&agent=' + d.id;
  const mine = (await api(a.token, 'get', url).expect(200)).body.items.filter(x => x.leadId === item.id);
  expect(mine.map(f => f.type)).toEqual(['call', 'call']);
  expect(mine[0].dueAt < mine[1].dueAt).toBe(true);
  const specialist = (await api(admin, 'get', url).expect(200)).body;
  expect(specialist.items.find(f => f.leadId === item.id).type).toBe('demo');
  const page = (await api(a.token, 'get', url + '&size=1&page=2').expect(200)).body;
  expect(page.items).toHaveLength(1);
  expect(page.total).toBeGreaterThanOrEqual(2);
  await api(admin, 'get', 'leads/agenda?view=invalid').expect(400);
});

test('merging a closed custom status back into an open one clears stale conversion', async () => {
  const custom = (await api(admin, 'post', 'statuses', {
    pipeline: 'calling', name: 'Signed by phone', outcome: 'won',
  }).expect(201)).body;
  const item = (await api(admin, 'post', 'leads', {
    contactName: 'Status merge test', phone: '9123456317',
  }).expect(201)).body.lead;
  await api(admin, 'patch', 'leads/' + item.id + '/status', {
    pipeline: 'calling', statusId: custom.id, note: 'Test',
  }).expect(200);
  expect((await api(admin, 'get', 'leads/' + item.id)).body.lead.wonAt).toBeTruthy();
  const target = await one("SELECT id FROM lead_statuses WHERE code='Interested' AND pipeline='calling'");
  await api(admin, 'post', 'statuses/' + custom.id + '/merge', { targetId: target.id }).expect(200);
  const detail = (await api(admin, 'get', 'leads/' + item.id)).body;
  expect(detail.lead).toMatchObject({ stage: 'calling', wonAt: null, lostAt: null, callStatusId: target.id });
  expect(detail.activities.find(x => x.note === 'Status merged').meta.code).toBe('Interested');
});
test('one call hands a scheduled meeting to the right demo agent, with one follow-up', async () => {
  const item = (await api(admin, 'post', 'leads', {
    contactName: 'Handoff', phone: '9123456399', assignedCallingAgentId: a.id,
  }).expect(201)).body.lead;
  const path = 'leads/' + item.id + '/status';
  const body = {
    pipeline: 'calling', callStatus: 'Demo Scheduled', demoAgentId: d.id,
    note: 'Discuss billing', mode: 'online', meetingLink: 'https://example.org/meet',
    dueAt: '2030-05-20T09:30', durationMin: 45,
  };
  await api(a.token, 'patch', path, body).expect(400);
  body.scheduledAt = '2030-05-20T10:30';
  await api(a.token, 'patch', path, { ...body, demoAgentId: a.id }).expect(400);
  expect((await api(a.token, 'get', 'leads/' + item.id)).body.lead.firstCalledAt).toBeNull();
  await api(a.token, 'patch', path, body).expect(200);
  const detail = (await api(d.token, 'get', 'leads/' + item.id).expect(200)).body;
  expect(detail.lead).toMatchObject({ callStatus: 'Demo Scheduled', demoStatus: 'Demo Scheduled', stage: 'demo', assignedDemoAgentId: d.id });
  expect(detail.demos).toHaveLength(1);
  expect(detail.demos[0]).toMatchObject({ durationMin: 45, scheduledAt: '2030-05-20T05:00:00.000Z', meetingLink: body.meetingLink });
  expect(detail.followUps).toHaveLength(1);
  const events = (await api(d.token, 'get', 'leads/workspace').expect(200)).body.events;
  expect(events.find(e => e.leadId === item.id && e.type === 'demo_scheduled').scheduledAt).toBe(detail.demos[0].scheduledAt);
  await api(accounts[3].token, 'get', 'leads/' + item.id).expect(404);
});

test('day plan counts actual IST appointments and keeps follow-ups personal', async () => {
  const { body: { lead: l } } = await api(admin, 'post', 'leads', {
    contactName: 'Midnight calendar test', phone: '9123456381', assignedCallingAgentId: a.id,
  }).expect(201);
  const date = (n) => new Date(Date.now() + 19800000 + n*86400000).toISOString().slice(0,10);
  const path = 'leads/' + l.id + '/';
  const url = 'leads/agenda?view=day&segment=clinic&date=';
  const get = async (token, params) => (await api(token, 'get',url + params).expect(200)).body;
  const before = await get(a.token,date(1));
  await api(a.token, 'patch', path+'follow',{dueAt:date(0)+'T23:59'}).expect(200);
  await api(a.token, 'patch', path+'follow',{dueAt:date(1)+'T00:01'}).expect(200);
  const demo = (await api(a.token,'patch',path+'demo',{scheduledAt:date(1)+'T00:05',demoAgentId:'auto'}).expect(200)).body;
  const specialist = accounts.find(u => u.id===demo.demoAgentId);
  const plan = await get(a.token,date(1));
  expect(plan.counts.todayFollow).toBe(before.counts.todayFollow+1);
  expect(plan.counts.tomorrowDemo).toBe(before.counts.tomorrowDemo+1);
  expect(plan.counts.tomorrowFollow).toBe(before.counts.tomorrowFollow+1);
  expect(plan.items.filter(t=>t.leadId===l.id).map(t=>t.kind)).toEqual(['follow','demo']);
  expect((await get(specialist.token,date(1))).items.filter(t=>t.leadId===l.id).map(t=>t.kind)).toEqual(['demo']);
  expect((await get(b.token,date(1))).items.some(t=>t.leadId===l.id)).toBe(false);
  expect((await get(admin,date(1)+'&kind=demo&agent='+specialist.id)).items.find(t=>t.leadId===l.id).agent).toBeTruthy();
  expect((await api(a.token,'get','leads?demoDate='+date(1)).expect(200)).body.leads.some(t=>t.id===l.id)).toBe(true);
  await api(a.token,'get',url+'invalid').expect(400);
});

test('admin assigns both roles atomically and caller totals match the lead list', async () => {
  const l = (await api(admin, 'post', 'leads', {
    contactName: 'Team assignment', phone: '9123456370',
    assignedCallingAgentId: a.id, assignedDemoAgentId: d.id,
  }).expect(201)).body.lead;
  const path = 'leads/' + l.id + '/assign-team';
  const change = { calling: b.id, demo: accounts[3].id, previous: { calling: a.id, demo: d.id } };
  await api(a.token,'patch',path,change).expect(403);
  await api(admin,'patch',path,{...change,demo:b.id}).expect(400);
  await api(admin,'patch',path,change).expect(200);
  await api(admin,'patch',path,change).expect(409);
  expect((await api(admin,'get','leads/'+l.id)).body.lead).toMatchObject({
    assignedCallingAgentId:b.id, assignedDemoAgentId:accounts[3].id,
  });
  const query = '?agent='+b.id+'&segment=clinic';
  const report = (await api(admin,'get','leads/stats'+query).expect(200)).body.agents[0];
  expect(report.assigned).toBeGreaterThan(0);
  for (const [key,queue] of Object.entries({assigned:'',untouched:'new',withDemo:'scheduled',lost:'lost',won:'won'})) {
    expect(Number(report[key])).toBe((await api(admin,'get','leads'+query+'&queue='+queue).expect(200)).body.total);
  }
});

test('caller activity uses IST event dates, original actor and pending due dates independently', async () => {
  const path = 'leads/caller-activity?from=2036-01-02&to=2036-01-02';
  await api(a.token,'get',path).expect(403);
  await api(admin,'get',path.replace('01-02','02-31')).expect(400);
  await api(admin,'get',path.replace('01-02','01-03')).expect(400);
  const item = (await api(admin,'post','leads',{
    contactName:'Activity day',phone:'9123456387',segment:'clinic',assignedCallingAgentId:b.id,
  }).expect(201)).body.lead;
  await all(`INSERT INTO lead_activities ("userId","leadId",type,meta,"createdAt") VALUES
    ($1,$2,'call_logged','{"code":"Interested"}','2036-01-01 18:29:59Z'),
    ($1,$2,'call_logged','{"code":"Interested"}','2036-01-01 18:30:00Z'),
    ($1,$2,'call_logged','{"code":"No Response"}','2036-01-02 18:29:59Z'),
    ($1,$2,'call_logged','{"code":"Interested"}','2036-01-02 18:30:00Z'),
    ($1,$2,'demo_scheduled','{}','2036-01-02 10:00Z'),
    ($1,$2,'demo_rescheduled','{}','2036-01-02 11:00Z')`,[a.id,item.id]);
  await all(`INSERT INTO follow_ups ("assignedToId","leadId",type,"dueAt",status) VALUES
    ($1,$2,'call','2036-01-02 18:29Z','pending'),
    ($1,$2,'call','2036-01-02 18:30Z','pending'),
    ($1,$2,'call','2036-01-02 10:00Z','done')`,[b.id,item.id]);
  const get = async url => (await api(admin,'get',url).expect(200)).body.rows;
  const rows = await get(path+'&segment=clinic');
  expect(rows.find(r=>r.id===a.id)).toMatchObject({calls:2,connected:1,booked:1,pending:0});
  expect(rows.find(r=>r.id===b.id)).toMatchObject({calls:0,connected:0,booked:0,pending:1});
  expect((await get(path+'&segment=website')).find(r=>r.id===a.id).calls).toBe(0);
  const range = await get(path.replace('to=2036-01-02','to=2036-01-03'));
  expect(range.find(r=>r.id===a.id).calls).toBe(3);
  expect(range.find(r=>r.id===b.id).pending).toBe(2);
});

test('individual team reports include only the requested member and count demo appointments', async()=>{
  const url='leads/caller-activity?from=2020-01-01&to=2099-12-31&member=';
  await api(d.token,'get',url+d.id).expect(403);
  for (const person of [a,d]) {
    const {rows}=(await api(admin,'get',url+person.id).expect(200)).body;
    expect(rows.map(x=>x.id)).toEqual([person.id]);
    if(person===d) expect(rows[0].appointments).toBeGreaterThan(0);
    else expect(rows[0].calls).toBeGreaterThan(0);
  }
});

test('independent sheet tabs enforce their destination and preserve lead records on disconnect',async()=>{
  const path='leads/sheet-sources';
  const types=['clinic','hospital','pharmacy','laboratory','radiology','pharmacy'];
  await api(a.token,'get',path).expect(403);
  await api(admin,'post',path,{name:'Test',type:'clinic',sheetUrl:'https://example.com'}).expect(400);
  const mock=jest.spyOn(require('axios'),'get').mockImplementation(async url=>{
    const gid=Number(new URL(url).searchParams.get('gid'));
    return {data:'Contact Name,Business Name,Phone,Segment\nTest,Store,911223340'+gid+',website\n'};
  });
  try {
    for(const [i,type] of types.entries()){
      const input={name:'Source '+i,type,sheetUrl:'https://docs.google.com/spreadsheets/d/test-id/edit#gid='+i};
      const {id}=(await api(admin,'post',path,input).expect(200)).body;
      await api(admin,'post',path,input).expect(409);
      const sync=path+'/'+id+'/sync';
      await api(b.token,'post',sync,{}).expect(403);
      expect((await api(admin,'post',sync,{}).expect(200)).body.lastStats.created).toBe(1);
      expect((await api(admin,'post',sync,{}).expect(200)).body.lastStats.skipped).toBe(1);
      const l=await one('SELECT * FROM leads WHERE phone=$1',['911223340'+i]);
      expect(l.segment).toBe(type==='hospital'?'clinic':type);
      if(l.segment==='clinic') expect(l.customFields.facilityType).toBe(type);
    }
    const sources=(await api(admin,'get',path)).body;
    expect(sources).toHaveLength(6);
    expect(sources.every(s=>s.lastStats.skipped===1 && s.lastSyncedAt)).toBe(true);
    mock.mockResolvedValueOnce({data:'Contact Name,Phone\nDuplicate,9112233401\n'});
    const res=await api(admin,'post',path+'/'+sources[0].id+'/sync',{}).expect(200);
    expect(res.body.lastStats.conflicts).toBe(1);
    await api(admin,'delete',path+'/'+sources[0].id).expect(200);
    expect((await api(admin,'get',path)).body).toHaveLength(5);
    expect(await one('SELECT id FROM leads WHERE phone=$1',['9112233400'])).toBeTruthy();
  } finally {mock.mockRestore();}
});

test('background sync handles reordering, overlapping tabs, pause and recovery without duplicate lead events',async()=>{
  const scheduler=require('../src/sheetSources');
  const path='leads/sheet-sources';
  const connect=async gid=>(await api(admin,'post',path,{
    name:'Import '+gid,type:'hospital',sheetUrl:'https://docs.google.com/spreadsheets/d/automation/edit#gid='+gid,
  }).expect(200)).body;
  const first=await connect(21);
  const second=await connect(22);
  const state=async id=>(await scheduler.list()).find(s=>s.id===id);
  const auto=(id,autoSync,token=admin)=>api(token,'patch',path+'/'+id+'/auto',{autoSync});
  expect(first.autoSync).toBe(true);
  await auto(first.id,false,a.token).expect(403);
  const header='Contact Name,Phone,Segment\n';
  let batch='Sun,9114455600,pharmacy\n';
  let broken=true;
  const get=jest.spyOn(require('axios'),'get').mockImplementation(async url=>{
    if(url.includes('test-fixture'))return {data:header+'Mixed,9114455603,radiology\n'};
    if(url.endsWith('gid=22') && broken)throw Error('offline');
    if(url.endsWith('gid=22'))return {data:header+'Other,+919114455600,clinic\n'};
    return {data:header+(url.endsWith('gid=21')?batch:'')};
  });
  const lookup=number=>all('SELECT * FROM leads WHERE "phoneNormalized"=lead_phone_normalized($1)',[number]);
  try {
    await Promise.all([scheduler.poll(),scheduler.poll()]);
    expect((await state(second.id)).lastError).toBeTruthy();
    expect((await lookup('9114455603'))[0].segment).toBe('radiology');
    const [lead]=await lookup('9114455600');
    expect(lead.customFields.facilityType).toBe('hospital');
    await auto(first.id,false).expect(200);
    batch='New,9114455601,clinic\nSun,+91 91144 55600,pharmacy\n';
    broken=false;
    await scheduler.poll();
    expect((await state(second.id)).lastError).toBeNull();
    expect(await lookup('9114455601')).toHaveLength(0);
    await auto(first.id,true).expect(200);
    await scheduler.poll();
    expect(await lookup('9114455601')).toHaveLength(1);
    expect((await state(first.id)).lastStats.created).toBe(1);
    batch='Sun,+91 91144 55600,pharmacy\nNew,9114455601,clinic\n';
    await scheduler.poll();
    expect(await lookup('9114455600')).toHaveLength(1);
    expect((await lookup('9114455600'))[0].priority).toBe(lead.priority);
    expect(await all("SELECT id FROM lead_activities WHERE type='repeat_enquiry' AND \"leadId\"=$1",[lead.id])).toHaveLength(0);
    expect((await state(first.id)).lastStats.created).toBe(1);
    await auto('mixed',false).expect(200);
    expect((await api(admin,'get','leads/sheet-config')).body.autoSync).toBe(false);
  } finally {get.mockRestore();}
});

test('minute timer imports an appended lead once even when two tabs contain it', async()=>{
  const scheduler=require('../src/sheetSources');
  for(const source of await scheduler.list()) {
    await scheduler.toggle({params:{id:source.id},body:{autoSync:false}});
  }
  const tabs=await Promise.all([1,2].map(gid=>scheduler.save({body:{
    name:'Timer '+gid,type:'hospital',sheetUrl:'https://docs.google.com/spreadsheets/d/timer/edit#gid='+gid
  }})));
  const header='Contact Name,Phone\n';
  let csv=header;
  const download=jest.spyOn(require('axios'),'get').mockImplementation(async url=>({
    data:url.includes('/timer/')?csv:header
  }));
  let tick;
  const original=global.setInterval;
  const timer=jest.spyOn(global,'setInterval').mockImplementation((fn,ms,...args)=>{
    if(ms!==60000) return original(fn,ms,...args);
    tick=fn;
    return {unref(){}};
  });
  try {
    scheduler.start();
    for(let attempt=0;attempt<100;attempt++){
      const states=await scheduler.list();
      if(tabs.every(tab=>states.find(s=>s.id===tab.id).lastStats?.totalRows===0)) break;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    expect(download).toHaveBeenCalledTimes(2);
    expect(tick).toEqual(expect.any(Function));
    csv+='Timer,9114455612\n';
    await tick();
    await tick();
    const found=await all("SELECT id,segment FROM leads WHERE phone='9114455612'");
    expect(found).toHaveLength(1);
    expect(found[0].segment).toBe('clinic');
    expect(await all("SELECT id FROM lead_activities WHERE \"leadId\"=$1 AND type='imported'",[found[0].id])).toHaveLength(1);
  } finally {timer.mockRestore();download.mockRestore();}
});

test('multiple sheets save together and a bad or repeated link rolls back the whole batch', async()=>{
  const path='leads/sheet-sources';
  const batch=path+'/batch';
  const sheets=[1,2,3,4].map(i=>({name:'Custom '+i,sheetUrl:'https://docs.google.com/spreadsheets/d/batch-test/edit#gid='+i,autoSync:i!==2}));
  const body={type:'laboratory',sheets};
  await api(a.token,'post',batch,body).expect(403);
  await api(admin,'post',batch,{...body,sheets:[]}).expect(400);
  await api(admin,'post',batch,{...body,sheets:[...sheets,sheets[0]]}).expect(409);
  await api(admin,'post',batch,{...body,sheets:[...sheets,{name:'Invalid',sheetUrl:'invalid'}]}).expect(400);
  const result=(await api(admin,'post',batch,body).expect(200)).body;
  expect(result).toHaveLength(4);
  expect(result.map(s=>s.autoSync)).toEqual([true,false,true,true]);
  expect(new Set(result.map(s=>s.id)).size).toBe(4);
  expect(result.every(s=>s.type==='laboratory')).toBe(true);
  await api(admin,'post',batch,body).expect(409);
  const stored=(await api(admin,'get',path)).body;
  expect(stored.filter(s=>s.sheetUrl.includes('/batch-test/'))).toEqual(result);
});

test('Indian mobile variants converge on one lead under concurrent submissions',async()=>{
  const variants=['9876543210','+91 98765-43210','919876543210','09876543210','0091 9876543210','+91 (0) 98765 43210'];
  const responses=await Promise.all(variants.map(phone=>api(admin,'post','leads',{phone,contactName:'Mobile test',force:true})));
  expect(responses.filter(r=>r.status===201)).toHaveLength(1);
  const ids=responses.map(r=>r.body.lead.id);
  expect(new Set(ids).size).toBe(1);
  for(const phone of variants){
    const matches=(await api(admin,'post','leads/phone-matches',{phone}).expect(200)).body;
    expect(matches.map(m=>m.id)).toEqual([ids[0]]);
    const found=await api(admin,'get','leads?search='+encodeURIComponent(phone)).expect(200);
    expect(found.body.leads.some(l=>l.id===ids[0])).toBe(true);
  }
  await api(a.token,'post','leads/phone-matches',{phone:variants[0]}).expect(403);
  await api(a.token,'get','leads?queue=duplicates').expect(403);
  await api(admin,'patch','leads/'+lead.id,{phone:variants[4]}).expect(409);
  const old=(await api(admin,'post','leads',{contactName:'Legacy',phone:'9988776611'})).body.lead;
  await all('UPDATE leads SET phone=$1 WHERE id=$2',[variants[1],old.id]);
  const dup=(await api(admin,'get','leads?queue=duplicates&search=9876543210').expect(200)).body;
  expect(dup.total).toBe(2);
  expect(dup.leads.every(l=>l.phoneMatches===2)).toBe(true);
});

test('pharmacy CSV imports an unchanged form, optional address and date-only demo without midnight',async()=>{
  const path='leads/sheet-sources';
  const {id}=(await api(admin,'post',path,{name:'Pharmacy form',type:'pharmacy',autoSync:false,
    sheetUrl:'https://docs.google.com/spreadsheets/d/pharmacy-test/edit#gid=123'}).expect(200)).body;
  const upload=path+'/'+id+'/csv';
  const csv='Pharmacy responses\nTimestamp,phone_number,Full Name,Demo Date,Demo Time,Address\n2026-11-03,p:+919098765431,Pharma One,18/12/2038,,,\n2026-11-03,9098765432,Pharma Two,18/12/2038,2:30 PM,Park Road\n';
  await api(a.token,'post',upload,{csv}).expect(403);
  const send=async value=>(await api(admin,'post',upload,{csv:value}).expect(200)).body.lastStats;
  expect((await send(csv)).created).toBe(2);
  expect((await send(csv)).skipped).toBe(2);
  const get=async()=> (await api(admin,'get','leads?segment=pharmacy&demoDate=2038-12-18').expect(200)).body.leads;
  const rows=await get();
  expect(rows).toHaveLength(2);
  expect(rows.find(r=>r.contactName==='Pharma One')).toMatchObject({address:null,demoTime:'2038-12-18',nextDemo:null});
  expect(rows.find(r=>r.contactName==='Pharma Two')).toMatchObject({address:'Park Road',demoTime:'2038-12-18T14:30'});
  const plan=async()=> (await api(admin,'get','leads/agenda?view=day&kind=demo&date=2038-12-18&segment=pharmacy').expect(200)).body.items;
  expect((await plan()).filter(t=>t.dueAt===null)).toHaveLength(1);
  expect((await send('Pharmacist Name,Mobile No.,Demo Date,Time\nPharma One,9098765431,18/12/2038,4 pm')).updated).toBe(1);
  expect((await plan()).filter(t=>t.dueAt)).toHaveLength(2);
  expect((await send('Pharmacist,Mobile Number\nPharma Three,9098765433')).created).toBe(1);
});

test('private sheet sync uses a read-only token for the exact tab and keeps the key server-side', async () => {
  const axios = require('axios');
  const fs = require('node:fs');
  const { privateKey } = crypto.generateKeyPairSync('rsa', {modulusLength:2048});
  const key = {type:'service_account', client_email:'reader@example.test',private_key:privateKey.export({type:'pkcs8',format:'pem'})};
  const original = fs.readFileSync;
  const read = jest.spyOn(fs,'readFileSync').mockImplementation((path,...args)=>path==='fixture.json'? JSON.stringify(key):original(path,...args));
  const get = jest.spyOn(axios,'get').mockRejectedValue({response:{status:401}});
  const post = jest.spyOn(axios,'post').mockResolvedValueOnce({data:{access_token:'sample',expires_in:3600}}).mockResolvedValue({data:{valueRanges:[{valueRange:{values:[['Full Name','Phone Number','Address'],['Private fixture','9876543219','Office, 1']]}}]}});
  process.env.LMS_GOOGLE_CREDENTIALS_FILE='fixture.json';
  try {
    await api(a.token,'get','leads/sheet-reader').expect(403);
    expect((await api(admin,'get','leads/sheet-reader').expect(200)).body).toEqual({email:key.client_email});
    const path='leads/sheet-sources';
    const item=(await api(admin,'post',path,{type:'pharmacy', name:'Private',sheetUrl:'https://docs.google.com/spreadsheets/d/private/edit#gid=982165686'}).expect(200)).body;
    const sync=()=>api(admin,'post',path+'/'+item.id+'/sync',{}).expect(200);
    expect((await sync()).body.lastStats.created).toBe(1);
    expect((await sync()).body.lastStats.created).toBe(0);
    expect(require('jsonwebtoken').decode(post.mock.calls[0][1].get('assertion')).scope).toBe('https://www.googleapis.com/auth/spreadsheets.readonly');
    expect(post.mock.calls[1][1].dataFilters).toEqual([{gridRange:{sheetId:982165686}}]);
    expect(post.mock.calls[1][2].headers.Authorization).toBe('Bearer sample');
  } finally {
    delete process.env.LMS_GOOGLE_CREDENTIALS_FILE;
    post.mockRestore(); get.mockRestore(); read.mockRestore();
  }
});

test('clinic form timestamps preserve offsets and historic demos stay out of the active queue',async()=>{
  const {sheetDemo}=require('../src/utils/sheetFields');
  expect(sheetDemo('', '2026-10-10T11:30:00+0000')).toBe('2026-10-10T17:00');
  expect(sheetDemo('', 'Oct 10, 2026 at 10:00 PM GMT+6')).toBe('2026-10-10T21:30');
  expect(sheetDemo('', 'Nov 23, 2026 at 16:00 PM GMT+5:30')).toBe('2026-11-23T16:00');
  expect(sheetDemo('', 'Oct 14, 2026 at 12:00 PM IST')).toBe('2026-10-14T12:00');
  const path='leads/sheet-sources';
  const {id}=(await api(admin,'post',path,{type:'clinic',name:'Combined',sheetUrl:'https://docs.google.com/spreadsheets/d/combined/edit#gid=0'}).expect(200)).body;
  const csv='Demo Time,Doctor Name,Phone,City\n2020-10-10T11:30:00+0000,Sample,p:+919000000782,Pune';
  await api(admin,'post',path+'/'+id+'/csv',{csv}).expect(200);
  expect(await one('SELECT segment,city,"demoTime",(SELECT count(*)::int FROM demos WHERE "leadId"=l.id) AS appointments FROM leads l WHERE "phoneNormalized"=lead_phone_normalized($1)',['9000000782'])).toMatchObject({segment:'clinic',city:'Pune',demoTime:'2020-10-10T17:00',appointments:0});
});

test('original Meta clinic form matches copied rows, drops dummy entries and leaves pharmacy mappings alone', async () => {
  const headers = 'id created_time ad_id ad_name adset_id adset_name campaign_id campaign_name form_id form_name is_organic platform which_best_describes_you? what_do_you_mainly_need_help_managing? when_would_you_prefer_a_medkit_care_demo? full_name phone_number email city lead_status Priority id'.split(' ');
  const entry = ['l:1','2026-10-05T08:43:16-05:00','','','','','','','f:2','Sample','false','fb','hospital_/_nursing_home_owner','billing_and_pharmacy','2020-10-06T16:00:00+0530','Test Person👍','p:+919988112233','person@example.test','Sample City','CREATED','Hot',''];
  const dummy = entry.slice();
  dummy[15] = '<test lead: dummy data for full_name>';
  dummy[16] = 'p:<test lead: dummy data for phone_number>';
  const clinic = entry.slice();
  clinic[12] = 'clinic_owner';
  clinic[14] = '2038-10-07T11:00:00+0530';
  clinic[15] = 'Test Clinic';
  clinic[16] = 'p:+919988112234';
  const form = sep => [headers,dummy,entry,clinic].map(r=>r.join(sep)).join('\n');
  const {readSheet}=require('../src/utils/sheetFields');
  expect(readSheet(form('\t'),'hospital')).toEqual(readSheet(form(','),'clinic'));
  expect(readSheet(form(','),'pharmacy')[1]).not.toHaveProperty('meta');
  const path='leads/sheet-sources';
  const {id}=(await api(admin,'post',path,{type:'clinic',name:'Raw form',sheetUrl:'https://docs.google.com/spreadsheets/d/form-test/edit#gid=0'}).expect(200)).body;
  const send=async csv=>(await api(admin,'post',path+'/'+id+'/csv',{csv}).expect(200)).body.lastStats;
  expect((await send('Doctor Name,Phone\nTest Person👍,9988112233')).created).toBe(1);
  expect(await send(form('\t'))).toMatchObject({totalRows:2,created:1,updated:1,conflicts:0,errors:0});
  expect(await send(form(','))).toMatchObject({created:0,skipped:2,errors:0});
  const lookup=phone=>one('SELECT * FROM leads WHERE "phoneNormalized"=lead_phone_normalized($1)',[phone]);
  expect(await lookup('9988112233')).toMatchObject({segment:'clinic',email:'person@example.test',city:'Sample City',demoTime:'2020-10-06T16:00',needForClinic:'billing and pharmacy',customFields:{facilityType:'hospital',metaRole:'hospital / nursing home owner'}});
  expect(await lookup('9988112234')).toMatchObject({segment:'clinic',priority:'hot',demoTime:'2038-10-07T11:00',customFields:{facilityType:'clinic'}});
});

test('social platform uses the Meta platform first and fills missing values without overwriting an admin selection', async () => {
  const {readSheet}=require('../src/utils/sheetFields');
  expect(readSheet('full_name,phone_number,platform,Source\nDemo,9988112235,Instagram,fb','clinic')[0].platform).toBe('ig');
  const path='leads/sheet-sources';
  const {id}=(await api(admin,'post',path,{type:'clinic',name:'Platform',sheetUrl:'https://docs.google.com/spreadsheets/d/social/edit#gid=0'}).expect(200)).body;
  const send=async csv=>(await api(admin,'post',path+'/'+id+'/csv',{csv}).expect(200)).body.lastStats;
  const csv='Doctor Name,Phone,Source\nDemo,9988112235,';
  expect((await send(csv)).created).toBe(1);
  expect((await send(csv+'IG')).updated).toBe(1);
  const lookup=()=>one('SELECT id,"customFields" FROM leads WHERE phone=$1',['9988112235']);
  const lead=await lookup();
  expect(lead.customFields).toMatchObject({facilityType:'clinic',metaPlatform:'ig'});
  await api(admin,'patch','leads/'+lead.id,{customFields:{...lead.customFields,metaPlatform:'fb'}}).expect(200);
  expect((await send(csv+'ig')).skipped).toBe(1);
  expect((await lookup()).customFields.metaPlatform).toBe('fb');
});

test('platform report matches lead drilldowns and counts a reschedule once', async () => {
  const create=async (name,phone,platform)=>(await api(admin,'post','leads',{
    contactName:'AttributionTest '+name,phone,segment:'clinic',assignedCallingAgentId:a.id,
    customFields:{metaPlatform:platform}
  }).expect(201)).body.lead;
  const fb=await create('FB','9988223311','Facebook');
  await create('IG','9988223312','ig');
  await create('None','9988223313','');
  const path='leads/'+fb.id+'/demo';
  const first=(await api(admin,'patch',path,{scheduledAt:'2038-12-01T10:00',demoAgentId:d.id}).expect(200)).body;
  await api(admin,'patch',path,{scheduledAt:'2038-12-01T11:00',demoAgentId:d.id,demoId:first.id}).expect(200);
  const query='?segment=clinic&search=AttributionTest&agent='+a.id+'&from=2000-01-01';
  const stats=(await api(admin,'get','leads/stats'+query).expect(200)).body;
  expect(stats.totalLeads).toBe(3);
  for(const platform of ['fb','ig','other']){
    const row=stats.platforms.find(p=>p.platform===platform);
    expect(row).toMatchObject({total:1,scheduled:platform==='fb'?1:0});
    const filter=query+'&platform='+platform;
    expect((await api(admin,'get','leads/stats'+filter).expect(200)).body.totalLeads).toBe(row.total);
    expect((await api(admin,'get','leads'+filter+'&queue=scheduled').expect(200)).body.total).toBe(row.scheduled);
    expect((await api(b.token,'get','leads'+filter).expect(200)).body.total).toBe(0);
  }
  await api(admin,'get','leads?platform=invalid').expect(400);
  await api(admin,'get','leads/caller-activity?platform=fb&from=2026-01-01&to=2026-12-31').expect(200);
});

test('sheet ads backfill the linked lead once and preserve existing data', async () => {
  const { importCsv } = require('../src/controllers/leadController');
  const { readSheet } = require('../src/utils/sheetFields');
  const sync = (csv, auto = true) =>
    importCsv(csv, 'ad-test', { role: 'system' }, 'pharmacy', auto);
  const base = 'full_name,phone_number\nSample Ads,p:+919811225590';
  const csv = 'full_name,phone_number,ad_name,campaign_name,adset_name\nSample Ads,p:+919811225590,"A, B",Winter_26,North';
  const ads = { adName: 'A, B', campaignName: 'Winter_26', adSetName: 'North' };
  for (const type of ['clinic', 'hospital', 'laboratory', 'pharmacy', 'radiology', undefined])
    expect(readSheet(csv, type)[0].ads).toEqual(ads);
  expect((await sync(base)).created).toBe(1);
  const lead = await one('SELECT * FROM leads WHERE "doctorName"=$1', ['Sample Ads']);
  await all(`UPDATE leads SET "customFields"='{"keep":true}', notes='Called', phone='9811225591' WHERE id=$1`, [lead.id]);
  expect(await sync(csv)).toMatchObject({ created: 0, updated: 1, errors: 0 });
  expect(await sync(csv)).toMatchObject({ skipped: 1, updated: 0 });
  expect(await sync(csv.replace('North','South'), false)).toMatchObject({ skipped: 1, updated: 0 });
  const saved = await one('SELECT * FROM leads WHERE id=$1', [lead.id]);
  expect(saved).toMatchObject({ customFields: { ...ads, keep: true }, notes: 'Called', phone: '9811225591' });
  expect((await sync(csv.replace('5590','5592'))).created).toBe(1);
  expect((await one('SELECT "customFields" FROM leads WHERE phone=$1', ['+919811225592'])).customFields).toMatchObject(ads);
});

test('assignment filters and recent notes respect ownership and exclude system messages', async () => {
  const make = async (name, caller, demo) => (await api(admin,'post','leads',{
    contactName:'OwnerFilter '+name, phone:'981199000'+name, segment:'clinic',
    assignedCallingAgentId:caller, assignedDemoAgentId:demo,
  }).expect(201)).body.lead;
  const first = await make(1, a.id, d.id);
  const second = await make(2, b.id, null);
  const third = await make(3, null, null);
  const list = async (filter, token=admin) => (await api(token,'get','leads?search=OwnerFilter&'+filter).expect(200)).body.leads;
  const ids = async filter => (await list(filter)).map(l=>l.id).sort();
  expect(await ids('assignment=assigned')).toEqual([first.id,second.id].sort());
  expect(await ids('assignment=unassigned')).toEqual([third.id]);
  expect(await ids('assignment=demoUnassigned')).toEqual([second.id,third.id].sort());
  expect(await ids('assignment=demoAssigned&agent='+d.id)).toEqual([first.id]);
  expect(await ids('assignment=callingAssigned&agent='+b.id)).toEqual([second.id]);
  expect(await list('agent='+d.id,b.token)).toHaveLength(0);
  for (const note of ['Call tomorrow','Send quote'])
    await api(admin,'patch','leads/'+first.id+'/note',{note}).expect(200);
  await all(`INSERT INTO lead_activities ("leadId",type,note) VALUES ($1,'imported','Missing fields updated')`,[first.id]);
  expect((await list('agent='+d.id))[0].recentNotes.map(n=>n.note)).toEqual(['Send quote','Call tomorrow']);
});

test('ad filters use synced names across pages and respect agent visibility', async () => {
  const options = async token => (await api(token,'get','leads/workspace').expect(200)).body.adOptions;
  const name = 'Video & Poster + 20%';
  const setName = 'Pune / Dec';
  const filter = (key, value) => key + '=' + encodeURIComponent(value);
  const list = async (query, token = admin) =>
    (await api(token,'get','leads?size=1&'+query).expect(200)).body;
  expect((await options(admin)).some(r => r.adName === name)).toBe(false);
  const {importCsv} = require('../src/controllers/leadController');
  const csv = ['full_name,phone_number,ad_name,adset_name',
    'One,9876100201,'+name+','+setName,
    'Two,9876100202,'+name+','+setName,
    'Three,9876100203,'+name+',Other set'].join('\n');
  expect((await importCsv(csv,'filter-test',{role:'system'},'pharmacy',true)).created).toBe(3);
  expect((await options(admin)).filter(r => r.adName === name)).toHaveLength(2);
  const ad = filter('adName',name), group = filter('adSetName',setName);
  expect((await list(ad)).total).toBe(3);
  expect((await list(group)).total).toBe(2);
  expect((await list(ad+'&'+group)).total).toBe(2);
  expect((await list(ad+'&segment=clinic')).total).toBe(0);
  expect((await options(a.token)).some(r => r.adName === name)).toBe(false);
  expect((await list(ad,a.token)).total).toBe(0);
});

test('Meta permission warnings stay out of ad dropdowns and can be backfilled', async () => {
  const {importCsv} = require('../src/controllers/leadController');
  const warning = "You don't have enough permissions. Please refer to this help page: https://www.facebook.com/business/help/766393076839635";
  const sync = value => importCsv('full_name,phone_number,ad_name,adset_name\nWarningTest,9876100209,'+value+','+value,'warning-test',{role:'system'},'clinic',true);
  expect((await sync(warning)).created).toBe(1);
  const row = await one('SELECT * FROM leads WHERE "doctorName"=$1',['WarningTest']);
  expect(row.customFields.adName).toBeUndefined();
  await all(`UPDATE leads SET "customFields"="customFields" || $1::jsonb WHERE id=$2`,[JSON.stringify({adName:warning,adSetName:warning}),row.id]);
  expect(JSON.stringify((await api(admin,'get','leads/workspace')).body.adOptions)).not.toContain(warning);
  expect((await sync('Resolved ad')).updated).toBe(1);
  expect((await api(admin,'get','leads/'+row.id)).body.lead.customFields.adName).toBe('Resolved ad');
});

test('campaign choices refresh after sync and scope reused ad set and ad names', async () => {
  const { importCsv } = require('../src/controllers/leadController');
  const campaign = 'Winter + Summer & Co';
  const options = async token => (await api(token, 'get', 'leads/workspace').expect(200))
    .body.adOptions.filter(row => row.campaignName === campaign);
  const sync = csv => importCsv(csv, 'campaign-test', {role:'system'}, 'pharmacy', true);
  const csv = [
    'full_name,phone_number,campaign_name,adset_name,ad_name',
    'First,9876100301,Other campaign,Shared set,Shared ad',
    'Second,9876100302,,Shared set,Shared ad',
  ].join('\n');
  expect((await sync(csv)).created).toBe(2);
  expect(await options(admin)).toEqual([]);
  const extended = csv.replace('0302,,','0302,'+campaign+',') +
    '\nThird,9876100303,'+campaign+',New set,Other ad\nFourth,9876100304,Campaign only,,';
  expect(await sync(extended)).toMatchObject({updated:1, created:2, errors:0});
  expect(await options(admin)).toHaveLength(2);
  expect(await options(a.token)).toEqual([]);
  const query = 'leads?campaignName=' + encodeURIComponent(campaign);
  expect((await api(admin,'get',query).expect(200)).body.total).toBe(2);
  const group = query + '&adSetName=Shared%20set';
  expect((await api(admin,'get',group+'&adName=Shared%20ad').expect(200)).body.total).toBe(1);
  expect((await api(admin,'get',group+'&adName=Other%20ad').expect(200)).body.total).toBe(0);
  expect((await api(admin,'get','leads/workspace')).body.adOptions)
    .toContainEqual({segment:'pharmacy',campaignName:'Campaign only'});
});

test('lead views are private to the signed-in account and survive login', async () => {
  const read = async token => (await api(token,'get','auth/me').expect(200)).body.user.leadView;
  const save = (token, leadView) => api(token,'put','auth/me/lead-view',{leadView,userId:a.id});
  expect(await read(admin)).toBeNull();
  await save(admin,'table').expect(200);
  expect(await read(a.token)).toBeNull();
  await save(a.token,'list').expect(200);
  await save(d.token,'board').expect(200);
  await save(a.token,'invalid').expect(400);
  expect(await read(admin)).toBe('table');
  expect(await read(d.token)).toBe('board');
  const session = await request(app).post('/api/auth/login')
    .send({email:'test0@local.test',password:'localpass'}).expect(200);
  expect(session.body.user.leadView).toBe('list');
  await save(session.body.token,'board').expect(200);
  expect(await read(a.token)).toBe('board');
  await request(app).put('/api/auth/me/lead-view').send({leadView:'table'}).expect(401);
});

test('column choices are account-specific and independent of the view', async () => {
  const read = async token => (await api(token,'get','auth/me').expect(200)).body.user;
  const save = (token, leadColumns) => api(token,'put','auth/me/lead-columns',{leadColumns,userId:a.id});
  await save(admin,['contact','adName','actions']).expect(200);
  expect((await read(a.token)).leadColumns).toBeNull();
  await save(a.token,['phone','caller']).expect(200);
  await save(d.token,['demoStatus','specialist']).expect(200);
  await save(a.token,[]).expect(400);
  await save(a.token,['phone','phone']).expect(400);
  await save(a.token,[{}]).expect(400);
  const session = await request(app).post('/api/auth/login')
    .send({email:'test0@local.test',password:'localpass'}).expect(200);
  expect(session.body.user.leadColumns).toEqual(['phone','caller']);
  await api(a.token,'put','auth/me/lead-view',{leadView:'table'}).expect(200);
  expect((await read(a.token)).leadColumns).toEqual(['phone','caller']);
  expect((await read(admin)).leadColumns).toEqual(['contact','adName','actions']);
  expect((await read(d.token)).leadColumns).toEqual(['demoStatus','specialist']);
  await request(app).put('/api/auth/me/lead-columns').send({leadColumns:['id']}).expect(401);
});

test('rows per page defaults to 25 and persists only for the authenticated user', async () => {
  const read = async token => (await api(token,'get','auth/me').expect(200)).body.user.leadPageSize;
  const save = (token, leadPageSize) => api(token,'put','auth/me/lead-page-size',{leadPageSize,userId:b.id});
  expect(await read(a.token)).toBe(25);
  await save(a.token,50).expect(200);
  expect(await read(b.token)).toBe(25);
  await save(admin,100).expect(200);
  await save(d.token,10).expect(200);
  await save(a.token,55).expect(400);
  const session = await request(app).post('/api/auth/login')
    .send({email:'test0@local.test',password:'localpass'}).expect(200);
  expect(session.body.user.leadPageSize).toBe(50);
  expect(await read(admin)).toBe(100);
  expect(await read(d.token)).toBe(10);
  await save(session.body.token,25).expect(200);
  expect(await read(a.token)).toBe(25);
  await request(app).put('/api/auth/me/lead-page-size').send({leadPageSize:50}).expect(401);
});

test('column widths persist by account, independently of column selection and order', async () => {
  const read = async token => (await api(token,'get','auth/me').expect(200)).body.user.leadWidths;
  const save = (token, leadWidths) => api(token,'put','auth/me/lead-widths',{leadWidths,userId:b.id});
  expect(await read(a.token)).toEqual({});
  await save(a.token,{ads:280,contact:198}).expect(200);
  await save(admin,{ads:330}).expect(200);
  await api(a.token,'put','auth/me/lead-columns',{leadColumns:['contact','notes']}).expect(200);
  for (const bad of [[],null,{contact:79},{ads:801},{ads:'200'},{ads:150.5}])
    await save(a.token,bad).expect(400);
  const session = await request(app).post('/api/auth/login')
    .send({email:'test0@local.test',password:'localpass'}).expect(200);
  expect(session.body.user.leadWidths).toEqual({ads:280,contact:198});
  expect(await read(b.token)).toEqual({});
  expect(await read(admin)).toEqual({ads:330});
  await save(a.token,{}).expect(200);
  expect(await read(a.token)).toEqual({});
  await request(app).put('/api/auth/me/lead-widths').send({leadWidths:{ads:150}}).expect(401);
});

test('newest lead is always first, whatever its source or follow-up', async () => {
  const make = async (n, extra = {}) => (await api(admin,'post','leads',{
    contactName:'SortCheck '+n, phone:'982211000'+n, segment:'pharmacy', assignedCallingAgentId:b.id, ...extra,
  }).expect(201)).body.lead.id;
  const due = await make(1), website = await make(2, {segment:'website'}), later = await make(3), plain = await make(4);
  const age = (id, minutes) => all(`UPDATE leads SET "createdAt"=now()-$2*interval '1 minute' WHERE id=$1`,[id,minutes]);
  await age(due,40); await age(website,30); await age(later,20); await age(plain,10);
  await api(b.token,'patch','leads/'+due+'/follow',{dueAt:'2034-01-01T10:00'}).expect(200);
  await api(b.token,'patch','leads/'+later+'/follow',{dueAt:'2034-01-02T10:00'}).expect(200);
  for (const token of [admin,b.token]) {
    const ids = async (query='') =>
      (await api(token,'get','leads?search=SortCheck'+query).expect(200)).body.leads.map(l=>l.id);
    expect(await ids()).toEqual([plain,later,website,due]);
    expect(await ids('&sort=newest')).toEqual([plain,later,website,due]);
    expect(await ids('&sort=oldest')).toEqual([due,website,later,plain]);
    expect(await ids('&sort=followUp')).toEqual([due,later,plain,website]);
    expect([...await ids('&size=2'),...await ids('&size=2&page=2')]).toEqual([plain,later,website,due]);
    for (const bad of ['invalid','constructor'])
      await api(token,'get','leads?sort='+bad).expect(400);
  }
});

test('a repeat enquiry returns to the top, an imported old booking does not', async () => {
  const make = async (n, segment='pharmacy') => (await api(admin,'post','leads',{
    contactName:'RepeatCheck '+n, phone:'982211100'+n, segment, assignedCallingAgentId:b.id,
  }).expect(201)).body.lead.id;
  const ids = async (query='') =>
    (await api(admin,'get','leads?search=RepeatCheck'+query).expect(200)).body.leads.map(l=>l.id);
  const [first,two,three] = [await make(1),await make(2),await make(3,'website')];
  await all(`UPDATE leads SET "createdAt"=now()-interval '90 days' WHERE id=$1`,[first]);
  await all(`UPDATE leads SET "createdAt"=now()-interval '80 days' WHERE id=$1`,[two]);
  await all(`UPDATE leads SET "createdAt"=now()-interval '70 days' WHERE id=$1`,[three]);
  expect(await ids()).toEqual([three,two,first]);
  expect(await ids('&queue=createdToday')).toEqual([]);
  await api(admin,'post','leads',{contactName:'RepeatCheck 1',phone:'9822111001',segment:'pharmacy'}).expect(200);
  expect(await ids()).toEqual([first,three,two]);
  expect(await ids('&queue=createdToday')).toEqual([first]);
  const send = bookings => request(app).post('/api/integrations/website-export')
    .set('Authorization','Bearer '+admin).type('text').send(JSON.stringify({bookings})).expect(200);
  const visit = {fullName:'RepeatCheck 2',phone:'9822111002',startsAt:'2034-02-01T10:00:00Z',status:'PENDING'};
  const ago = days => new Date(Date.now()-days*86400000).toISOString();
  await send([{...visit,id:'sort-old',createdAt:ago(75)}]);
  expect(await ids()).toEqual([first,three,two]);
  await send([{...visit,id:'sort-new',createdAt:new Date().toISOString()}]);
  expect(await ids()).toEqual([two,first,three]);
});

test('a second Meta form lifts the lead once, edited and older sheet rows do not', async () => {
  const {importCsv} = require('../src/controllers/leadController');
  const row = (created,name='MetaRepeat',phone='9822112001') => [name,phone,'clinic_owner',created].join(',');
  const sync = (...rows) => importCsv(['full_name,phone_number,which_best_describes_you?,created_time',...rows].join('\n'),
    'meta-repeat',{role:'system'},'clinic',true);
  const at = hours => new Date(Date.now()-hours*3600000).toISOString().replace('Z','+00:00');
  const first = row(at(100));
  expect((await sync(first)).created).toBe(1);
  const lead = await one('SELECT id,priority,segment FROM leads WHERE phone=$1',['9822112001']);
  await all(`UPDATE leads SET "createdAt"=now()-interval '99 hours' WHERE id=$1`,[lead.id]);
  const seen = async () => (await api(admin,'get','leads?search=MetaRepeat').expect(200)).body.leads[0];
  const before = (await seen()).arrivedAt;
  await sync(first, row(at(100),'MetaRepeat edited'), row(at(300)), row('12/20/2026 10:00'), row(at(-5)));
  expect((await seen()).arrivedAt).toBe(before);
  const second = at(1);
  expect(await sync(first,row(second))).toMatchObject({created:0,updated:1,errors:0});
  expect(Date.parse((await seen()).arrivedAt)).toBe(Date.parse(second));
  await sync(first,row(second));
  await importCsv(['full_name,phone_number,which_best_describes_you?,created_time',row(second)].join('\n'),'another-tab',{role:'system'},'clinic');
  expect(await all("SELECT id FROM lead_activities WHERE type='repeat_enquiry' AND \"leadId\"=$1",[lead.id])).toHaveLength(1);
  expect(await one('SELECT id,priority,segment FROM leads WHERE phone=$1',['9822112001'])).toEqual(lead);
});

test('today, yesterday and last 7 days follow IST midnight and match their counts for every role', async () => {
  const make = async (n, sql) => {
    const { id } = (await api(admin,'post','leads',{
      contactName:'DayCheck '+n, phone:'982211300'+n, segment:'laboratory', assignedCallingAgentId:b.id,
    }).expect(201)).body.lead;
    await all(`UPDATE leads SET "createdAt"=(date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata')${sql}) AT TIME ZONE 'Asia/Kolkata' WHERE id=$1`,[id]);
    return id;
  };
  const today = await make(1,''), late = await make(2,"-interval '1 second'"), early = await make(3,"-interval '1 day'"),
    before = await make(4,"-interval '1 day 1 second'"), sixth = await make(5,"-interval '6 days'");
  await make(6,"-interval '6 days 1 second'");
  for (const token of [admin,b.token]) {
    const ids = async queue => (await api(token,'get','leads?search=DayCheck&queue='+queue).expect(200)).body.leads.map(l=>l.id);
    expect(await ids('createdToday')).toEqual([today]);
    expect(await ids('createdYesterday')).toEqual([late,early]);
    expect(await ids('createdWeek')).toEqual([today,late,early,before,sixth]);
    const ws = (await api(token,'get','leads/workspace').expect(200)).body;
    for (const queue of ['createdToday','createdYesterday','createdWeek']) {
      const total = async filter => (await api(token,'get','leads?queue='+queue+filter).expect(200)).body.total;
      expect(ws.queues[queue]).toBe(await total(''));
      expect(ws.segments.find(s=>s.key==='laboratory')[queue]).toBe(await total('&segment=laboratory'));
    }
  }
});
