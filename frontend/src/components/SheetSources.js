import React, { useState, useEffect, useRef } from 'react';
import { toast } from 'react-toastify';
import {
  HiOutlineTable,
  HiOutlineRefresh,
  HiOutlinePlus,
} from 'react-icons/hi';
import api from '../services/api';
import { fmt, problem, useWorkspace } from '../context/Workspace';
import './sheet-sources.css';

const destinations = {
  pharmacy: 'Pharmacy',
  hospital: 'Hospital',
  clinic: 'Clinic',
  laboratory: 'Laboratory',
  radiology: 'Radiology & Imaging',
};
const path = '/leads/sheet-sources';
const summary = {
  created: 'New',
  updated: 'Updated',
  skipped: 'Unchanged',
  conflicts: 'Conflicts',
  errors: 'Errors',
};

export function AutoSync({ item, update, disabled }) {
  const [pending, wait] = useState(false);
  async function toggle() {
    wait(true);
    try {
      const { data } = await api.patch(path + '/' + item.id + '/auto', {
        autoSync: !item.autoSync,
      });
      update(data);
    } catch (e) {
      problem(e);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="sheet-auto">
      <div className="sheet-title">
        <strong data-active={item.autoSync}>
          {item.autoSync ? 'Auto-sync on' : 'Auto-sync paused'}
        </strong>
        <button
          type="button"
          onClick={toggle}
          disabled={pending || disabled}
          aria-label={
            (item.autoSync ? 'Pause' : 'Resume') +
            ' auto-sync for ' +
            (item.name || 'mixed sheet')
          }
        >
          {pending ? 'Saving…' : item.autoSync ? 'Pause' : 'Resume'}
        </button>
      </div>
      <small>
        {item.lastCheckedAt
          ? 'Last checked · ' + fmt(item.lastCheckedAt) + ' IST'
          : item.autoSync
            ? 'First check within a minute'
            : 'Manual sync only'}
      </small>
      {item.lastError && (
        <p role="alert">
          {item.lastError} {item.autoSync ? 'Will retry automatically.' : ''}
        </p>
      )}
    </div>
  );
}

function Source({ item, update, edit, remove }) {
  const [busy, set] = useState(false);
  const [error, fail] = useState('');
  const { refresh } = useWorkspace();
  const stats = item.lastStats;
  const upload = useRef(null);
  async function importFile(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 8000000) return fail('Choose a CSV file under 8 MB.');
    if (
      !window.confirm(
        'Import ' +
          file.name +
          ' into ' +
          destinations[item.type] +
          '? Existing phones will be matched.',
      )
    )
      return;
    set(true);
    fail('');
    try {
      const { data } = await api.post(path + '/' + item.id + '/csv', {
        csv: await file.text(),
      });
      update(data);
      refresh();
      toast.success(
        data.lastStats.created +
          ' new leads · ' +
          data.lastStats.errors +
          ' failed rows',
      );
    } catch (e) {
      fail(e.response?.data?.message || 'Could not import the CSV file.');
    } finally {
      set(false);
    }
  }
  async function run(disconnect = false) {
    if (
      disconnect &&
      !window.confirm(
        'Disconnect ' + item.name + '? Imported leads will stay in the LMS.',
      )
    )
      return;
    set(true);
    fail('');
    try {
      const url = path + '/' + item.id;
      if (disconnect) {
        await api.delete(url);
        remove(item.id);
      } else {
        const { data } = await api.post(url + '/sync');
        update(data);
        refresh();
        toast.success(
          item.name + ' · ' + data.lastStats.created + ' new leads',
        );
      }
    } catch (e) {
      fail(e.response?.data?.message || 'Request failed. Please retry.');
    } finally {
      set(false);
    }
  }
  return (
    <article className="sheet-item">
      <div className="sheet-title">
        <strong>{item.name}</strong>
        <a href={item.sheetUrl} target="_blank" rel="noreferrer">
          Open sheet ↗
        </a>
      </div>
      <AutoSync {...{ item, update }} disabled={busy} />
      <small>
        {item.lastSyncedAt
          ? 'Last import summary · ' +
            fmt(item.lastSyncedAt) +
            ' IST · ' +
            stats.totalRows +
            ' rows'
          : ''}
      </small>
      {stats && (
        <dl>
          {Object.entries(summary).map(([key, label]) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>{stats[key]}</dd>
            </div>
          ))}
        </dl>
      )}
      {!!stats?.conflicts && (
        <small>
          Phone already linked to a different type. These rows were left
          unchanged.
        </small>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="sheet-actions">
        <button
          className="btn btn-primary"
          disabled={busy}
          onClick={() => run()}
        >
          <HiOutlineRefresh />
          {busy ? 'Working…' : 'Sync now'}
        </button>
        <input
          hidden
          ref={upload}
          type="file"
          accept={["clinic","hospital"].includes(item.type) ? ".csv,.tsv,text/csv,text/tab-separated-values" : ".csv,text/csv"}
          onChange={importFile}
          aria-label="Choose sheet CSV"
        />
        <button disabled={busy} onClick={() => upload.current.click()}>
          Import CSV
        </button>
        <button disabled={busy} onClick={() => edit(item)}>
          Edit
        </button>
        <button disabled={busy} onClick={() => run(true)}>
          Disconnect
        </button>
      </div>
    </article>
  );
}
function Editor({ initial, close, save }) {
  const ref = useRef(null);
  const { type, id } = initial;
  const title = destinations[type];
  const blank = () => ({ name: '', sheetUrl: '', autoSync: true });
  const [rows, setRows] = useState(() =>
    id ? [initial] : Array.from({ length: 3 }, blank),
  );
  const [busy, lock] = useState(false);
  const [error, fail] = useState('');
  const focusNew = useRef(false);
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (focusNew.current) {
      ref.current
        .querySelector('fieldset:last-of-type input[type=url]')
        ?.focus();
      focusNew.current = false;
    }
  }, [rows.length]);
  function change(index, patch) {
    setRows((prev) =>
      prev.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    );
    fail('');
  }
  const defaultName = (i) => title + ' ' + (initial.offset + i + 1);
  const entries = rows
    .map((r, i) => ({
      name: r.name.trim() || (id ? '' : defaultName(i)),
      sheetUrl: r.sheetUrl.trim(),
      autoSync: r.autoSync,
    }))
    .filter((r) => r.sheetUrl);
  async function submit(e) {
    e.preventDefault();
    if (!entries.length || busy) return;
    lock(true);
    try {
      const { data } = id
        ? await api.post(path, { id, type, ...entries[0] })
        : await api.post(path + '/batch', { type, sheets: entries });
      const added = id ? [data] : data;
      added.forEach(save);
      close();
      toast.success(
        added.length === 1 ? 'Sheet saved' : added.length + ' sheets saved',
      );
    } catch (err) {
      fail(err.response?.data?.message || 'Could not save sheets');
      lock(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="sheet-editor"
      aria-label="Sheet settings"
      onCancel={(e) => (busy ? e.preventDefault() : close())}
    >
      <form onSubmit={submit}>
        <h3>
          {title} · {id ? 'Edit sheet' : 'Add sheets'}
        </h3>
        <small>
          {!id && 'Paste one link per tab. Leave unused rows blank. '}Auto-sync
          checks every minute and imports existing rows on the first check.
        </small>
        {rows.map((row, i) => (
          <fieldset key={i} className="sheet-entry" disabled={busy}>
            <legend>Sheet {i + 1}</legend>
            <label>
              Sheet name
              <input
                maxLength={80}
                required={!!id}
                placeholder={id ? 'Sheet name' : defaultName(i)}
                value={row.name}
                onChange={(e) => change(i, { name: e.target.value })}
              />
            </label>
            <label>
              Google Sheet tab link
              <input
                type="url"
                required={!!id || !!row.name.trim()}
                placeholder="https://docs.google.com/spreadsheets/d/…"
                value={row.sheetUrl}
                onChange={(e) => change(i, { sheetUrl: e.target.value })}
              />
            </label>
            <div className="sheet-row-options">
              <label className="sheet-enable">
                <input
                  type="checkbox"
                  checked={row.autoSync}
                  onChange={(e) => change(i, { autoSync: e.target.checked })}
                />
                Auto-sync
              </label>
              {!id && rows.length > 1 && (
                <button
                  type="button"
                  aria-label={'Remove sheet ' + (i + 1)}
                  onClick={() => {
                    setRows(rows.filter((_, j) => j !== i));
                    fail('');
                  }}
                >
                  Remove
                </button>
              )}
            </div>
          </fieldset>
        ))}
        {!id && (
          <button
            type="button"
            className="more-sheets"
            disabled={busy}
            onClick={() => {
              focusNew.current = true;
              setRows([...rows, blank()]);
            }}
          >
            <HiOutlinePlus />
            Add another sheet
          </button>
        )}
        <footer>
          {error && <p role="alert">{error}</p>}
          <div className="sheet-actions">
            <button type="button" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              disabled={busy || !entries.length}
            >
              {busy
                ? 'Saving…'
                : id
                  ? 'Save changes'
                  : entries.length === 1
                    ? 'Save 1 sheet'
                    : entries.length
                      ? 'Save ' + entries.length + ' sheets'
                      : 'Save sheets'}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}

export default function SheetSources() {
  const [reader, setReader] = useState(null);
  const [sources, set] = useState(null);
  const [editor, edit] = useState(null);
  const [retry, reload] = useState(0);
  const { segments } = useWorkspace();
  useEffect(() => {
    let live = true;
    const load = (initial) =>
      api
        .get(path)
        .then((r) => {
          if (live) set(r.data);
        })
        .catch((e) => {
          if (live && initial) {
            problem(e);
            set(false);
          }
        });
    api
      .get('/leads/sheet-reader')
      .then(({ data }) => {
        if (live) setReader(data);
      })
      .catch((e) => {
        if (live) setReader({ error: e.response?.status !== 404 });
      });
    load(true);
    const timer = setInterval(() => load(false), 15000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [retry]);
  const update = (item) =>
    set((prev) =>
      prev.some((x) => x.id === item.id)
        ? prev.map((x) => (x.id === item.id ? item : x))
        : [...prev, item],
    );
  return (
    <section className="ws sheet-hub">
      <div className="page-header">
        <h1>Google Sheets Sync</h1>
        <p>
          Add three links at once or add more rows for any lead type. Each tab
          syncs independently every minute while the server runs.
        </p>
      </div>
      <small>
        Full Name or Pharmacist Name · Phone Number or Mobile Number. Address,
        Demo Date and Demo Time are optional. Keep the original column order.
      </small>
      <details
        className="sheet-reader"
        open={sources?.some?.((s) =>
          /private sheet|denied access|sign-in|viewer/i.test(s.lastError),
        )}
      >
        <summary>Private sheets · Viewer access</summary>
        {reader?.email ? (
          <p>
            In Google Sheets, open Share and add{' '}
            <strong style={{ overflowWrap: 'anywhere' }}>{reader.email}</strong>{' '}
            as a Viewer. Keep general access restricted, then select Sync now.
          </p>
        ) : (
          <p>
            {!reader
              ? 'Checking connection…'
              : reader.error
                ? 'Could not check the Google connection.'
                : 'No Google account connected. Enable Google Sheets API for a dedicated service account. Set LMS_GOOGLE_CREDENTIALS_FILE in the backend environment to its JSON key file outside the project, then restart the backend.'}
          </p>
        )}
        <p>
          For a one-time copy, open the tab in Google Sheets, choose File →
          Download → CSV, then select Import CSV below.
        </p>
      </details>
      {!sources ? (
        sources === null ? (
          <p>Loading sheets…</p>
        ) : (
          <button onClick={() => reload(retry + 1)}>Retry</button>
        )
      ) : (
        <div className="sheet-grid">
          {Object.entries(destinations).map(([type, title]) => {
            const items = sources.filter((x) => x.type === type);
            const destination = segments.find(
              (s) => s.key === (type === 'hospital' ? 'clinic' : type),
            );
            return (
              <section
                key={type}
                className="panel"
                aria-label={title + ' sheets'}
              >
                <div className="sheet-title">
                  <h3>
                    <HiOutlineTable />
                    {title}
                  </h3>
                  <button
                    aria-label={'Add ' + title + ' sheets'}
                    onClick={() => edit({ type, offset: items.length })}
                  >
                    <HiOutlinePlus /> Add sheets
                  </button>
                </div>
                <small>
                  {items.length} connected · Leads →{' '}
                  {destination?.label || title}
                  {destination && !destination.enabled ? ' (disabled)' : ''}
                </small>
                {['clinic', 'hospital'].includes(type) && (
                  <details className="sheet-reader">
                    <summary>Meta lead form · Clinic &amp; Hospital</summary>
                    <p>Keep full_name, phone_number and the original question headers. The demo preference sets the date and time in IST. The role identifies the facility type.</p>
                    <p>City, email, requirements and priority are optional. Test leads are ignored. Repeated phone numbers are matched to existing leads.</p>
                  </details>
                )}
                {items.map((item) => (
                  <Source
                    key={item.id}
                    {...{ item, edit, update }}
                    remove={(id) =>
                      set((prev) => prev.filter((x) => x.id !== id))
                    }
                  />
                ))}
              </section>
            );
          })}
        </div>
      )}
      {editor && (
        <Editor initial={editor} close={() => edit(null)} save={update} />
      )}
    </section>
  );
}
