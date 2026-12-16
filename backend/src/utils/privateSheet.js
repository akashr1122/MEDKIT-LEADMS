const fs = require('node:fs');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const { check } = require('../crm');

function account() {
  const file = process.env.LMS_GOOGLE_CREDENTIALS_FILE;
  if (!file) return null;
  try {
    const key = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (key.type === 'service_account' && key.client_email && key.private_key)
      return key;
  } catch {
    /* Never expose credentials or filesystem errors. */
  }
  check(false, 'Check the LMS Google service account file on the server.');
}

const tokenUrl = 'https://oauth2.googleapis.com/token';
const options = { timeout: 20000, maxRedirects: 0, maxContentLength: 10000000 };
let cached;
async function token(key) {
  if (
    cached?.key === key.private_key &&
    cached.email === key.client_email &&
    Date.now() < cached.until
  )
    return cached.value;
  try {
    const assertion = jwt.sign(
      {
        iss: key.client_email,
        aud: tokenUrl,
        scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
      },
      key.private_key,
      { algorithm: 'RS256', expiresIn: 3600 },
    );
    const { data } = await axios.post(
      tokenUrl,
      new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      options,
    );
    if (!data.access_token) throw Error();
    cached = {
      key: key.private_key,
      email: key.client_email,
      value: data.access_token,
      until: Date.now() + (Number(data.expires_in) - 90) * 1000,
    };
    return cached.value;
  } catch {
    check(false, 'Google sign-in failed. Check the LMS service account key.');
  }
}

async function privateSheet(url) {
  const match = url.match(
    /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)\/export\?format=csv&gid=(\d+)$/,
  );
  check(match, 'Use the original Google Sheets tab link or import a CSV copy.');
  const key = account();
  check(
    key,
    'Private sheet. Connect a Google service account for automatic sync or use Import CSV for a one-time copy.',
  );
  const access = await token(key);
  let data;
  try {
    ({ data } = await axios.post(
      'https://sheets.googleapis.com/v4/spreadsheets/' +
        match[1] +
        '/values:batchGetByDataFilter',
      {
        dataFilters: [{ gridRange: { sheetId: Number(match[2]) } }],
        majorDimension: 'ROWS',
        valueRenderOption: 'FORMATTED_VALUE',
      },
      { ...options, headers: { Authorization: 'Bearer ' + access } },
    ));
  } catch (e) {
    if (e.response?.status === 401) cached = null;
    check(
      ![403, 404].includes(e.response?.status),
      'Check that Google Sheets API is enabled and share the spreadsheet as Viewer with ' +
        key.client_email +
        '.',
    );
    check(
      false,
      'Could not read the selected tab. Check the tab link and Google Sheets connection.',
    );
  }
  const rows = data?.valueRanges?.[0]?.valueRange?.values;
  check(
    Array.isArray(rows) && rows.length,
    'No data found in the selected tab.',
  );
  return rows
    .map((row) =>
      row.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(','),
    )
    .join('\n');
}

module.exports = {
  privateSheet,
  reader: () => ({ email: account()?.client_email || null }),
};
