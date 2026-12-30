const { validAdName } = require('./utils/adFields');
const {
  one,
  all,
  tx,
  log,
  check,
  pick,
  access,
  agentKey,
  stamp,
  config,
} = require('./crm');
const { arrivedAt } = require('./queries');
const contact = [
  'doctorName',
  'clinicName',
  'phone',
  'alternatePhone',
  'email',
  'city',
  'state',
  'address',
  'customFields',
  'tags',
  'priority',
  'source',
  'needForClinic',
  'specialization',
];
function clean(b) {
  const data = {
    ...b,
    doctorName: b.contactName ?? b.doctorName,
    clinicName: b.businessName ?? b.clinicName,
  };
  if (data.doctorName !== undefined)
    check(
      typeof data.doctorName === 'string' && data.doctorName.trim(),
      'Contact name required',
    );
  if (data.customFields !== undefined)
    check(
      data.customFields &&
        typeof data.customFields === 'object' &&
        !Array.isArray(data.customFields),
    );
  if (data.tags !== undefined)
    check(
      Array.isArray(data.tags) && data.tags.every((v) => typeof v === 'string'),
    );
  if (data.priority) check(['hot', 'warm', 'cold'].includes(data.priority));
  return Object.fromEntries(
    contact
      .filter((k) => data[k] !== undefined)
      .map((k) => [
        k,
        k === 'customFields' ? JSON.stringify(data[k]) : data[k],
      ]),
  );
}
// Only pass column names selected by the service, never raw request keys.
async function write(t, id, fields) {
  const columns = Object.keys(fields).map((k) => '"' + k + '"'),
    v = Object.values(fields);
  const sql = id
    ? 'UPDATE leads SET ' +
      columns.map((k, i) => k + '=$' + (i + 1)).join(',') +
      ',"updatedAt"=now() WHERE id=$' +
      (v.length + 1)
    : 'INSERT INTO leads (' +
      columns.join(',') +
      (fields.createdAt ? '' : ',"createdAt"') +
      ',"updatedAt") VALUES (' +
      v.map((_, i) => '$' + (i + 1)).join(',') +
      (fields.createdAt ? '' : ',now()') +
      ',now())';
  return one(sql + ' RETURNING *', id ? [...v, id] : v, t);
}
async function locked(t, id, user) {
  check(/^\d+$/.test(id));
  const l = await one('SELECT * FROM leads WHERE id=$1 FOR UPDATE', [id], t);
  check(
    l &&
      access(user, l.segment) &&
      (user.role === 'admin' ||
        l[agentKey(user.role.split('_')[0])] === user.id),
    'Lead unavailable',
    404,
  );
  return l;
}
async function phone(t, raw) {
  const { n } = await one('SELECT lead_phone_normalized($1) AS n', [raw], t);
  check(n, 'Valid phone required');
  await all('SELECT pg_advisory_xact_lock(hashtext($1))', [n], t);
  return n;
}
async function applyDemoTime(t,l,user,value) {
  const when = require('./utils/schedule').normalizeDemoTime(value);
  if (/^\d{4}-\d\d-\d\d$/.test(when)) {
    await write(t,l.id,{demoTime:when,demoDate:when});
  } else if (/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(when)) {
    // Historic form responses are context, not new pending appointments.
    if (Date.parse(stamp(when)) < Date.now()) {
      await write(t,l.id,{demoTime:when,demoDate:when.slice(0,10)});
      return;
    }
    await schedule(t,l,user,{scheduledAt:when,demoAgentId:l.assignedDemoAgentId},true);
  } else await write(t,l.id,{demoTime:value});
}
function missingAds(fields, ads) {
  return Object.fromEntries(
    Object.entries(ads || {}).filter(([key]) => !validAdName(fields?.[key])),
  );
}

