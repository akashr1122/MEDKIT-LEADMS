import { useWorkspace } from '../../context/Workspace';
import React, { useState } from 'react';
import api from '../../services/api';
import { toast } from 'react-toastify';
import useStatuses from '../../services/useStatuses';
import '../../workspace.css';
const fresh = {
  name: '',
  groupName: 'Custom',
  color: '#6366f1',
  outcome: 'open',
  segment: '',
  isActive: true,
};
export default function Statuses() {
  const { segments } = useWorkspace();
  const [pipeline, set] = useState('calling'),
    [edit, open] = useState(null),
    [target, merge] = useState('');
  const { statuses, canAdd, refresh } = useStatuses(pipeline);
  async function save(request) {
    try {
      await request;
      await refresh();
      open(null);
      merge('');
      toast.success('Settings saved');
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save');
    }
  }
  function shift(index, delta) {
    const ids = statuses.map((s) => s.id);
    const next = index + delta;
    if (next < 0 || next >= ids.length) return;
    [ids[index], ids[next]] = [ids[next], ids[index]];
    save(api.put('/statuses/order', { ids }));
  }
  function drop(e, id) {
    e.preventDefault();
    const ids = statuses.map((x) => x.id),
      from = ids.indexOf(Number(e.dataTransfer.getData('text/plain')));
    if (from < 0) return;
    const to = ids.indexOf(id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    save(api.put('/statuses/order', { ids }));
  }
  function field(key) {
    return {
      value: edit[key] || '',
      onChange: (e) => open({ ...edit, [key]: e.target.value }),
    };
  }
  return (
    <section className="ws">
      <div className="bar">
        <h2>Lead statuses</h2>
        <button className="btn btn-primary" onClick={() => open(fresh)}>
          + New status
        </button>
      </div>
      <div className="bar">
        {['calling', 'demo'].map((p) => (
          <button
            key={p}
            className={'btn ' + (pipeline === p ? 'btn-primary' : 'btn-ghost')}
            onClick={() => set(p)}
          >
            {p === 'calling' ? 'Calling' : 'Demo'}
          </button>
        ))}
        <label>
          <input
            type="checkbox"
            checked={canAdd}
            onChange={(e) =>
              save(
                api.put('/statuses/permissions', { enabled: e.target.checked }),
              )
            }
          />{' '}
          Agents can add statuses
        </label>
      </div>
      <div className="panel scroll status-table">
        <table className="data-table">
          <thead>
            <tr>
              {[
                'Order',
                'Status',
                'Group',
                'Scope',
                'Outcome',
                'Required',
                'Added by',
                '',
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {statuses.map((s, index) => (
              <tr
                key={s.id}
                draggable
                onDragStart={(e) => e.dataTransfer.setData('text/plain', s.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => drop(e, s.id)}
              >
                <td>
                  <button aria-label={'Move ' + s.name + ' up'} disabled={!index}
                    onClick={() => shift(index, -1)}>↑</button>{' '}
                  <button aria-label={'Move ' + s.name + ' down'} disabled={index === statuses.length - 1}
                    onClick={() => shift(index, 1)}>↓</button>
                </td>
                <td>
                  ⠿　<span style={{ color: s.color }}>●</span> {s.name}{' '}
                  {!s.isActive && ' · Archived'}
                </td>
                <td>{s.groupName}</td>
                <td>
                  {segments.find((x) => x.key === s.segment)?.label || 'All'}
                </td>
                <td>{s.outcome}</td>
                <td>
                  {[s.requiresNote && 'Note', s.requiresFollowUp && 'Follow-up']
                    .filter(Boolean)
                    .join(' + ') || '—'}
                </td>
                <td>{s.isSystem ? 'System' : s.creatorName || 'Imported'}</td>
                <td>
                  <button
                    className="btn btn-ghost"
                    onClick={() => {
                      merge('');
                      open(s);
                    }}
                  >
                    Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && (
        <div className="shade">
          <form
            className="drawer"
            onSubmit={(e) => {
              e.preventDefault();
              save(
                edit.id
                  ? api.patch('/statuses/' + edit.id, edit)
                  : api.post('/statuses', { ...edit, pipeline }),
              );
            }}
          >
            <div className="bar">
              <h2>
                {edit.id ? 'Edit' : 'New'} {pipeline} status
              </h2>
              <button type="button" onClick={() => open(null)}>
                Close
              </button>
            </div>
            <label>
              Name
              <input required maxLength={100} {...field('name')} />
            </label>
            <label>
              Group
              <input required {...field('groupName')} />
            </label>
            <div className="pair">
              <label>
                Colour
                <input type="color" {...field('color')} />
              </label>
              <label>
                Outcome
                <select {...field('outcome')}>
                  {['open', 'won', 'lost'].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
            </div>
            {!edit.isSystem && (
              <label>
                Segment
                <select {...field('segment')}>
                  <option value="">All</option>
                  {segments.map((s) => (
                    <option value={s.key} key={s.key}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {Object.entries({
              requiresNote: 'Require note',
              requiresFollowUp: 'Require follow-up',
              ...(!edit.isSystem
                ? { isActive: 'Active (uncheck to archive)' }
                : {}),
            }).map(([k, v]) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={!!edit[k]}
                  onChange={(e) => open({ ...edit, [k]: e.target.checked })}
                />{' '}
                {v}
              </label>
            ))}
            <button className="btn btn-primary">Save status</button>
            {edit.id && !edit.isSystem && (
              <>
                <label>
                  Merge into
                  <select
                    value={target}
                    onChange={(e) => merge(e.target.value)}
                  >
                    <option value="">Choose target</option>
                    {statuses
                      .filter(
                        (x) =>
                          x.id !== edit.id &&
                          x.isActive &&
                          (!x.segment || x.segment === edit.segment),
                      )
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={!target}
                  onClick={() =>
                    window.confirm(
                      'Move all leads and demos to this status and archive the original?',
                    ) &&
                    save(
                      api.post('/statuses/' + edit.id + '/merge', {
                        targetId: target,
                      }),
                    )
                  }
                >
                  Merge and archive
                </button>
              </>
            )}
          </form>
        </div>
      )}
    </section>
  );
}
