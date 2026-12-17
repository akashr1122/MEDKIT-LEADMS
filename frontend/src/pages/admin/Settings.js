import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import { useWorkspace, problem } from '../../context/Workspace';
import api from '../../services/api';
export default function Settings() {
  const ws = useWorkspace();
  const [form, set] = useState(null);
  const [days, setDays] = useState(30);
  const [pulling, setPulling] = useState(false);
  useEffect(() => {
    if (ws.segments.length && !form)
      set({
        ...ws,
        chips: ws.chips.join('\n'),
        reasons: ws.reasons.join('\n'),
        secret: '',
      });
  }, [ws, form]);
  if (!form)
    return (
      <div className="ws">
        <div className="skeleton" />
      </div>
    );
  const field = (k) => ({
    value: form[k],
    onChange: (e) => set({ ...form, [k]: e.target.value }),
  });
  const change = (i, patch) =>
    set({
      ...form,
      segments: form.segments.map((s, j) => (i === j ? { ...s, ...patch } : s)),
    });
  function shift(i, delta) {
    const segments = [...form.segments];
    segments.splice(i + delta, 0, ...segments.splice(i, 1));
    set({ ...form, segments });
  }
  async function pull() {
    setPulling(true);
    try {
      const { data } = await api.post('/integrations/backfill', {
        days: Number(days),
      });
      toast.success(
        `Pulled ${data.count} ERP booking(s)` +
          (data.skipped ? `, ${data.skipped} without phone skipped` : ''),
      );
    } catch (e) {
      problem(e);
    } finally {
      setPulling(false);
    }
  }
  async function save(e) {
    e.preventDefault();
    const items = (k) => [
      ...new Set(
        form[k]
          .split('\n')
          .map((v) => v.trim())
          .filter(Boolean),
      ),
    ];
    if (
      form.secret &&
      !window.confirm(
        'Replace the webhook secret? The ERP must use the same secret.',
      )
    )
      return;
    try {
      await api.put('/leads/settings', {
        segments: form.segments.map(({ key, label, auto, enabled }) => ({
          key,
          label,
          auto,
          enabled,
        })),
        chips: items('chips'),
        reasons: items('reasons'),
        reminder: Number(form.reminder),
        sla: Number(form.sla),
        sheetSegment: form.sheetSegment,
        secret: form.secret,
      });
      await ws.refresh();
      set(null);
      toast.success('Settings saved');
    } catch (e) {
      problem(e);
    }
  }
  return (
    <form className="ws" onSubmit={save}>
      <div className="bar">
        <h2>Workspace settings</h2>
        <Link to="/admin/statuses">Lead statuses</Link>
        <Link to="/admin/sync">Google Sheets</Link>
      </div>
      <div className="panel">
        <h3>Segments & rotation</h3>
        {form.segments.map((s, i) => (
          <div key={s.key} className="bar segment-settings">
            <input
              required
              aria-label={s.key + ' name'}
              value={s.label}
              onChange={(e) => change(i, { label: e.target.value })}
            />
            <label>
              <input
                type="checkbox"
                checked={s.enabled}
                onChange={(e) => change(i, { enabled: e.target.checked })}
              />{' '}
              Enabled
            </label>
            <label>
              <input
                type="checkbox"
                checked={s.auto}
                onChange={(e) => change(i, { auto: e.target.checked })}
              />{' '}
              Round-robin
            </label>
            <button type="button" disabled={!i} onClick={() => shift(i, -1)}>
              ↑
            </button>
            <button
              type="button"
              disabled={i === form.segments.length - 1}
              onClick={() => shift(i, 1)}
            >
              ↓
            </button>
          </div>
        ))}
      </div>
      <div className="pair">
        <label>
          Quick replies · one per line
          <textarea rows="7" {...field('chips')} />
        </label>
        <label>
          Lost reasons · one per line
          <textarea rows="7" {...field('reasons')} />
        </label>
      </div>
      <div className="pair">
        <label>
          Website SLA (minutes)
          <input type="number" min="0" max="1440" {...field('sla')} />
        </label>
        <label>
          Remind before due (minutes)
          <input type="number" min="0" max="1440" {...field('reminder')} />
        </label>
        <label>
          Default sheet segment
          <select {...field('sheetSegment')}>
            {form.segments.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="pair">
        <label>
          Replace webhook secret
          <input
            type="password"
            autoComplete="new-password"
            placeholder="Leave blank to keep existing secret"
            minLength={20}
            {...field('secret')}
          />
        </label>
      </div>
      <div className="pair">
        <label>
          Pull website bookings from ERP (last N days, max 90)
          <input
            type="number"
            min="1"
            max="90"
            value={days}
            onChange={(e) => setDays(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="btn"
          disabled={pulling}
          onClick={pull}
        >
          {pulling ? 'Pulling…' : 'Pull ERP bookings'}
        </button>
      </div>
      <button className="btn btn-primary">Save settings</button>
    </form>
  );
}