// A sheet row for a known phone is a repeat enquiry only when Meta dates the form after
// the lead last came in. Edited rows, overlapping tabs and re-imports must not count.
async function repeatFromSheet(t, l, user, sent) {
  if (!/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:?\d\d)$/.test(sent || '')) return false;
  const time = Date.parse(sent);
  if (!Number.isFinite(time) || time > Date.now()) return false;
  const last = await one(`SELECT ${arrivedAt} AS at FROM leads l WHERE l.id=$1`, [l.id], t);
  if (time <= +new Date(last.at)) return false;
  await log(t, l.id, user, 'repeat_enquiry', 'Repeat enquiry via sheet', null, null,
    { at: new Date(time).toISOString() });
  return true;
}

async function ingest(t, b, user, kind = 'manual', booking = null) {
  const settings = await config(),
    segment = ['hospital', 'clinic & hospital', 'clinic and hospital'].includes(
      b.segment,
    )
      ? 'clinic'
      : b.segment || 'clinic';
  if (segment === 'clinic') {
    b = {
      ...b,
      customFields: {
        ...(b.specialization ? { specialization: b.specialization } : {}),
        ...b.customFields,
        facilityType:
          b.segment === 'hospital'
            ? 'hospital'
            : b.customFields?.facilityType || 'clinic',
      },
    };
    check(
      ['clinic', 'hospital'].includes(b.customFields.facilityType),
      'Invalid facility type',
    );
  }
  check(
    settings.segments.some((x) => x.key === segment && x.enabled),
    'Invalid or disabled segment',
  );
  const n = booking && !b.phone ? null : await phone(t, b.phone);
  let existing;
  if (booking) {
    await all(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      ['booking:' + booking.id],
      t,
    );
    existing = await one(
      'SELECT l.* FROM leads l JOIN demos d ON d."leadId"=l.id WHERE d."externalId"=$1 FOR UPDATE OF l',
      [String(booking.id)],
      t,
    );
  }
  if (booking && existing && n && n !== existing.phoneNormalized) {
    const other = await one('SELECT id FROM leads WHERE "phoneNormalized"=$1 AND id<>$2',[n,existing.id],t);
    check(!other,'Booking phone belongs to another lead',409);
  }
  // A sheet must not change the destination or heat of an unrelated existing lead.
  const conflict = row => kind === 'sheet' &&
    (row.segment !== segment || (segment === 'clinic' &&
      (row.customFields?.facilityType || 'clinic') !== b.customFields.facilityType));
  if (kind === 'sheet') {
    // An exact sheet link survives phone edits and duplicate phone numbers.
    const known = b.linkedLeadId
      ? await one('SELECT * FROM leads WHERE id=$1 FOR UPDATE', [b.linkedLeadId], t)
      : await one(
          'SELECT * FROM leads WHERE "phoneNormalized"=$1 ORDER BY id LIMIT 1 FOR UPDATE',
          [n],
          t,
        );
    if (b.linkedLeadId && !known) return { skipped: true };
    if (b.adsOnly) {
      const patch = missingAds(known.customFields, b.sheetAds);
      if (!Object.keys(patch).length) return { skipped: true };
      await write(t, known.id, {
        customFields: JSON.stringify({ ...known.customFields, ...patch }),
      });
      await log(t, known.id, user, 'imported', 'Added missing ad details');
      return { lead: known, duplicate: true };
    }
    if (known) {
      const again = await repeatFromSheet(t, known, user, b.customFields?.metaCreatedAt);
      // Raw Meta exports can clarify the default subtype of a copied sheet row.
      const enrichMeta = segment === 'clinic' && known.segment === segment &&
        known.source === 'google_sheet' && known.sheet_row_id && b.customFields?.metaRole &&
        !known.customFields?.metaRole && known.doctorName.trim() === b.doctorName.trim();
      if (conflict(known) && !enrichMeta) return {conflict:true};
      await all('INSERT INTO sheet_rows(key,"leadId") VALUES($1,$2) ON CONFLICT DO NOTHING',
        [b.sheet_row_id,known.id],t);
      const fill = Object.fromEntries(
        Object.entries(clean(b)).filter(([k, v]) => v && !known[k]),
      );
      if (enrichMeta) {
        fill.customFields = JSON.stringify({...b.customFields, ...known.customFields,
          metaRole: b.customFields.metaRole, metaCreatedAt: b.customFields.metaCreatedAt,
          facilityType: b.customFields.facilityType,
          metaPlatform: known.customFields?.metaPlatform || b.customFields.metaPlatform});
      } else if (known.sheet_row_id && known.source === 'google_sheet' &&
          b.customFields?.metaPlatform && !known.customFields?.metaPlatform) {
        fill.customFields = JSON.stringify({...known.customFields, metaPlatform: b.customFields.metaPlatform});
      }
      const ads = missingAds(known.customFields, b.sheetAds);
      if (Object.keys(ads).length) {
        const fields = fill.customFields ? JSON.parse(fill.customFields) : known.customFields;
        fill.customFields = JSON.stringify({ ...fields, ...ads });
      }
      const addTime = known.sheet_row_id && b.demoTime && (!known.demoTime ||
        (known.demoTime.length===10 && b.demoTime.startsWith(known.demoTime+'T')));
      if (addTime) await applyDemoTime(t,known,user,b.demoTime);
      if (Object.keys(fill).length) {
        await write(t, known.id, fill);
        await log(t, known.id, user, 'imported', 'Missing fields updated');
      }
      return {
        lead: known,
        skipped: !again && !addTime && !Object.keys(fill).length,
        duplicate: true,
      };
    }
  }
  const repeat = !!existing;
  if (kind !== 'sheet' && !existing)
    existing = await one(
      'SELECT * FROM leads WHERE "phoneNormalized"=$1 ORDER BY id LIMIT 1 FOR UPDATE',
      [n],
      t,
    );
  let l;
  if (existing && !booking) {
    l = await write(t, existing.id, { priority: 'hot' });
    await log(t, l.id, user, 'repeat_enquiry', 'Repeat enquiry via ' + kind);
  } else {
    check(b.contactName || b.doctorName, 'Contact name required');
    const data = { ...clean(b), segment };
    if (b.specialization && !data.customFields)
      data.customFields = JSON.stringify({ specialization: b.specialization });
    if (booking) {
      Object.assign(data, {
        ...(!existing && booking.createdAt
          ? { createdAt: booking.createdAt }
          : {}),
        externalSource: 'medkit_website',
        externalId: String(booking.id),
        priority: 'hot',
        bookedAt: booking.createdAt || new Date(),
        stage: 'demo',
        customFields: JSON.stringify({
          ...existing?.customFields,
          ...b.customFields,
        }),
      });
      if (existing) {
        for (const k of ['doctorName', 'clinicName', 'email', 'phone'])
          if (existing[k] && !data[k]) delete data[k];
        if (!repeat) {
          data.callStatusId = (
            await one(
              "SELECT id FROM lead_statuses WHERE code='Pending' AND pipeline='calling'",
              [],
              t,
            )
          ).id;
          data.firstCalledAt = null;
          data.wonAt = null;
          data.lostAt = null;
          data.lostReason = null;
        } else {
          delete data.stage;
          delete data.priority;
        }
        if (
          !repeat &&
          existing.bookedAt &&
          new Date(existing.bookedAt) > new Date(booking.createdAt)
        )
          return { lead: existing, repeat: true, duplicate: true };
        if (repeat && existing.externalId !== String(booking.id))
          return { lead: existing, repeat, duplicate: true };
      }
    }
    for (const p of ['calling', 'demo']) {
      const k = agentKey(p);
      const requested =
        existing?.[k] || b[k] || (booking || kind === 'sheet' ? 'auto' : null);
      try {
        data[k] = await pick(t, segment, p, requested, settings);
      } catch (e) {
        if (!existing || e.status !== 400) throw e;
        data[k] = await pick(t, segment, p, 'auto', settings);
      }
    }
    if (!booking)
      data.stage = data.assignedDemoAgentId
        ? 'demo'
        : data.assignedCallingAgentId
          ? 'calling'
          : 'new';
    if (kind === 'sheet') data.sheet_row_id = b.sheet_row_id;
    l = await write(t, existing?.id, data);
    if (existing && l.callStatusId !== existing.callStatusId)
      await log(
        t,
        l.id,
        user,
        'status_changed',
        'New booking',
        existing.callStatus,
        l.callStatus,
        { pipeline: 'calling' },
      );
    if (existing)
      for (const p of ['calling', 'demo']) {
        const k = agentKey(p);
        if (existing[k] !== l[k]) {
          if (existing[k])
            await all(
              'UPDATE follow_ups SET "assignedToId"=$1 WHERE "leadId"=$2 AND "assignedToId"=$3 AND status=\'pending\'',
              [l[k], l.id, existing[k]],
              t,
            );
          await log(t, l.id, user, 'assigned', p, existing[k], l[k]);
        }
      }
    if (!existing)
      await log(
        t,
        l.id,
        user,
        kind === 'sheet' ? 'imported' : 'created',
        b.notes,
        null,
        segment,
      );
    if (existing && existing.segment !== segment)
      await log(
        t,
        l.id,
        user,
        'segment_changed',
        null,
        existing.segment,
        segment,
      );
    if (existing && !repeat)
      await log(t, l.id, user, 'repeat_enquiry', 'New website booking');
    if (!booking && b.customFields?.startsAt && segment === 'website')
      await schedule(
        t,
        l,
        user,
        {
          scheduledAt: b.customFields.startsAt,
          demoAgentId: l.assignedDemoAgentId,
        },
        true,
      );
    if (!booking && b.demoTime) await applyDemoTime(t,l,user,b.demoTime);

  }
  if (!existing)
    for (const p of ['calling', 'demo']) {
      if (l[agentKey(p)])
        await log(t, l.id, user, 'assigned', p, null, l[agentKey(p)]);
    }
  if (kind === 'sheet')
    await all(
      'INSERT INTO sheet_rows(key,"leadId") VALUES($1,$2) ON CONFLICT DO NOTHING',
      [b.sheet_row_id, l.id],
      t,
    );
  return { lead: l, duplicate: !!existing, repeat };
}
async function assign(t, l, user, p, id, move) {
  check(
    user.role === 'admin' && ['calling', 'demo'].includes(p),
    'Forbidden',
    403,
  );
  const key = agentKey(p),
    next = await pick(t, l.segment, p, id, await config());
  check(id !== 'auto' || next, 'No eligible agent');
  if (l[key] === next) return l;
  if (move && l[key])
    await all(
      'UPDATE follow_ups SET "assignedToId"=$1 WHERE "leadId"=$2 AND status=\'pending\' AND "assignedToId"=$3',
      [next, l.id, l[key]],
      t,
    );
  if (p === 'demo')
    await all(
      `UPDATE demos SET "demoAgentId"=$1 WHERE "leadId"=$2 AND "scheduledAt">now() AND "statusId" IN (SELECT id FROM lead_statuses WHERE code IN ('Demo Scheduled','Rescheduled','Not Started'))`,
      [next, l.id],
      t,
    );
  await log(t, l.id, user, 'assigned', p, l[key], next, { move });
  const change = { [key]: next };
  if (next && (l.stage === 'new' || (p === 'demo' && l.stage === 'calling')))
    change.stage = p;
  return write(t, l.id, change);
}
async function follow(t, l, user, b, owner) {
  const due = stamp(b.dueAt),
    type = b.type || 'call';
  check(['call', 'whatsapp', 'email', 'demo', 'visit'].includes(type));
  const id =
    owner ||
    (user.role === 'admin'
      ? l.assignedCallingAgentId || l.assignedDemoAgentId || user.id
      : user.id);
  const row = await one(
    'INSERT INTO follow_ups ("leadId","assignedToId",type,"dueAt","createdById") VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [l.id, id, type, due, user.id],
    t,
  );
  await log(t, l.id, user, 'follow_up_scheduled', b.note, null, due, {
    type,
    assignedToId: id,
  });
  return row;
}
async function schedule(t, l, user, b, allowEmpty = false) {
  const date = stamp(b.scheduledAt);
  if (user.role === 'calling_agent' && l.assignedDemoAgentId) {
    check(
      !b.demoAgentId || Number(b.demoAgentId) === l.assignedDemoAgentId,
      'Only admin can change an existing demo agent',
      403,
    );
  }
  const agent = await pick(
    t,
    l.segment,
    'demo',
    user.role === 'demo_agent'
      ? user.id
      : b.demoAgentId || l.assignedDemoAgentId || 'auto',
    await config(),
  );
  check(agent || allowEmpty, 'No eligible demo agent');
  check(
    !b.meetingLink || /^https?:\/\//i.test(b.meetingLink),
    'Invalid meeting URL',
  );
  check(['online', 'phone', 'in_person'].includes(b.mode || 'online'));
  let old;
  if (b.demoId) {
    old = await one(
      'SELECT * FROM demos WHERE id=$1 AND "leadId"=$2 FOR UPDATE',
      [b.demoId, l.id],
      t,
    );
    check(old && (user.role !== 'demo_agent' || old.demoAgentId === user.id));
    await all(
      `UPDATE demos SET "statusId"=(SELECT id FROM lead_statuses WHERE pipeline='demo' AND code='Rescheduled'),"updatedAt"=now() WHERE id=$1`,
      [old.id],
      t,
    );
  }
  const s = await one(
    "SELECT * FROM lead_statuses WHERE pipeline='demo' AND code='Demo Scheduled'",
    [],
    t,
  );
  if (!allowEmpty) {
    const rules = old
      ? [
          s,
          await one(
            "SELECT * FROM lead_statuses WHERE pipeline='demo' AND code='Rescheduled'",
            [],
            t,
          ),
        ]
      : [s];
    check(
      !rules.some((x) => x.requiresNote) || b.note?.trim(),
      'Note required',
    );
    check(
      !rules.some((x) => x.requiresFollowUp) || b.dueAt,
      'Follow-up date required',
    );
    if (b.dueAt) await follow(t, l, user, b);
  }
  if (l.assignedDemoAgentId !== agent)
    await log(t, l.id, user, 'assigned', 'demo', l.assignedDemoAgentId, agent);
  const d = await one(
    'INSERT INTO demos ("leadId","demoAgentId","scheduledAt",mode,"meetingLink",address,"statusId","rescheduleCount","durationMin") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',
    [
      l.id,
      agent,
      date,
      b.mode || 'online',
      b.meetingLink || null,
      b.address || null,
      s.id,
      old ? old.rescheduleCount + 1 : 0,
      Math.min(480, Math.max(5, Number(b.durationMin) || 30)),
    ],
    t,
  );
  const dayIST = new Date(Date.parse(date) + 19800000)
    .toISOString()
    .slice(0, 16);
  await write(t, l.id, {
    assignedDemoAgentId: agent,
    stage: 'demo',
    wonAt: null,
    lostAt: null,
    lostReason: null,
    demoStatusId: s.id,
    demoTime: dayIST,
    demoDate: dayIST.slice(0, 10),
  });
  await log(
    t,
    l.id,
    user,
    old ? 'demo_rescheduled' : 'demo_scheduled',
    b.note,
    old?.scheduledAt?.toISOString(),
    date,
    { demoId: d.id, agent },
  );
  if (l.demoStatusId !== s.id)
    await log(t, l.id, user, 'status_changed', b.note, l.demoStatus, s.name, {
      pipeline: 'demo',
    });
  if (!allowEmpty) {
    t.afterCommit(() => require('./bookingEvents').publish([l.assignedCallingAgentId, agent]));
  }
  return d;
}
async function outcome(t, l, user, b) {
  const p = b.pipeline || (b.demoStatus ? 'demo' : 'calling');
  check(
    ['calling', 'demo'].includes(p) &&
      (user.role === 'admin' || user.role === p + '_agent'),
    'Forbidden',
    403,
  );
  const col = p === 'calling' ? 'callStatus' : 'demoStatus';
  const s = await one(
    'SELECT * FROM lead_statuses WHERE pipeline=$1 AND "isActive" AND (segment IS NULL OR segment=$2) AND (CASE WHEN $3::int IS NULL THEN name=$4 ELSE id=$3 END)',
    [p, l.segment, b.statusId || null, b[col]],
    t,
  );
  check(s, 'Status unavailable');
  const note = (b.note ?? b.notes ?? b.demoNotes ?? '').trim();
  check(!s.requiresNote || note, 'Note required');
  check(!s.requiresFollowUp || b.dueAt, 'Follow-up date required');
  check(s.outcome !== 'lost' || b.lostReason?.trim(), 'Lost reason required');
  const booking = s.code === 'Demo Scheduled';
  if (booking) {
    check(b.scheduledAt, 'Choose a demo date and time');
    if (p === 'demo') return schedule(t, l, user, { ...b, demoId: undefined });
  }
  const fields = { [col + 'Id']: s.id };
  if (p === 'demo' && !b.demoId) {
    const last = await one(
      'SELECT id FROM demos WHERE "leadId"=$1 ORDER BY id DESC LIMIT 1',
      [l.id],
      t,
    );
    b.demoId = last?.id;
  }
  check(
    s.code !== 'Rescheduled' || p !== 'demo',
    'Use Reschedule and choose a new date',
  );
  if (p === 'calling') {
    if (!l.firstCalledAt) fields.firstCalledAt = new Date();
    if (l.stage === 'new') fields.stage = 'calling';
    await log(t, l.id, user, 'call_logged', note, l[col], s.name, {
      code: s.code,
      agent: l.assignedCallingAgentId,
    });
  } else if (b.demoId) {
    const d = await one(
      'UPDATE demos SET "statusId"=$1,"outcomeNote"=$2,"updatedAt"=now() WHERE id=$3 AND "leadId"=$4 AND ($5::int IS NULL OR "demoAgentId"=$5) RETURNING id',
      [s.id, note, b.demoId, l.id, user.role === 'demo_agent' ? user.id : null],
      t,
    );
    check(d, 'Demo unavailable');
    await log(
      t,
      l.id,
      user,
      s.code === 'Demo Completed' ? 'demo_done' : 'demo_outcome',
      note,
      null,
      s.name,
      { demoId: d.id, code: s.code },
    );
  }
  if (note) fields[p === 'calling' ? 'notes' : 'demoNotes'] = note;
  if (s.id !== l[col + 'Id'])
    await log(t, l.id, user, 'status_changed', note, l[col], s.name, {
      pipeline: p,
      code: s.code,
    });
  if (s.outcome !== 'open' || l.lostAt || l.wonAt) {
    Object.assign(fields, {
      wonAt: s.outcome === 'won' ? new Date() : null,
      lostAt: s.outcome === 'lost' ? new Date() : null,
      lostReason: s.outcome === 'lost' ? b.lostReason : null,
      stage: s.outcome === 'open' ? p : 'completed',
    });
    if (s.outcome !== 'open')
      await log(t, l.id, user, s.outcome, b.lostReason || note);
  }
  if (booking) {
    // Commit the call, demo and any follow-up together or roll them all back.
    const updated = await write(t, l.id, fields);
    await schedule(t, updated, user, { ...b, demoId: undefined, note });
    return locked(t, l.id, user);
  }
  if (b.dueAt) await follow(t, l, user, b);
  return write(t, l.id, fields);
}
async function missed() {
  return tx(async (t) =>
    all(
      `WITH late AS (UPDATE follow_ups SET status='missed' WHERE status='pending' AND "dueAt"<now()-interval '2 hours' RETURNING *)
 INSERT INTO lead_activities ("leadId",type,meta) SELECT "leadId",'follow_up_missed',jsonb_build_object('id',id,'agent',"assignedToId") FROM late RETURNING id`,
      [],
      t,
    ),
  );
}
module.exports = {
  ingest,
  write,
  clean,
  locked,
  assign,
  follow,
  schedule,
  outcome,
  missed,
  phone,
};
