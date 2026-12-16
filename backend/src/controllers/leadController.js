const { tx, config, check, all } = require('../crm');
const { ingest } = require('../workflow');
const axios = require('axios');
const { readSheet, sheetDemo } = require('../utils/sheetFields');
const { createHash } = require('node:crypto');

async function importRows(fetchUrl, user, type, automatic = false) {
  // Fetch CSV data
  const response = await axios
    .get(fetchUrl, {
      responseType: 'text',
      headers: { 'Cache-Control': 'no-cache' },
      timeout: 20000,
      maxContentLength: 10000000,
    })
    .catch((error) => {
      if ([401, 403].includes(error.response?.status)) return null;
      check(
        false,
        'Sheet unavailable. Check the saved tab link and viewing access.',
      );
    });
  if (
    !response ||
    /text\/html/i.test(response.headers?.['content-type'] || '')
  ) {
    const csv = await require('../utils/privateSheet').privateSheet(fetchUrl);
    return importCsv(csv, fetchUrl, user, type, automatic);
  }
  return importCsv(response.data, fetchUrl, user, type, automatic);
}

async function importCsv(csvData, fetchUrl, user, type, automatic = false) {
  const records = readSheet(csvData, type);
  let conflicts = 0;
  let created = 0;
  let updated = 0;
  let skipped = 0;
  let errors = 0;

  const defaultSegment = (await config()).sheetSegment;
  // A row's position can change after sorting or inserting above it.
  const ids = records.map((row) =>
    createHash('sha256')
      .update(JSON.stringify([fetchUrl, type || defaultSegment, row]))
      .digest('hex'),
  );
  const known = new Set();
  if (automatic && ids.length) {
    const matches = await all(
      'SELECT key FROM sheet_rows WHERE key = ANY($1::text[])',
      [ids],
    );
    for (const match of matches) known.add(match.key);
  }
  const owners = new Set();
  for (let i = 0; i < records.length; i++) {
    const row = records[i];
    const sheetRowId = ids[i];
    if (known.has(sheetRowId)) {
      skipped++;
      continue;
    }
    try {
      const segment =
        type || (row.segment || defaultSegment).trim().toLowerCase();
      const demoTime = sheetDemo(row.date, row.time);
      const meta = row.meta;
      const facilityType = /hospital|nursing\s*home/i.test(meta?.role)
        ? 'hospital'
        : /clinic/i.test(meta?.role)
          ? 'clinic'
          : segment;
      const result = await tx((t) =>
        ingest(
          t,
          {
            doctorName: row.name || 'Unknown',
            clinicName:
              row.business && row.business !== row.name ? row.business : null,
            phone: row.phone,
            address: row.address || null,
            city: row.city || null,
            source: 'google_sheet',
            demoTime,
            segment: facilityType,
            ...(row.platform && { customFields: { metaPlatform: row.platform } }),
            ...(meta && {
              email: meta.email || null,
              needForClinic: meta.requirements || null,
              ...(meta.priority && { priority: meta.priority }),
              customFields: {
                metaRole: meta.role,
                metaPlatform: meta.platform,
                metaCreatedAt: meta.created,
              },
            }),
            sheet_row_id: sheetRowId,
          },
          user,
          'sheet',
        ),
      );
      if (result.lead && !result.skipped) {
        owners.add(result.lead.assignedCallingAgentId);
        owners.add(result.lead.assignedDemoAgentId);
      }
      if (result.conflict) conflicts++;
      else if (result.skipped) skipped++;
      else if (result.duplicate) updated++;
      else created++;
    } catch (rowError) {
      console.error(`Error processing row ${i + 1}:`, rowError.message);
      errors++;
    }
  }

  const results = {
    totalRows: records.length,
    conflicts,
    created,
    updated,
    skipped,
    errors,
  };

  if (created || updated) require('../bookingEvents').publish([...owners]);
  return results;
}

module.exports = { importRows, importCsv };
