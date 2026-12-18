const { validAdName } = require('./adFields');
const { parse } = require('csv-parse/sync');
const { check } = require('../crm');
const { normalizeDemoTime } = require('./schedule');

const key = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]/gu, '');
const aliases = {
  name: [
    'full name',
    'pharmacist name',
    'pharmacist full name',
    'name of pharmacist',
    'contact name',
    'owner name',
    'contact person',
    'doctor name',
    'doctor',
    'customer name',
    'your name',
    'name',
    'pharmacist',
    'नाम',
  ],
  mobile: [
    'phone number',
    'mobile number',
    'mobile no',
    'phone no',
    'contact number',
    'contact no',
    'mob no',
    'phone',
    'mobile',
    'mob',
    'whatsapp number',
    'whatsapp no',
    'contact',
    'मोबाइल नंबर',
  ],
  business: [
    'pharmacy name',
    'medical store name',
    'shop name',
    'store name',
    'business name',
    'clinic name',
    'clinic',
    'hospital name',
    'hospital',
    'lab name',
    'laboratory name',
    'radiology name',
  ],
  address: [
    'address',
    'full address',
    'pharmacy address',
    'shop address',
    'business address',
    'clinic address',
    'hospital address',
    'street address',
    'street',
    'location',
    'पता',
  ],
  date: [
    'demo date',
    'date of demo',
    'preferred demo date',
    'demo booking date',
    'demo scheduled date',
    'schedule demo date',
    'demo date and time',
    'demo datetime',
    'demo schedule',
    'डेमो तारीख',
  ],
  time: [
    'demo time',
    'preferred demo time',
    'time of demo',
    'demo slot',
    'time slot',
    'time',
    'डेमो समय',
  ],
  city: ['city', 'town'],
  segment: ['segment'],
  adName: ['ad_name'],
  campaignName: ['campaign_name'],
  adSetName: ['adset_name'],
};
const clinicMeta = {
  role: ['which_best_describes_you?'],
  requirements: ['what_do_you_mainly_need_help_managing?'],
  preferred: ['when_would_you_prefer_a_medkit_care_demo?'],
  email: ['email'],
  priority: ['priority'],
  created: ['created_time'],
  platform: ['platform', 'source'],
};
function readSheet(csv, type) {
  const facility = type === 'clinic' || type === 'hospital';
  const fields = facility ? { ...aliases, ...clinicMeta } : aliases;
  let rows;
  try {
    rows = parse(csv, {
      bom: true,
      delimiter:
        csv
          .split(/\r?\n/, 15)
          .some(
            (line) =>
              line.includes('\t') &&
              line.split('\t').map(key).includes('phonenumber'),
          )
          ? '\t'
          : ',',
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    });
  } catch {
    check(false, 'Invalid CSV. Export the selected Google Sheets tab as CSV.');
  }
  let idx, map;
  for (idx = 0; idx < Math.min(15, rows.length); idx++) {
    const headers = rows[idx].map(key);
    map = Object.fromEntries(
      Object.entries(fields).map(([k, labels]) => [
        k,
        labels
          .map((label) => headers.indexOf(key(label)))
          .filter((n) => n >= 0),
      ]),
    );
    if (map.mobile.length && (map.name.length || map.business.length)) break;
  }
  check(
    idx < Math.min(15, rows.length),
    'Could not identify a name and mobile column. Check the selected tab.',
  );
  return rows
    .slice(idx + 1)
    .map((row) => {
      const value = (k) =>
        map[k].map((n) => row[n]?.trim()).find(Boolean) || '';
      const name = value('name'),
        business = value('business');
      const meta =
        facility &&
        (map.preferred.length || map.role.length || map.requirements.length);
      if (meta && /test lead:\s*dummy data/i.test(name + ' ' + value('mobile')))
        return null;
      const label = (k) =>
        value(k).replace(/\\?_/g, ' ').replace(/^-\s*/, '').trim();
      const platform = facility ? value('platform').toLowerCase() : '';
      const social = ['fb','facebook'].includes(platform) ? 'fb'
        : ['ig','instagram'].includes(platform) ? 'ig' : '';
      const priority = meta && value('priority').toLowerCase();
      const ads = Object.fromEntries(
        ['adName', 'campaignName', 'adSetName']
          .map(k => [k, value(k)])
          .filter(([, v]) => validAdName(v)),
      );
      return {
        ...(Object.keys(ads).length ? { ads } : {}),
        ...(meta
          ? {
              meta: {
                role: label('role'),
                requirements: label('requirements'),
                email: value('email'),
                platform: social || platform,
                created: value('created'),
                priority: ['hot', 'warm', 'cold'].includes(priority)
                  ? priority
                  : '',
              },
            }
          : {}),
        ...(social && !meta ? { platform: social } : {}),
        name: name || business,
        business,
        address: value('address'),
        ...(value('city') ? { city: value('city') } : {}),
        phone: value('mobile').replace(/^['’]|^p:\s*/gi, ''),
        date: (meta && value('preferred')) || value('date'),
        time: value('time'),
        segment: value('segment'),
      };
    })
    .filter((row) => row && (row.phone || row.name));
}

function sheetDemo(date, time) {
  let raw = (date || time || '').trim();
  if (!raw || !/\d{4}|\d{1,2}[./-]\d{1,2}[./-]\d{2}/.test(raw)) return null;
  raw = raw.replace(/^(\d{1,2}[./-]\d{1,2}[./-])(\d{2})(?=\s|$)/, '$120$2');
  // Meta forms export both ISO offsets and human-readable times with a zone.
  if (
    /(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)|\s(?:IST|GMT(?:[+-]\d{1,2}(?::\d\d)?)?))$/i.test(
      raw,
    )
  ) {
    const zoned = raw
      .replace(/\s+at\s+/i, ' ')
      .replace(/\sIST$/i, ' GMT+0530')
      .replace(/\b(1[3-9]|2[0-3]):(\d\d)\s+PM\b/i, '$1:$2');
    const ms = Date.parse(zoned);
    return Number.isFinite(ms)
      ? new Date(ms + 330 * 60000).toISOString().slice(0, 16)
      : null;
  }
  const clock = raw.match(
    /(?:T|[ ,]+)(\d{1,2}(?::\d{2}(?::\d{2})?)?\s*(?:am|pm)|\d{1,2}:\d{2}(?::\d{2})?)\s*$/i,
  );
  if (clock) raw = raw.slice(0, clock.index).trim();
  const day = normalizeDemoTime(raw);
  if (
    !/^\d{4}-\d\d-\d\d$/.test(day) ||
    !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day
  )
    return null;
  const slot = (clock?.[1] || time || '')
    .trim()
    .match(/^(\d{1,2})(?::(\d\d)(?::\d\d)?)?\s*(am|pm)?$/i);
  if (
    !slot ||
    +slot[2] > 59 ||
    +slot[1] > 23 ||
    (slot[3] && (+slot[1] < 1 || +slot[1] > 12))
  )
    return day;
  const hour = slot[3]
    ? (Number(slot[1]) % 12) + (/pm/i.test(slot[3]) ? 12 : 0)
    : Number(slot[1]);
  return day + 'T' + String(hour).padStart(2, '0') + ':' + (slot[2] || '00');
}
module.exports = { readSheet, sheetDemo };
