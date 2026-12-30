import { PlatformFilter } from '../components/Platform';
import StatusMenu from '../components/StatusMenu';
import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { useWorkspace, fmt, day, problem } from '../context/Workspace';
import api from '../services/api';
import LeadRow, { LeadNotes, Received } from '../components/LeadRow';
import { LeadTable, useLeadView } from '../components/LeadViews';
import LeadDrawer from '../components/LeadDrawer';
import Agenda from '../components/Agenda';
import Pagination from '../components/Pagination';

const DEFAULT_LEADS_PER_PAGE = 25;

function Schedule({ open, segment, platform, campaignName, adSetName, adName, events }) {
  const [view, change] = useState('day'),
    [date, set] = useState(day()),
    [items, show] = useState([]),
    [page, turn] = useState(1);
  useEffect(() => {
    const params = { segment, platform, campaignName, adSetName, adName, page, size: 25 };
    if (['day', 'week'].includes(view)) {
      params.start = date;
      params.end = day(
        Date.parse(date + 'T00:00:00Z') + (view === 'week' ? 7 : 1) * 86400000,
      );
    } else params[view] = 1;
    let active = true;
    api
      .get('/leads/calendar', { params })
      .then((r) => active && show(r.data))
      .catch(problem);
    return () => {
      active = false;
    };
  }, [date, view, segment, platform, campaignName, adSetName, adName, events, page]);
  return (
    <section className="panel calendar-panel">
      <div className="bar">
        <h3>My demos · IST</h3>
        {Object.entries({
          day: 'Day',
          week: '7 days',
          upcoming: 'Upcoming',
          pending: 'Needs outcome',
        }).map(([k, label]) => (
          <button
            key={k}
            className={view === k ? 'selected' : ''}
            onClick={() => {
              change(k);
              turn(1);
            }}
          >
            {label}
          </button>
        ))}
        {['day', 'week'].includes(view) && (
          <input
            aria-label="Calendar start"
            type="date"
            value={date}
            onChange={(e) => {
              if (e.target.value) set(e.target.value);
              turn(1);
            }}
          />
        )}
      </div>
      {!items.length && <p className="muted">No demos in this view</p>}
      {view === 'week' && (
        <div className="board">
          {Array.from({ length: 7 }, (_, i) =>
            day(Date.parse(date + 'T00:00:00Z') + i * 86400000),
          ).map((v) => (
            <div className="lane" key={v}>
              <h3>
                {new Date(v).toLocaleDateString('en-IN', {
                  timeZone: 'Asia/Kolkata',
                  weekday: 'short',
                  day: 'numeric',
                  month: 'short',
                })}
              </h3>
              {items
                .filter((d) => day(d.scheduledAt) === v)
                .map((d) => (
                  <button
                    className="cardLead"
                    key={d.id}
                    onClick={() => open(d.leadId, { tab: 'demos' })}
                  >
                    <b>{d.contact}</b>
                    <small>{fmt(d.scheduledAt)}</small>
                    <span style={{ color: d.color }}>{d.status}</span>
                  </button>
                ))}
            </div>
          ))}
        </div>
      )}
      {view !== 'week' &&
        items.map((d) => (
          <div className="bar" key={d.id}>
            <button onClick={() => open(d.leadId, { tab: 'demos' })}>
              {fmt(d.scheduledAt)} · {d.contact}
            </button>
            <span className="pill" style={{ color: d.color }}>
              {d.status}
            </span>
            <span>{d.address}</span>
            {/^https?:\/\//i.test(d.meetingLink) && (
              <a href={d.meetingLink} target="_blank" rel="noreferrer">
                Join meeting
              </a>
            )}
            <button
              onClick={() =>
                open(d.leadId, {
                  kind: 'status',
                  pipeline: 'demo',
                  demo: d,
                  statusId: d.statusId,
                  title: 'Demo outcome',
                })
              }
            >
              Outcome
            </button>
          </div>
        ))}
      {items[0]?.total > 25 && (
        <Pagination
          pageSize={25}
          totalItems={items[0].total}
          currentPage={page}
          onPageChange={turn}
        />
      )}
    </section>
  );
}
function Lane({ s, q, p, open, events, size }) {
  const [result, set] = useState({ leads: [] }),
    [page, turn] = useState(1);
  const field = p === 'calling' ? 'callStatusId' : 'demoStatusId';
  useEffect(() => {
    let active = true;
    if (q[field] && Number(q[field]) !== s.id) return;
    api
      .get('/leads', { params: { ...q, [field]: s.id, page, size } })
      .then(({ data }) => {
        if (!active) return;
        if (page > 1 && !data.leads.length) turn(Math.max(1, Math.ceil(data.total / size)));
        else set(data);
      })
      .catch(problem);
    return () => {
      active = false;
    };
  }, [q, s.id, page, events, field, size]);
  if ((q[field] && Number(q[field]) !== s.id) || (!s.isActive && !result.total))
    return null;
  return (
    <div
      className="lane"
      style={{ borderColor: s.color }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const id = Number(e.dataTransfer.getData('text/plain'));
        if (id && s.isActive)
          open(id, {
            kind: 'status',
            pipeline: p,
            statusId: s.id,
            title: 'Move to ' + s.name,
          });
      }}
    >
      <h3>
        {s.name}
        {!s.isActive && ' (archived)'}
        <span>{result.total || 0}</span>
      </h3>
      {result.leads.map((l) => (
        <article className="lead-card" key={l.id}>
          <button className="cardLead" draggable
            onDragStart={(e) => e.dataTransfer.setData('text/plain', l.id)}
            onClick={() => open(l.id)}>
            <b>{l.contactName}</b>
            <Received lead={l} />
            <small>
              {l.businessName} · {l.segment === 'clinic'
                ? l.customFields.facilityType === 'hospital' ? 'Hospital' : 'Clinic'
                : l.segment}
            </small>
            {l.phone}
            {l.customFields?.adName && <small className="grid-truncate">Ad · {l.customFields.adName}</small>}
            {l.customFields?.campaignName && <small className="grid-truncate">Campaign · {l.customFields.campaignName}</small>}
            <small>
              {(p === 'calling' ? l.caller : l.specialist) || 'Unassigned'} · {l.priority}
            </small>
            {l.nextFollowUpAt && fmt(l.nextFollowUpAt)}
          </button>
          <LeadNotes lead={l} open={open} />
          <button className="change-status"
            aria-label={'Change status for ' + l.contactName}
            onClick={() => open(l.id, {
              kind: 'status', pipeline: p, title: 'Change status', statusId: s.id,
            })}>
            Change status →
          </button>
        </article>
      ))}
      {result.total > size && (
        <div className="bar">
          <button disabled={page === 1} onClick={() => turn(page - 1)}>
            ←
          </button>
          {page}
          <button
            disabled={page * size >= result.total}
            onClick={() => turn(page + 1)}
          >
            →
          </button>
        </div>
      )}
    </div>
  );
}
export default function Leads() {
  const { segments, agents, events, user, connected, refresh, queues, adOptions = [] } =
    useWorkspace();
  const admin = user.role === 'admin',
    demo = user.role === 'demo_agent';
  const [params, nav] = useSearchParams(),
    search = params.toString();
  const { saveLeadPageSize, savingPageSize } = useAuth();
  const size = user.leadPageSize ?? DEFAULT_LEADS_PER_PAGE;
  const resize = next => saveLeadPageSize(next).catch(() =>
    toast.error('Could not save rows per page. Previous size restored.'));
  const { mode, columns, controls } = useLeadView();
  const [q, set] = useState({}),
    [p, pipeline] = useState(demo ? 'demo' : 'calling');
  const [page, turn] = useState(1),
    [data, show] = useState(null),
    [catalog, store] = useState({ statuses: [] });
  const [drawer, display] = useState(null),
    [selection, setSelection] = useState([]),
    [agent, assign] = useState(''),
    [bulkRole, setBulkRole] = useState(''),
    [move, transfer] = useState(true);
  // Follow-up queues are worked by due time. Every other view starts with the newest lead.
  const sort = q.sort || (['overdue', 'today'].includes(q.queue) || q.followUpDate ? 'followUp' : 'newest');
  const query = useMemo(() => ({ ...q, sort }), [q, sort]);
  const ids = selection.map(item=>item.id);
  const select = items => {
    setSelection(items.map(({id, segment})=>({id, segment})));
    assign('');
    if (!items.length) setBulkRole('');
  };
  const open = (id, initial) => display({ id, initial });
  useEffect(() => {
    const obj = Object.fromEntries(new URLSearchParams(search));
    if (obj.segment === 'hospital') obj.segment = 'clinic';
    display(obj.lead ? { id: obj.lead, initial: ['followUps','demos'].includes(obj.tab) ? { tab: obj.tab } : undefined } : null);
    delete obj.tab;
    delete obj.lead;
    set(obj);
    turn(1);
    select([]);
  }, [search]);
  const statuses = useCallback(async () => {
    try {
      store((await api.get('/statuses')).data);
    } catch (e) {
      problem(e);
    }
  }, []);
  useEffect(() => {
    statuses();
  }, [statuses, events]);
  useEffect(() => {
    if (mode === 'board') return;
    let active = true;
    const timer = setTimeout(
      () =>
        api
          .get('/leads', { params: { ...query, page, size } })
          .then((r) => {
            if (!active) return;
            if (page > 1 && !r.data.leads.length) turn(Math.max(1, Math.ceil(r.data.total / size)));
            else show(r.data);
          })
          .catch(problem),
      180,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, page, size, events, mode]);
  const ads = adOptions.filter(row => !q.segment || row.segment === q.segment);
  const adChoices = key => {
    const rows = ads.filter(row =>
      (key === 'campaignName' || !q.campaignName || row.campaignName === q.campaignName) &&
      (key !== 'adName' || !q.adSetName || row.adSetName === q.adSetName)
    );
    const values = new Set(rows.map(row => row[key]).filter(Boolean));
    if (q[key]) values.add(q[key]);
    return [...values].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  };
  const update = (k, v) => {
    const next = { ...q, [k]: v };
    if (k === 'queue' || k === 'followUpDate') delete next.sort;
    if (k === 'assignment' && v === 'unassigned') delete next.agent;
    if (k === 'agent' && v && q.assignment === 'unassigned') delete next.assignment;
    if (k === 'campaignName') delete next.adSetName;
    if (k === 'campaignName' || k === 'adSetName') delete next.adName;
    set(next);
    turn(1);
    select([]);
  };
  const field = (k) => ({
    value: q[k] || '',
    onChange: (e) => update(k, e.target.value),
  });
  const col = p === 'calling' ? 'callStatusId' : 'demoStatusId';
  const options = catalog.statuses.filter(
    (s) =>
      s.pipeline === p && (!q.segment || !s.segment || s.segment === q.segment),
  );
  const enabled = segments.filter((s) => s.enabled);
  const title =
    segments.find((s) => s.key === q.segment)?.label ||
    (admin ? 'All leads' : demo ? 'My demos' : 'Today');
  const website = q.segment === 'website';
  async function bulk(remove) {
    if (
      !window.confirm(
        remove ? 'Delete ' + ids.length + ' leads?' :
          'Set ' + (bulkRole || p) + ' agent for ' + ids.length + ' leads to ' +
          (agents.find(a=>String(a.id)===agent)?.name || (agent==='auto'?'Auto-assign':'Unassigned')) + '?',
      )
    )
      return;
    try {
      await api.post('/leads/bulk-' + (remove ? 'delete' : 'assign'), {
        ids,
        pipeline: bulkRole || p,
        agentId: agent === 'none' ? null : agent,
        move,
      });
      select([]);
      assign('');
      setBulkRole('');
      refresh();
      toast.success('Updated');
    } catch (e) {
      problem(e);
    }
  }
  async function download() {
    try {
      const r = await api.get('/leads/export', {
          params: q,
          responseType: 'blob',
        }),
        a = document.createElement('a');
      a.href = URL.createObjectURL(r.data);
      a.download = 'leads.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) {
      problem(e);
    }
  }
  const leads = data?.leads || [];
  const role = bulkRole || p;
  const pool = agents.filter(a => a.role === role + '_agent');
  const eligible = (a, segment) => !a.segments.length || a.segments.includes(segment);
  const available = pool.filter(a => selection.every(l => eligible(a, l.segment)));
  const canRotate = selection.every(l => segments.some(s => s.key === l.segment && s.auto)
    && pool.some(a => a.autoAssign && eligible(a, l.segment)));
  const canAssign = agent === 'none' || (agent === 'auto' ? canRotate : available.some(a => String(a.id) === agent));
  const otherPages = selection.filter(item => !leads.some(l => l.id === item.id));
  const rows = leads.map(l => (
    <LeadRow key={l.id} lead={l} columns={mode === 'table' ? columns : null}
      pipeline={p} catalog={catalog} open={open} selected={ids.includes(l.id)}
      toggle={checked => select(checked ? [...selection, l] : selection.filter(i => i.id !== l.id))} />
  ));
  const arrivals = q.segment ? segments.find(s => s.key === q.segment) : queues;
  const queueOptions = Object.entries({
          '': 'All leads',
          createdToday: 'New today · ' + (arrivals?.createdToday || 0),
          createdYesterday: 'Yesterday · ' + (arrivals?.createdYesterday || 0),
          createdWeek: 'Last 7 days · ' + (arrivals?.createdWeek || 0),
          hot: 'Website · untouched',
          ...(admin && (!q.segment || website) ? { breach: 'SLA breached' } : {}),
          ...(['contacted','interested','scheduled','sheetOnly','done'].includes(q.queue) ? {
            [q.queue]: { contacted: 'Contacted', interested: 'Interested', scheduled: 'Demo scheduled', sheetOnly: 'Sheet demo only', done: 'Demo done' }[q.queue],
          } : {}),
          overdue: 'Overdue',
          today: 'Due today',
          missed: 'Missed',
          new: 'Uncontacted',
          ...(admin ? {duplicates:'Duplicate phones'} : {}),
          won: 'Won',
          lost: 'Lost',
        });
  return (
    <section className="ws leads-page">
      <div className="bar">
        <h2>{title}</h2>
        {admin && q.agent && <button onClick={()=>update('agent','')}>
          {agents.find(a=>String(a.id)===q.agent)?.name || 'Selected owner'} ×
        </button>}
        <a className="jump-list" href="#lead-actions" onClick={e=>{
          e.preventDefault();
          document.getElementById('lead-actions')?.scrollIntoView({block:'start'});
        }}>View leads ↓</a>
        {website && (
          <small role="status">
            {connected ? (
              <>
                <span style={{ color: '#16a34a' }}>●</span> Live updates
              </>
            ) : (
              'Connecting…'
            )}
          </small>
        )}
        {admin && (
          <>
            <button onClick={download}>Export CSV</button>
            <button className="btn btn-primary" onClick={() => open('new')}>
              + Add lead
            </button>
          </>
        )}
      </div>
      {website && admin && (
        <div className="bar">
          <button
            className={q.origin === 'erp' ? 'selected' : ''}
            onClick={() => update('origin', q.origin === 'erp' ? '' : 'erp')}
          >
            ERP bookings only
          </button>
        </div>
      )}
      {!admin && queues && !q.segment && (
        <div className="metrics">
          {[
            [
              'hot',
              'Website · untouched',
              segments.find((s) => s.key === 'website')?.untouched || 0,
            ],
            ['overdue', 'Overdue', queues.overdue],
            ['today', 'Due today', queues.today],
            ['new', 'Uncontacted', queues.fresh],
          ].map(([k, title, n]) => (
            <button key={k} onClick={() => update('queue', k)}>
              {title}
              <strong
                style={{ color: k === 'overdue' && n ? '#e44b51' : undefined }}
              >
                {n}
              </strong>
            </button>
          ))}
        </div>
      )}
      <Agenda filters={q} open={open} filterLeads={(kind,date) => {
        const key = kind === 'demo' ? 'demoDate' : 'followUpDate';
        set({platform:q.platform,segment:q.segment,agent:q.agent,assignment:q.assignment,campaignName:q.campaignName,adName:q.adName,adSetName:q.adSetName,from:q.from,to:q.to,...(kind==='all'?{}:{[key]:date})});
        turn(1);
        select([]);
      }} />
      {demo && <Schedule {...{ open, events, campaignName: q.campaignName, adName: q.adName, adSetName: q.adSetName, platform: q.platform, segment: q.segment }} />}
      <div className="compact-filters" id="lead-actions">
        <label>Segment
          <select value={q.segment || ''} onChange={e=>nav(e.target.value ? {segment:e.target.value} : {})}>
            <option value="">All segments</option>
            {enabled.map(s=><option key={s.key} value={s.key}>{s.label} · {s.total || 0}</option>)}
          </select>
        </label>
        <label>Queue
          <select {...field('queue')}>
            {queueOptions.map(([k,v])=><option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>
      <div className="tabs lead-tabs">
        <button
          className={!q.segment ? 'selected' : ''}
          onClick={() => nav({})}
        >
          All
        </button>
        {enabled.map((s) => (
          <button
            className={q.segment === s.key ? 'selected' : ''}
            key={s.key}
            onClick={() => nav({ segment: s.key })}
          >
            {s.label} · {s.total || 0}
          </button>
        ))}
      </div>
      <div className="tabs lead-tabs">
        {queueOptions.map(([k, v]) => (
          <button
            className={(q.queue || '') === k ? 'selected' : ''}
            key={k}
            onClick={() => update('queue', k)}
          >
            {v}
          </button>
        ))}
      </div>
      <div className="panel lead-filters">
        <div className="bar filter-tools">
          <input
            style={{ flex: '1 1 230px' }}
            placeholder="Search name, business, phone or city"
            {...field('search')}
          />
          {admin && (
            <select
              aria-label="Pipeline"
              value={p}
              onChange={(e) => {
                pipeline(e.target.value);
                assign('');
                update(col, '');
              }}
            >
              <option value="calling">Calling</option>
              <option value="demo">Demo</option>
            </select>
          )}
          <StatusMenu options={options} label="Filter by status" current={q[col]}
            title={q[col] ? undefined : 'All statuses'} onPick={id=>update(col,id)} reset={()=>update(col,'')} />
          <PlatformFilter {...field('platform')} />
          <select aria-label="Priority" {...field('priority')}>
            <option value="">Any priority</option>
            {['hot', 'warm', 'cold'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
        <div className="bar assignment-filters">
          {admin && <>
            <label>Assignment
              <select {...field('assignment')}>
                <option value="">All leads</option>
                <option value="assigned">Assigned</option>
                <option value="unassigned">Unassigned</option>
                <optgroup label="Calling">
                  <option value="callingAssigned">Caller assigned</option>
                  <option value="callingUnassigned">No caller</option>
                </optgroup>
                <optgroup label="Demo">
                  <option value="demoAssigned">Demo agent assigned</option>
                  <option value="demoUnassigned">No demo agent</option>
                </optgroup>
              </select>
            </label>
            <label>Assigned to
              <select {...field('agent')}>
                <option value="">All agents</option>
                {['calling', 'demo'].map(role => (
                  <optgroup key={role} label={role === 'calling' ? 'Calling agents' : 'Demo agents'}>
                    {agents.filter(a => a.role === role + '_agent').map(a => (
                      <option key={a.id} value={a.id}>{a.name}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          </>}
          <label>Campaign name
            <select {...field('campaignName')} title={q.campaignName || 'All campaigns'}>
              <option value="">All campaigns</option>
              {adChoices('campaignName').map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label>Ad set name
            <select {...field('adSetName')}>
              <option value="">All ad sets</option>
              {adChoices('adSetName').map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label>Ad name
            <select {...field('adName')}>
              <option value="">All ads</option>
              {adChoices('adName').map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          {(q.campaignName || q.adSetName || q.adName) && (
            <button onClick={() => {
              set({ ...q, campaignName: '', adSetName: '', adName: '' });
              turn(1);
              select([]);
            }}>Reset ad filters</button>
          )}
            {admin && (q.assignment || q.agent) && (
              <button onClick={() => {
                set({ ...q, assignment: '', agent: '' });
                turn(1);
                select([]);
              }}>Reset assignment filters</button>
            )}
        </div>
        {['followUpDate','demoDate'].map(k => q[k] && (
          <button className="selected" key={k} onClick={()=>update(k,'')}>
            {k === 'demoDate' ? 'Demo' : 'Follow-up'} · {q[k]} ×
          </button>
        ))}
        <details>
          <summary style={{ cursor: 'pointer' }}>
            More filters · follow-up, dates, source and tags
          </summary>
          <div className="bar" style={{ marginTop: 12 }}>
            {Object.entries({
              followUpDate: 'Follow-up date',
              demoDate: 'Demo date',
              from: 'Created from',
              to: 'Through',
              tag: 'Tag',
              source: 'Source',
            }).map(([k, v]) => (
              <label key={k}>
                {v}
                <input
                  type={['tag', 'source'].includes(k) ? 'text' : 'date'}
                  {...field(k)}
                />
              </label>
            ))}
            <button
              onClick={() => {
                set({ segment: q.segment });
                turn(1);
                select([]);
              }}
            >
              Clear filters
            </button>
          </div>
        </details>
      </div>
      {!!ids.length && admin && (
        <div className="bar panel batch-assign">
          <b>{ids.length} selected</b>
          <select aria-label="Assignment role" value={bulkRole || p} onChange={e=>{setBulkRole(e.target.value);assign('');}}>
            <option value="calling">Calling agent</option>
            <option value="demo">Demo agent</option>
          </select>
          <select aria-label="Assign selected leads to" value={agent} onChange={e=>assign(e.target.value)}>
            <option value="">Choose agent</option>
            {available.map(a=>
              <option value={a.id} key={a.id}>{a.name}</option>)}
            {canRotate && <option value="auto">Auto-assign</option>}
            <option value="none">Unassigned</option>
          </select>
          <label>
            <input
              type="checkbox"
              checked={move}
              onChange={(e) => transfer(e.target.checked)}
            />{' '}
            Move pending follow-ups
          </label>
          {!available.length && <small>No single {role} agent covers all selected segments. {canRotate ? 'Use auto-assign or select one segment.' : 'Check team access or narrow your selection.'}</small>}
          <button disabled={!canAssign} onClick={() => bulk(false)}>Assign</button>
          <button className="urgent" onClick={() => bulk(true)}>
            Delete
          </button>
        </div>
      )}
      <div className="lead-toolbar">
        {controls}
        {q.queue !== 'duplicates' && <label>Sort
          <select value={sort} onChange={e => update('sort', e.target.value)}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="followUp">Follow-up due first</option>
          </select>
        </label>}
      </div>
      {mode === 'board' ? (
        <div className="board">
          {options.map((s) => (
            <Lane
              key={s.id + JSON.stringify(query)}
              {...{ q: query, s, p, open, events, size }}
            />
          ))}
        </div>
      ) : !data ? (
        <div className="skeleton" />
      ) : !leads.length ? (
        <div className="panel">{q.queue==='duplicates'?'No duplicate mobile numbers match these filters.':'No leads match this view.'}</div>
      ) : (
        <div className="lead-results">
          <div className="result-head" id="lead-list">
            {admin && <input type="checkbox" aria-label="Select page"
              checked={leads.every(l => ids.includes(l.id))}
              onChange={e => select(e.target.checked ? [...otherPages, ...leads] : otherPages)} />}
            <strong>{data.total} {data.total === 1 ? 'lead' : 'leads'}</strong>
            <span>{p === 'calling' ? 'Calling' : 'Demo'} pipeline</span>
          </div>
          {mode === 'table' ? <LeadTable columns={columns}>{rows}</LeadTable> : rows}
          <Pagination
            totalItems={data.total}
            currentPage={page}
            pageSize={size}
            onPageSizeChange={resize}
            savingPageSize={savingPageSize}
            onPageChange={turn}
            itemLabel="leads"
          />
        </div>
      )}
      {drawer && (
        <LeadDrawer
          showLead={open}
          key={drawer.id}
          {...drawer}
          segment={q.segment}
          changed={refresh}
          close={() => {
            display(null);
            if (params.has('lead')) {
              params.delete('lead');
              nav(params, { replace: true });
            }
          }}
          catalog={{ ...catalog, refresh: statuses }}
        />
      )}
    </section>
  );
}
