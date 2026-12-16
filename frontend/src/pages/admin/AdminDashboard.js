import Platform, { PlatformFilter } from '../../components/Platform';
import CallerActivity from '../../components/CallerActivity';
import CallerAnalytics from '../../components/CallerAnalytics';
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useWorkspace, fmt, problem } from '../../context/Workspace';
import Agenda from '../../components/Agenda';
import api from '../../services/api';
const ratio = (n, d) => (d ? ((100 * n) / d).toFixed(1) + '%' : '—');
function Table({ title, rows, columns }) {
  return (
    <div className="panel scroll">
      <h3>{title}</h3>
      {!rows.length ? (
        <p className="muted">No activity in this period</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              {Object.values(columns).map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {Object.keys(columns).map((k) => (
                  <td data-field={columns[k]} key={k}>{r[k] ?? '—'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
export default function Dashboard() {
  const { segments, agents, base, events, sla } = useWorkspace();
  const [q, set] = useState({}),
    [data, show] = useState(null);
  const nav = useNavigate();
  useEffect(() => {
    let active = true;
    api
      .get('/leads/stats', { params: q })
      .then((r) => active && show(r.data))
      .catch(problem);
    return () => {
      active = false;
    };
  }, [q, events]);
  const field = (k) => ({
    value: q[k] || '',
    onChange: (e) => set({ ...q, [k]: e.target.value }),
  });
  const link = (filters) => () =>
    nav(base + '?' + new URLSearchParams({ ...q, ...filters }));
  const funnelRow = (s) => {
    const row = { segment: labels[s.segment], rate: ratio(s.won, s.total) };
    for (const key of ['total', 'contacted', 'interested', 'scheduled', 'done', 'won', 'lost']) {
      row[key] = s[key] ? (
        <button className="funnel-link" aria-label={row.segment + ' ' + key + ' ' + s[key]}
          onClick={link({ segment: s.segment, queue: key === 'total' ? '' : key })}>
          {s[key]}
        </button>
      ) : 0;
    }
    return row;
  };
  const labels = Object.fromEntries(segments.map((s) => [s.key, s.label]));
  const total = (k) => data.segments.reduce((a, x) => a + x[k], 0);
  const team = (role) =>
    data.agents
      .filter((a) => a.role === role)
      .map((a) => ({ ...a, rate: ratio(a.won, a.scheduled) }));
  const follow = {
    pending: 'Pending',
    finished: 'Done',
    overdue: 'Overdue',
    missed: 'Missed',
  };
  return (
    <section className="ws sales-page">
      <div className="bar">
        <h2>Sales overview</h2>
        <button onClick={()=>document.getElementById('agent-analytics')?.scrollIntoView()}>Agent analytics ↓</button>
        <button className="btn btn-primary" onClick={link({})}>
          View leads →
        </button>
      </div>
      <small>Filter leads by creation date</small>
      <div className="bar report-filters">
        <label>
          Created from
          <input type="date" {...field('from')} />
        </label>
        <label>
          Through
          <input type="date" {...field('to')} />
        </label>
        <label>
          Segment
          <select {...field('segment')}>
            <option value="">All segments</option>
            {segments.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Platform
          <PlatformFilter {...field('platform')} />
        </label>
        <label>
          Owner
          <select {...field('agent')}>
            <option value="">All agents</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.role === 'calling_agent' ? 'Calling' : 'Demo'}
              </option>
            ))}
          </select>
        </label>
        <button onClick={() => set({})}>Clear</button>
      </div>
      {!data ? (
        <div className="skeleton" />
      ) : (
        <>
          <div className="metrics">
            {[
              ['Total leads', data.totalLeads, {}],
              ['New today', total('today'), { queue: 'createdToday' }],
              ...(!q.segment || q.segment === 'website' ? [[
                'Website today', data.segments.find((s) => s.segment === 'website')?.today || 0,
                { segment: 'website', queue: 'createdToday' },
              ]] : []),
              ['Won', total('won'), { queue: 'won' }],
              ['Lost', total('lost'), { queue: 'lost' }],
            ].map(([k, v, filter]) => (
              <button key={k} onClick={link(filter)}>
                <small>{k}</small>
                <strong>{v}</strong>
              </button>
            ))}
            <div className="panel">
              <small>Conversion</small>
              <strong>{ratio(total('won'), data.totalLeads)}</strong>
            </div>
          </div>
          {!!data.breaches.length && (
            <div className="panel urgent">
              <h3>
                {data.breaches[0].total} website{' '}
                {Number(data.breaches[0].total) === 1 ? 'lead' : 'leads'} past
                the {sla} min SLA
              </h3>
              <div className="bar">
                <button onClick={link({ segment: 'website', queue: 'breach' })}>View all breaches →</button>
                {data.breaches.slice(0, 4).map((b) => (
                  <button key={b.id} onClick={link({ lead: b.id })}>
                    {b.name} · {fmt(b.since)}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="metrics">
            {segments
              .filter((s) => s.enabled && (!q.segment || q.segment === s.key))
              .map((s) => (
                <button key={s.key} onClick={link({ segment: s.key })}>
                  {s.label}
                  <strong>
                    {data.segments.find((x) => x.segment === s.key)?.total || 0}{' '}
                    →
                  </strong>
                </button>
              ))}
          </div>
          <section className="platform-report" aria-label="Platform analytics">
            <Table title="Platform analytics" rows={['fb','ig','other']
              .filter(code => !q.platform || q.platform === code)
              .map(code => {
                const row = data.platforms?.find(item => item.platform === code) ||
                  {total:0, scheduled:0, sheetOnly:0, done:0};
                const count = (metric, queue = '') => row[metric] ?
                  <button className="funnel-link" onClick={link({platform:code, queue})}>{row[metric]}</button> : 0;
                return {
                  platform: code === 'other' ? 'Other / unknown' : <Platform value={code} />,
                  leads: count('total'), scheduled: count('scheduled','scheduled'),
                  rate: ratio(row.scheduled,row.total), done: count('done','done'),
                  sheet: count('sheetOnly','sheetOnly'),
                };
              })}
              columns={{platform:'Platform', leads:'Leads', scheduled:'Demos scheduled', rate:'Booking rate', done:'Demo done', sheet:'Sheet dates only'}} />
            <small>Each lead counts once, even after rescheduling. Sheet dates without a booking are shown separately.</small>
          </section>
          <Table
            title="Segment funnel"
            rows={data.segments.map(funnelRow)}
            columns={{
              segment: 'Segment',
              total: 'Leads',
              contacted: 'Contacted',
              interested: 'Interested',
              scheduled: 'Scheduled',
              done: 'Demo done',
              won: 'Won',
              lost: 'Lost',
              rate: 'Conversion',
            }}
          />
          <Agenda key={JSON.stringify(q)} filters={q} open={(lead, {tab}) => link({ lead, tab })()} />
          <div className="pair">
            <Table
              title="Acquisition"
              rows={data.sources}
              columns={{ label: 'Source · campaign', total: 'Leads' }}
            />
            <Table
              title="Lost reasons"
              rows={data.reasons}
              columns={{ label: 'Reason', total: 'Leads' }}
            />
          </div>
          <h2 id="agent-analytics" style={{scrollMarginTop:90}}>Agent analytics</h2>
          <CallerActivity platform={q.platform} />
          {team('calling_agent').length > 0 && <CallerAnalytics rows={team('calling_agent')} link={link} />}
          <Table
            title="Demo agents"
            rows={team('demo_agent')}
            columns={{
              name: 'Agent',
              scheduled: 'Scheduled',
              done: 'Delivered',
              absent: 'No-show',
              cancelled: 'Cancelled',
              rescheduled: 'Rescheduled',
              won: 'Won',
              rate: 'Conversion',
              ...follow,
            }}
          />
        </>
      )}
    </section>
  );
}
