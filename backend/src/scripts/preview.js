require('dotenv').config();
const { sequelize } = require('../config/database');
const { User } = require('../models');
const { tx, one, keys } = require('../crm');
const { ingest, follow, schedule, outcome } = require('../workflow');
async function preview() {
  if (
    process.env.NODE_ENV !== 'development' ||
    process.env.DATABASE_URL ||
    process.env.DB_NAME !== 'medkit_leadms' ||
    process.env.DB_HOST !== 'localhost' ||
    process.env.DB_PORT !== '5433'
  )
    throw Error('Local preview only');
  const admin = await User.findOne({
    where: { email: process.env.ADMIN_EMAIL },
  });
  const agents = [];
  for (const [name, role, segments] of [
    ['Caller 1', 'calling_agent', ['website', 'clinic', 'pharmacy']],
    [
      'Caller 2',
      'calling_agent',
      ['website', 'pharmacy', 'laboratory', 'radiology'],
    ],
    ['Demo 1', 'demo_agent', []],
    ['Demo 2', 'demo_agent', []],
  ]) {
    const email = name.toLowerCase().replace(' ', '') + '@local.test';
    const [agent] = await User.findOrCreate({
      where: { email },
      defaults: {
        name: 'Sample · ' + name,
        password: process.env.ADMIN_PASSWORD,
        role,
        segments,
        autoAssign: true,
      },
    });
    agents.push(agent);
  }
  if (Number((await one('SELECT count(*) n FROM leads')).n)) return;
  const later = (m) => new Date(Date.now() + m * 60000).toISOString();
  for (let i = 0; i < 12; i++)
    await tx(async (t) => {
      const segment = [
          'website',
          'clinic',
          'hospital',
          'pharmacy',
          'laboratory',
          'radiology',
        ][i % 6],
        b = {
          segment,
          contactName:
            'Sample · ' +
            [
              'Anita',
              'Vivek',
              'Meera',
              'Rohit',
              'Kavya',
              'Zoya',
              'Dev',
              'Mira',
              'Anil',
              'Sara',
              'Nisha',
              'Ali',
            ][i],
          businessName: [
            'Willow Care',
            'River Clinic',
            'North Hospital',
            'Lotus Pharmacy',
            'Prism Lab',
            'Vista Imaging',
          ][i % 6],
          phone: '00000000' + String(i).padStart(2, '0'),
          tags: ['sample'],
          source: 'Local preview',
          city: ['Delhi', 'Kolkata', 'Pune', 'Chennai'][i % 4],
          assignedCallingAgentId: 'auto',
          priority: i % 6 === 0 ? 'hot' : 'warm',
        };
      if (segment === 'website') {
        b.customFields = {
          startsAt: later(i * 30 + 60),
          bookingSource: i ? 'popup' : 'booking_page',
          utm: { utm_campaign: 'sample' },
        };
        b.source = 'website:sample';
      }
      const { lead: l } = await ingest(t, b, admin);
      const caller = agents.find((x) => x.id === l.assignedCallingAgentId);
      if (i === 2 || i === 4)
        await schedule(t, l, caller, {
          scheduledAt: b.customFields?.startsAt || later(i === 2 ? -60 : 1500),
          demoAgentId: 'auto',
        });
      if ([1, 3, 5, 7, 9].includes(i))
        await outcome(t, l, caller, {
          pipeline: 'calling',
          callStatus:
            i === 7
              ? 'Converted / Won'
              : i === 5
                ? 'Not Interested'
                : i === 3
                  ? 'Callback Requested'
                  : 'Interested',
          note: 'Sample conversation',
          lostReason: 'Budget',
          dueAt: i === 3 ? later(45) : undefined,
        });
      if (i === 1)
        await follow(t, l, caller, {
          dueAt: later(i === 1 ? -20 : 45),
          type: i === 1 ? 'call' : 'whatsapp',
        });
      if (i === 0)
        await sequelize.query(
          'UPDATE leads SET "bookedAt"=now()-interval \'25 minutes\' WHERE id=$1',
          { bind: [l.id], transaction: t },
        );
    });
}
preview()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
