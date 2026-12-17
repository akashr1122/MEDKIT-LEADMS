const { randomUUID } = require('node:crypto');
const { all, check, tx } = require('./crm');
const { Setting } = require('./models');

const key = 'google_sheet_sources';
const types = ['clinic', 'hospital', 'pharmacy', 'laboratory', 'radiology'];
const running = new Set();

function exportUrl(value) {
  check(
    typeof value === 'string' && value.length <= 4096,
    'Enter a Google Sheet link',
  );
  const match = value
    .trim()
    .match(
      /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/(e\/)?([\w-]+)(?:[/?#]|$)/,
    );
  check(match, 'Enter a valid Google Sheet link');
  const gid = value.match(/[#&?]gid=(\d+)/)?.[1] || '0';
  const base = 'https://docs.google.com/spreadsheets/d/';
  return (
    base +
    (match[1]
      ? 'e/' + match[2] + '/pub?output=csv'
      : match[2] + '/export?format=csv') +
    '&gid=' +
    gid
  );
}

async function list(t) {
  const record = await Setting.findByPk(key, { transaction: t });
  const sources = JSON.parse(record?.value || '[]');
  // Keep an existing mixed-segment connection when upgrading from single-sheet mode.
  if (!sources.some((s) => s.id === 'mixed')) {
    const legacy = await Setting.findByPk('google_sheet_url', {
      transaction: t,
    });
    if (legacy?.value) {
      const stamp = await Setting.findByPk('google_sheet_last_synced_at', {
        transaction: t,
      });
      const stats = await Setting.findByPk('google_sheet_last_stats', {
        transaction: t,
      });
      let lastStats = null;
      try {
        lastStats = JSON.parse(stats?.value || 'null');
      } catch {
        /* old data */
      }
      sources.push({
        id: 'mixed',
        sheetUrl: legacy.value,
        lastStats,
        lastSyncedAt: stamp?.value,
      });
    }
  }
  return sources.map((s) => ({ autoSync: true, ...s }));
}
async function modify(fn) {
  return tx(async (t) => {
    await all('SELECT pg_advisory_xact_lock(hashtext($1))', [key], t);
    const sources = await list(t);
    const result = fn(sources);
    await Setting.upsert(
      { key, value: JSON.stringify(sources) },
      { transaction: t },
    );
    return result;
  });
}
function find(sources, id) {
  const item = sources.find((x) => x.id === id);
  check(item, 'Sheet source not found', 404);
  return item;
}
function upsertSource(sources, { name, type, sheetUrl, id, autoSync }) {
  const url = exportUrl(sheetUrl);
  check(types.includes(type), 'Choose a destination');
  check(
    typeof name === 'string' && name.trim() && name.length <= 80,
    'Enter a source name',
  );
  check(id !== 'mixed');
  check(autoSync === undefined || typeof autoSync === 'boolean');
  const old = id ? find(sources, id) : null;
  check(!running.has(id), 'Sync in progress', 409);
  check(
    !sources.some((x) => x.id !== id && exportUrl(x.sheetUrl) === url),
    'This sheet tab is already connected',
    409,
  );
  check(!old || old.type === type, 'Create a new source to change destination');
  const item = old || { id: randomUUID(), type, autoSync: true };
  if (autoSync !== undefined) item.autoSync = autoSync;
  if (!old || exportUrl(old.sheetUrl) !== url)
    Object.assign(item, {
      lastStats: null,
      lastSyncedAt: null,
      lastError: null,
      lastCheckedAt: null,
    });
  Object.assign(item, { name: name.trim(), sheetUrl: sheetUrl.trim() });
  if (!old) sources.push(item);
  return item;
}
function save({ body }) {
  return modify((sources) => upsertSource(sources, body));
}
function addMany({ body: { type, sheets } }) {
  check(Array.isArray(sheets) && sheets.length, 'Add at least one sheet');
  return modify((sources) =>
    sheets.map((sheet, i) => {
      check(sheet && typeof sheet === 'object' && !sheet.id);
      try {
        return upsertSource(sources, { ...sheet, type });
      } catch (e) {
        if (e.status) e.message = 'Sheet ' + (i + 1) + ' · ' + e.message;
        throw e;
      }
    }),
  );
}
function remove({ params: { id } }) {
  return modify((sources) => {
    check(!running.has(id), 'Sync in progress', 409);
    check(id !== 'mixed');
    sources.splice(sources.indexOf(find(sources, id)), 1);
    return { removed: true };
  });
}
async function mixedConfig() {
  return (
    (await list()).find((s) => s.id === 'mixed') || {
      sheetUrl: '',
      autoSync: true,
    }
  );
}
function saveMixed({ body: { sheetUrl } }) {
  const url = exportUrl(sheetUrl);
  return modify((sources) => {
    check(!running.has('mixed'), 'Sync in progress', 409);
    check(
      !sources.some((s) => s.id !== 'mixed' && exportUrl(s.sheetUrl) === url),
      'This tab already has a destination',
      409,
    );
    let item = sources.find((s) => s.id === 'mixed');
    if (!item) {
      item = { id: 'mixed', autoSync: true };
      sources.push(item);
    }
    if (item.sheetUrl !== sheetUrl.trim())
      Object.assign(item, {
        lastStats: null,
        lastSyncedAt: null,
        lastError: null,
        lastCheckedAt: null,
      });
    item.sheetUrl = sheetUrl.trim();
    return item;
  });
}
function toggle({ params: { id }, body: { autoSync } }) {
  check(typeof autoSync === 'boolean');
  return modify((sources) => Object.assign(find(sources, id), { autoSync }));
}

async function run(id, user, automatic = false) {
  check(!running.has(id), 'Sync in progress', 409);
  running.add(id);
  try {
    const item = find(await list(), id);
    if (automatic && !item.autoSync) return;
    let results;
    try {
      results = await require('./controllers/leadController').importRows(
        exportUrl(item.sheetUrl),
        user,
        item.type,
        automatic,
      );
    } catch (error) {
      const lastError =
        error.status === 400
          ? error.message
          : 'Could not sync. Please check the sheet.';
      await modify((sources) =>
        Object.assign(find(sources, id), {
          lastError,
          lastCheckedAt: new Date().toISOString(),
        }),
      );
      throw error;
    }
    return await modify((sources) => {
      const saved = find(sources, id);
      const now = new Date().toISOString();
      saved.lastCheckedAt = now;
      saved.lastError = null;
      // A quiet poll should not erase the most recent import summary.
      if (
        !automatic ||
        !saved.lastStats ||
        results.created ||
        results.updated ||
        ['errors', 'conflicts', 'totalRows'].some(
          (k) => saved.lastStats[k] !== results[k],
        )
      ) {
        Object.assign(saved, { lastStats: results, lastSyncedAt: now });
      }
      return saved;
    });
  } finally {
    running.delete(id);
  }
}
async function syncMixed(req) {
  if (req.body.sheetUrl) await saveMixed(req);
  const item = await run('mixed', req.user);
  return { ...item, results: item.lastStats, message: 'Sheet synced' };
}

let polling = false;
let pollingSince = 0;
// Public, secret-free scheduler state for /api/health.
const state = { started: false, lastTick: null, lastOk: null, lastError: null };
async function poll(typesToSync) {
  // A poll that has not finished in 5 minutes is treated as stuck, so one hung
  // sheet can never stop auto-sync for good.
  if (polling && Date.now() - pollingSince < 300000) return;
  polling = true;
  pollingSince = Date.now();
  try {
    const queue = (await list()).filter(
      (s) => s.autoSync && !running.has(s.id) && (!typesToSync || typesToSync.includes(s.type)),
    );
    async function worker() {
      while (queue.length) {
        const { id } = queue.shift();
        try {
          await run(id, { role: 'system' }, true);
        } catch (e) {
          console.warn('Sheet auto-sync failed', id, e.status || 'internal');
        }
      }
    }
    await Promise.all([worker(), worker(), worker()]);
  } finally {
    polling = false;
  }
}
function start() {
  if (state.started) return;
  state.started = true;
  const tick = () => {
    state.lastTick = new Date().toISOString();
    return poll().then(
      () => {
        state.lastOk = new Date().toISOString();
        state.lastError = null;
      },
      () => {
        state.lastError = 'scheduler unavailable';
        console.error('Sheet scheduler unavailable, retrying next minute');
      },
    );
  };
  tick();
  setInterval(tick, 60000).unref();
}
async function upload({params:{id},body:{csv},user}) {
  check(typeof csv==='string' && csv.trim(),'Select a CSV file');
  check(!running.has(id),'Sync in progress',409);
  running.add(id);
  try {
    const item=find(await list(),id);
    const results=await require('./controllers/leadController').importCsv(csv,exportUrl(item.sheetUrl),user,item.type);
    return await modify(sources=>Object.assign(find(sources,id),{lastStats:results,lastSyncedAt:new Date().toISOString()}));
  } finally { running.delete(id); }
}
module.exports = {
  status: () => ({ ...state }),
  upload,
  list,
  save,
  addMany,
  remove,
  sync: (req) => run(req.params.id, req.user),
  toggle,
  mixedConfig,
  saveMixed,
  syncMixed,
  poll,
  start,
};
