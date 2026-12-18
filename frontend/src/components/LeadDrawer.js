import { platformCode } from './Platform';
import Assignment from './Assignment';
import StatusMenu from '../components/StatusMenu';
import React, { useState, useEffect, useCallback } from 'react';
import { useWorkspace, fmt, day, problem } from '../context/Workspace';
import api from '../services/api';
import { toast } from 'react-toastify';
import Pagination from './Pagination';

const definitions = {
  clinic: {
    specialization: 'Specialization',
    doctors: 'Doctors #',
    software: 'Current software',
  },
  hospital: {
    beds: 'Beds #',
    departments: ['OPD', 'IPD', 'Lab', 'Pharmacy', 'Radiology'],
    doctors: 'Doctors #',
  },
  pharmacy: {
    storeType: ['Retail', 'Wholesale', 'Hospital'],
    licence: 'Drug licence',
    gst: ['Yes', 'No'],
    bills: 'Daily bills #',
    software: 'Billing software',
  },
  laboratory: {
    tests: 'Daily tests #',
    branches: 'Branches #',
    nabl: ['Yes', 'No'],
    lis: 'Current LIS',
  },
  radiology: {
    modalities: ['X-ray', 'USG', 'CT', 'MRI'],
    registered: ['Yes', 'No'],
  },
  website: {
    startsAt: 'Booked demo (IST)',
    bookingSource: ['booking_page', 'popup'],
    utm_source: 'UTM source',
    utm_campaign: 'UTM campaign',
  },
};
const titles = {
  registered: 'PC-PNDT registered',
  storeType: 'Store type',
  nabl: 'NABL',
  gst: 'GST',
  bookingSource: 'Booked from',
};
const friendly = (k) => titles[k] || k[0].toUpperCase() + k.slice(1);
const local = (v) =>
  v ? new Date(+new Date(v) + 19800000).toISOString().slice(0, 16) : '';
export function Agents({
  pipeline,
  segment,
  value,
  onChange,
  optional = true,
  auto = true,
}) {
  const { agents } = useWorkspace();
  return (
    <select
      aria-label={pipeline + ' agent'}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
    >
      {!optional && !auto && <option value="">Choose agent</option>}
      {optional && <option value="">Unassigned</option>}
      {auto && <option value="auto">Auto-assign</option>}
      {agents
        .filter(
          (a) =>
            a.role === pipeline + '_agent' &&
            (!segment || !a.segments.length || a.segments.includes(segment)),
        )
        .map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
    </select>
  );
}
export function ContactLinks({ lead: l }) {
  if (!l.phone) return null;
  const n = l.phoneNormalized || l.phone;
  return (
    <span
      className="bar"
      style={{ margin: 0 }}
      onClick={(e) => e.stopPropagation()}
    >
      <a href={'tel:' + n}>Call</a>
      <a
        href={'https://wa.me/' + n.replace(/\D/g, '')}
        target="_blank"
        rel="noreferrer"
      >
        WhatsApp
      </a>
      <button
        type="button"
        onClick={() =>
          navigator.clipboard
            .writeText(l.phone)
            .then(() => toast.success('Copied'))
            .catch(problem)
        }
      >
        Copy
      </button>
    </span>
  );
}
function Details({ l, submit, busy, open, showLead }) {
  const { user, segments } = useWorkspace(),
    admin = user.role === 'admin';
  const [d, set] = useState({ ...l, tags: (l.tags || []).join(', ') });
  const [lookup, setLookup] = useState(null);
  const phone = d.phone?.trim() || '';
  const matches = lookup?.phone === phone ? lookup.rows : [];
  useEffect(() => {
    if (!admin || phone === l.phone || phone.replace(/\D/g,'').length < 8) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const {data} = await api.post('/leads/phone-matches', {phone});
        if (live) setLookup({phone, rows:data.filter(row=>row.id!==l.id)});
      } catch {
        if (live) setLookup({phone, rows:[], unavailable:true});
      }
    }, 300);
    return () => {live=false;clearTimeout(timer);};
  }, [admin, phone, l.phone, l.id]);
  const input = (k) => ({
    value: d[k] ?? '',
    onChange: (e) => set({ ...d, [k]: e.target.value }),
  });
  const custom = d.customFields || {};
  const change = (k, v) =>
    set({
      ...d,
      customFields: k.startsWith('utm_')
        ? { ...custom, utm: { ...custom.utm, [k]: v } }
        : { ...custom, [k]: v },
    });
  const values = Object.entries({
    contactName: 'Contact name',
    businessName: 'Business name',
    phone: 'Phone',
    alternatePhone: 'Alternate phone',
    email: 'Email',
    city: 'City',
    state: 'State',
    address: 'Address',
    source: 'Source',
    tags: 'Tags, comma separated',
    needForClinic: 'Requirements',
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const body = Object.fromEntries(values.map(([k]) => [k, d[k] || '']));
        Object.assign(body, {
          priority: d.priority,
          segment: d.segment,
          tags: d.tags
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
          customFields: custom,
        });
        if (!l.id)
          Object.assign(body, {
            assignedCallingAgentId: d.assignedCallingAgentId,
            assignedDemoAgentId: d.assignedDemoAgentId,
          });
        submit(l.id ? 'edit' : 'create', body);
      }}
    >
      <fieldset
        disabled={user.role === 'demo_agent'}
        style={{ border: 0, padding: 0, minWidth: 0 }}
      >
        <div className="pair">
          <label>
            Segment
            <select
              disabled={!admin}
              value={d.segment}
              onChange={(e) =>
                set({
                  ...d,
                  segment: e.target.value,
                  customFields: custom.metaPlatform ? { metaPlatform: custom.metaPlatform } : {},
                  assignedCallingAgentId: 'auto',
                  assignedDemoAgentId: '',
                })
              }
            >
              {segments
                .filter((s) => s.enabled || s.key === d.segment)
                .map((s) => (
                  <option value={s.key} key={s.key}>
                    {s.label}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Priority
            <select disabled={!admin} {...input('priority')}>
              {['hot', 'warm', 'cold'].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
        </div>
        {(custom.adName || custom.campaignName || custom.adSetName) && (
          <dl className="ad-details" aria-label="Ad details">
            <dt>Ad name</dt><dd>{custom.adName || '—'}</dd>
            <dt>Campaign name</dt><dd>{custom.campaignName || '—'}</dd>
            <dt>Ad set name</dt><dd>{custom.adSetName || '—'}</dd>
          </dl>
        )}
        <div className="pair">
          <label>
            Platform
            <select disabled={!admin} value={platformCode(custom.metaPlatform)}
              onChange={e => change('metaPlatform', e.target.value)}>
              <option value="">Not specified</option>
              <option value="fb">Facebook</option>
              <option value="ig">Instagram</option>
              {custom.metaPlatform && !['fb','ig'].includes(platformCode(custom.metaPlatform)) &&
                <option value={platformCode(custom.metaPlatform)}>{custom.metaPlatform}</option>}
            </select>
          </label>
          {values.map(([k, v]) => (
            <label key={k}>
              {v}
              <input
                type={k === 'email' ? 'email' : k === 'phone' ? 'tel' : 'text'}
                disabled={!admin && ['source', 'tags'].includes(k)}
                required={['contactName', 'phone'].includes(k)}
                {...input(k)}
              />
              {k==='phone' && matches.length>0 && <small role="status" className="duplicate-label">Number already on file · {matches[0].phoneNormalized}</small>}
              {k==='phone' && lookup?.phone===phone && lookup.unavailable && <small>Number will be checked on save.</small>}
            </label>
          ))}
        </div>
        {matches.length>0 && <section className="panel phone-warning">
          <strong>Existing lead · {matches[0].phoneNormalized}</strong>
          {matches.map(row=><button type="button" key={row.id} onClick={()=>showLead(row.id)}>
            Open #{row.id} · {row.name} · {segments.find(s=>s.key===row.segment)?.label || row.segment} →
          </button>)}
          <small>{l.id?'Use another phone number to save this edit.':'Saving logs a repeat enquiry on the oldest match and marks it hot. No new lead will be created.'}</small>
        </section>}
        <h3>{segments.find((s) => s.key === d.segment)?.label} details</h3>
        {d.segment === 'clinic' && custom.metaRole && (
          <small>Meta form · {[custom.metaRole,
            Number.isFinite(Date.parse(custom.metaCreatedAt)) && fmt(custom.metaCreatedAt) + ' IST'
          ].filter(Boolean).join(' · ')}</small>
        )}
        <div className="pair">
          {d.segment === 'clinic' && (
            <label>
              Facility type
              <select
                disabled={!admin}
                value={custom.facilityType || 'clinic'}
                onChange={(e) => change('facilityType', e.target.value)}
              >
                <option value="clinic">Clinic</option>
                <option value="hospital">Hospital</option>
              </select>
            </label>
          )}
          {Object.entries(
            definitions[
              d.segment === 'clinic' && custom.facilityType === 'hospital'
                ? 'hospital'
                : d.segment
            ] || {},
          ).map(([k, label]) => {
            const value = k.startsWith('utm_') ? custom.utm?.[k] : custom[k];
            const multi = ['modalities', 'departments'].includes(k);
            return (
              <label key={k}>
                {Array.isArray(label) ? friendly(k) : label}
                {Array.isArray(label) ? (
                  <select
                    disabled={!admin}
                    multiple={multi}
                    value={value || (multi ? [] : '')}
                    onChange={(e) =>
                      change(
                        k,
                        multi
                          ? Array.from(e.target.selectedOptions, (x) => x.value)
                          : e.target.value,
                      )
                    }
                  >
                    {!multi && <option value="">Choose</option>}
                    {label.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    disabled={!admin}
                    type={
                      k === 'startsAt'
                        ? 'datetime-local'
                        : label.endsWith('#')
                          ? 'number'
                          : 'text'
                    }
                    min={label.endsWith('#') ? 0 : undefined}
                    value={k === 'startsAt' ? local(value) : value || ''}
                    onChange={(e) => change(k, e.target.value)}
                  />
                )}
              </label>
            );
          })}
        </div>
        {admin &&
          !l.id &&
          ['calling', 'demo'].map((p) => {
            const k =
              p === 'calling'
                ? 'assignedCallingAgentId'
                : 'assignedDemoAgentId';
            return (
              <label key={p}>
                {friendly(p)} agent
                <Agents
                  pipeline={p}
                  segment={d.segment}
                  value={d[k]}
                  onChange={(v) => set({ ...d, [k]: v })}
                />
              </label>
            );
          })}
        {user.role !== 'demo_agent' && (
          <button
            className="btn btn-primary"
            style={{ marginTop: 16 }}
            disabled={busy || (!!l.id && matches.length>0)}
          >
            {l.id ? 'Save details' : matches.length ? 'Log repeat enquiry' : 'Create lead'}
          </button>
        )}
      </fieldset>
      {l.id && (
        <div>
          <small>
            Created {fmt(l.createdAt)} · Updated {fmt(l.updatedAt)}
          </small>
          <small>Last activity {fmt(l.lastActivityAt)}</small>
        </div>
      )}
      {admin && l.id && (
        <div className="panel">
          <button type="button" onClick={() => open({kind:'assign-team'})}>Assign agents</button>
          <button
            type="button"
            className="urgent"
            onClick={() =>
              window.confirm('Delete lead and all history?') &&
              submit('delete', {})
            }
          >
            Delete lead
          </button>
        </div>
      )}
    </form>
  );
}
function Action({ l, action, submit, busy, catalog }) {
  const { chips, reasons, user, agents, segments } = useWorkspace();
  const nextId = segments.find(s=>s.key===l.segment)?.nextDemoAgentId;
  const nextAgent = agents.find(a=>a.id===nextId);
  const fixedAgent = user.role === 'demo_agent' || (user.role === 'calling_agent' && l.assignedDemoAgentId);
  const p = action.pipeline || 'calling',
    status = action.kind === 'status',
    demo = action.kind === 'demo',
    note = action.kind === 'note';
  const [b, set] = useState({
    pipeline: p,
    statusId: action.statusId || (action.kind === 'status' ? '' :
      (p === 'calling' ? l.callStatusId : l.demoStatusId)),
    demoId: action.demo?.id,
    durationMin: action.demo?.durationMin || 30,
    date: local(action.demo?.scheduledAt).slice(0, 10) || (l.sheet_row_id && l.demoDate===l.demoTime ? l.demoDate : ''),
    time: local(action.demo?.scheduledAt).slice(11, 16),
    followId: action.followId,
    status: action.status,
    type: 'call',
    mode: action.demo?.mode || 'online',
    meetingLink: action.demo?.meetingLink || '',
    address: action.demo?.address || '',
    demoAgentId: l.assignedDemoAgentId || 'auto',
  });
  const [reason, choose] = useState(''),
    [custom, add] = useState(!!action.custom),
    [adding, setAdding] = useState(false),
    [newName, name] = useState('');
  const input = (k) => ({
    value: b[k] || '',
    onChange: (e) => set({ ...b, [k]: e.target.value }),
  });
  const options = catalog.statuses.filter(
    (s) =>
      s.pipeline === p && s.isActive && (!s.segment || s.segment === l.segment),
  );
  const selected = options.find((s) => s.id === Number(b.statusId));
  const reschedule = status && p === 'demo' && selected?.code === 'Rescheduled';
  const booking = status && selected?.code === 'Demo Scheduled';
  const meeting = !custom && (demo || reschedule || booking);
  const canAdd = user.role === 'admin' || catalog.agentsCanAddStatus;
  const rules = status && selected ? [selected] : [];
  if (meeting) rules.push(...catalog.statuses.filter((s) =>
    s.pipeline === 'demo' && (s.code === 'Demo Scheduled' ||
      ((reschedule || action.demo) && s.code === 'Rescheduled'))));
  async function createStatus() {
    if (!newName.trim() || adding) return;
    setAdding(true);
    try {
      const { data } = await api.post('/statuses', { name: newName.trim(), pipeline: p });
      await catalog.refresh();
      set((old) => ({ ...old, statusId: data.id }));
      name('');
      add(false);
      toast.success('Status added · ' + data.name);
    } catch (e) {
      problem(e);
    } finally {
      setAdding(false);
    }
  }
  const needsNote = note || rules.some((s) => s?.requiresNote);
  const needsFollow = rules.some((s) => s?.requiresFollowUp);
  const due =
    needsFollow ||
    (!demo &&
      !reschedule &&
      !note &&
      (status ||
        action.kind !== 'follow-update' ||
        action.status === 'rescheduled'));
  return (
    <form
      className="panel action-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy || custom) return;
        if (meeting && Date.parse(b.date + 'T' + b.time + ':00+05:30') <= Date.now()) {
          toast.error('Choose a future demo time in IST');
          return;
        }
        submit(reschedule ? 'demo' : action.kind, {
          ...b,
          ...(meeting ? {
            scheduledAt: b.date + 'T' + b.time,
            meetingLink: b.mode === 'online' ? b.meetingLink : '',
            address: b.mode === 'in_person' ? b.address : '',
          } : {}),
          lostReason: [reason, b.lostReason].filter(Boolean).join(' · '),
        });
      }}
    >
      <h3>{action.title}</h3>
      {status && (
        <>
          <div className="status-picker">
            <div style={{flex:1,minWidth:0}}>
              <strong>{p === 'demo' ? 'Demo status' : 'Call status'}</strong>
              <StatusMenu label={p === 'demo' ? 'Demo status' : 'Call status'} options={options}
                current={selected?.id} onPick={id=>{add(false);set({...b,statusId:id});}}
                add={canAdd ? ()=>add(true) : null} />
            </div>
            {canAdd && <button type="button" className="add-status" title="Add custom status"
              aria-label="Add custom status" aria-expanded={custom}
              onClick={() => add(!custom)}>+</button>}
          </div>
          {custom && (
            <div className="custom-status">
              <label>New {p} status
                <input autoFocus maxLength={100} placeholder="New status name" value={newName}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); createStatus(); } }}
                  onChange={e => name(e.target.value)} />
              </label>
              <div className="bar">
                <button type="button" className="btn btn-primary" disabled={adding || !newName.trim()}
                  onClick={createStatus}>Add & select</button>
                <button type="button" onClick={() => add(false)}>Cancel</button>
              </div>
            </div>
          )}
          {selected?.outcome === 'lost' && (
            <div className="pair">
              <label>
                Lost reason
                <select
                  required
                  value={reason}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">Choose reason</option>
                  {reasons.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label>
                Details
                <input {...input('lostReason')} />
              </label>
            </div>
          )}
        </>
      )}
      {meeting && (
        <fieldset className="meeting-fields">
          <legend>Demo details · IST</legend>
          <div className="date-shortcuts">
            {['Today','Tomorrow'].map((text,i) => {
              const date = day(Date.now()+i*86400000);
              return <button key={text} type="button" className={b.date===date?'selected':''}
                onClick={()=>set({...b,date})}>{text}</button>;
            })}
            {b.date && b.time && <small>{fmt(b.date+'T'+b.time+':00+05:30')} IST</small>}
          </div>
          {action.demo && <small>Current appointment · {fmt(action.demo.scheduledAt)}</small>}
          <div className="pair">
            <label>Date
              <input required type="date" min={local(new Date()).slice(0, 10)} {...input('date')} />
            </label>
            <label>Time
              <input required type="time" {...input('time')} />
            </label>
          </div>
          <div className="demo-owner">
            <strong>Demo agent</strong>
            {fixedAgent ? <p>{user.role === 'demo_agent' ? user.name + ' · You' : l.specialist + ' · Already assigned'}</p> :
              <>
                <Agents pipeline="demo" segment={l.segment} optional={false} auto={!!nextAgent}
                  value={b.demoAgentId === 'auto' && !nextAgent ? '' : b.demoAgentId}
                  onChange={v => set({ ...b, demoAgentId: v })} />
                {b.demoAgentId === 'auto' && <small>{nextAgent ?
                  'Next in rotation · ' + nextAgent.name + ' · Assigned on save' :
                  'Auto-assign unavailable. Choose an eligible demo agent.'}</small>}
              </>}
          </div>
          <div className="pair">
            <label>
              Mode
              <select {...input('mode')}>
                <option value="online">Online</option>
                <option value="in_person">In person</option>
                <option value="phone">Phone</option>
              </select>
            </label>
            <label>
              Minutes
              <input
                type="number"
                min="5"
                max="480"
                placeholder="30"
                {...input('durationMin')}
              />
            </label>
          </div>
          {b.mode === 'online' && (
            <label>
              Meeting link
              <input type="url" {...input('meetingLink')} />
            </label>
          )}
          {b.mode === 'in_person' && (
            <label>
              Address
              <input {...input('address')} />
            </label>
          )}
          <small>Saving adds the meeting to the demo agent’s calendar and sends an in-app notification.</small>
        </fieldset>
      )}
      <label>
        {status ? 'What did the customer say?' : 'Note'}
        {needsNote && ' *'}
        <textarea placeholder="Add a short remark…" required={needsNote} {...input('note')} />
      </label>
      {status && (
        <div className="tabs remark-chips">
          {chips.map((c) => (
            <button
              type="button"
              key={c}
              onClick={() =>
                set({ ...b, note: [b.note, c].filter(Boolean).join(' · ') })
              }
            >
              {c}
            </button>
          ))}
        </div>
      )}
      {due && (
        <div className="pair">
          <label>
            Follow-up · IST {(!status || needsFollow) && '*'}
            <input
              type="datetime-local"
              aria-label="Follow-up time in IST"
              required={!status || needsFollow}
              {...input('dueAt')}
            />
            <span className="date-shortcuts">
              {['Today','Tomorrow'].map((text,i) =>
                <button key={text} type="button" onClick={()=>set({...b,
                  dueAt: day(Date.now()+i*86400000)+'T'+(b.dueAt?.slice(11,16) || (i?'10:00':local(Date.now()+900000).slice(11,16))),
                })}>{text}</button>)}
            </span>
          </label>
          {action.kind !== 'follow-update' && (
            <label>
              Type
              <select {...input('type')}>
                {['call', 'whatsapp', 'demo', 'visit', 'email'].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      <button
        disabled={busy || custom || (status && !selected) ||
          (meeting && !fixedAgent && b.demoAgentId === 'auto' && !nextAgent)}
        className="btn btn-primary save-action"
      >
        {busy ? 'Saving…' : meeting ? (reschedule || (action.demo && demo) ? 'Reschedule demo' : 'Schedule demo') : status ? 'Update status' : 'Save'}
      </button>
    </form>
  );
}
export default function LeadDrawer({
  showLead,
  id,
  segment,
  close,
  changed,
  catalog,
  initial,
}) {
  const { user, segments } = useWorkspace();
  const [data, show] = useState(null),
    [tab, go] = useState(initial?.tab || 'details'),
    [page, turn] = useState(1),
    [action, act] = useState(initial?.kind ? initial : null),
    [busy, lock] = useState(false);
  const load = useCallback(async () => {
    if (id === 'new') {
      show({
        lead: {
          segment:
            segment ||
            segments.find((s) => s.key === 'clinic' && s.enabled)?.key ||
            segments.find((s) => s.enabled)?.key,
          source: 'manual',
          priority: 'warm',
          assignedCallingAgentId: 'auto',
        },
      });
      return;
    }
    try {
      show(
        (await api.get('/leads/' + id, { params: { page, tab, size: 10 } }))
          .data,
      );
    } catch (e) {
      problem(e);
    }
  }, [id, page, tab, segment, segments]);
  useEffect(() => {
    load();
  }, [load]);
  const l = data?.lead;
  function select(k) {
    go(k);
    turn(1);
    act(null);
  }
  async function submit(kind, b) {
    lock(true);
    try {
      if (kind === 'create') {
        const { data: r } = await api.post('/leads', b);
        if (r.duplicate) {
          toast.info('Repeat enquiry logged on lead #'+r.lead.id+'. No duplicate created.');
          changed();
          showLead(r.lead.id);
          return;
        }
      } else if (kind === 'delete') await api.delete('/leads/' + id);
      else
        await api.patch(
          '/leads/' + id + (kind === 'edit' ? '' : '/' + kind),
          b,
        );
      const scheduled = b?.scheduledAt && ['demo', 'status'].includes(kind);
      if (!scheduled) toast.success('Saved');
      changed();
      if (['delete', 'create'].includes(kind) || (initial?.quick && action)) {
        close();
        return;
      }
      act(null);
      turn(1);
      await load();
    } catch (e) {
      problem(e);
    } finally {
      lock(false);
    }
  }
  const open = (a) => {
    act(a);
    document.querySelector('.ws .drawer')?.scrollTo(0, 0);
  };
  const rows = data?.[tab] || [];
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <aside className="drawer" role="dialog" aria-label="Lead detail">
        <div className="bar">
          <h2>{l?.contactName || 'New lead'}</h2>
          <button onClick={close}>Close</button>
        </div>
        {!l ? (
          <div className="skeleton" />
        ) : (
          <>
            {l.id && (
              <>
                <small>
                  {l.businessName} · {l.phone} ·{' '}
                  {segments.find((s) => s.key === l.segment)?.label ||
                    l.segment}
                </small>
                {l.sheet_row_id && l.demoDate && l.demoTime===l.demoDate && <small>Demo · {l.demoDate} · Time not set</small>}
                <ContactLinks lead={l} />
                {!action && <>
                <div className="tabs">
                  <span className="pill" style={{ color: l.callColor }}>
                    {l.callStatus}
                  </span>
                  <span className="pill" style={{ color: l.demoColor }}>
                    {l.demoStatus}
                  </span>
                </div>
                <small>
                  {l.caller || 'Unassigned caller'} ·{' '}
                  {l.specialist || 'Unassigned demo agent'}
                </small>
                {l.lostReason && <small>Lost · {l.lostReason}</small>}
                <nav className="tabs">
                  {Object.entries({
                    details: 'Details',
                    activities: 'Timeline',
                    followUps: 'Follow-ups',
                    demos: 'Demos',
                  }).map(([k, v]) => (
                    <button
                      key={k}
                      className={tab === k && !action ? 'selected' : ''}
                      onClick={() => select(k)}
                    >
                      {v}
                    </button>
                  ))}
                </nav>
                <div className="tabs">
                  {user.role === 'admin' && <button onClick={()=>open({kind:'assign-team'})}>Assign agents</button>}
                  {user.role !== 'demo_agent' && (
                    <button
                      onClick={() =>
                        open({ kind: 'status', title: 'Update call status' })
                      }
                    >
                      Update status
                    </button>
                  )}
                  <button
                    onClick={() =>
                      open({ kind: 'follow', title: 'Schedule follow-up' })
                    }
                  >
                    + Follow-up
                  </button>
                  <button
                    onClick={() =>
                      open({ kind: 'demo', title: 'Schedule demo' })
                    }
                  >
                    Schedule demo
                  </button>
                  <button
                    onClick={() => open({ kind: 'note', title: 'Add note' })}
                  >
                    + Note
                  </button>
                  {user.role !== 'calling_agent' && (
                    <button
                      onClick={() =>
                        open({
                          kind: 'status',
                          pipeline: 'demo',
                          title: 'Demo outcome',
                          demo: data.demos[0],
                        })
                      }
                    >
                      Demo status
                    </button>
                  )}
                  {user.role === 'demo_agent' && (
                    <button
                      onClick={() =>
                        open({
                          kind: 'handback',
                          title: 'Return to calling agent',
                        })
                      }
                    >
                      Hand back
                    </button>
                  )}
                </div>
                </>}
                {action && <button className="back-details" onClick={() => select(tab)}>← Lead details</button>}
              </>
            )}
             {action?.kind === 'assign-team' && user.role === 'admin' ? (
              <Assignment {...{l,submit,busy}} />
            ) : action ? (
              <Action
                key={JSON.stringify(action)}
                {...{ l, action, submit, busy, catalog }}
              />
            ) : tab === 'details' ? (
              <Details key={l.updatedAt} {...{ l, submit, busy, open, showLead }} />
            ) : (
              <>
                {!rows.length && <p>No records yet</p>}
                {rows.map((r) =>
                  tab === 'activities' ? (
                    <div key={r.id} className="timeline">
                      <small>
                        {fmt(r.createdAt)} · {r.actor || 'System'}
                      </small>
                      <b>{r.type.replaceAll('_', ' ')}</b>
                      <div>
                        {[r.fromValue, r.toValue]
                          .filter(Boolean)
                          .map((v) =>
                            /^\d{4}-\d{2}-\d{2}T/.test(v) ? fmt(v) : v,
                          )
                          .join(' → ')}
                      </div>
                      <p>{r.note}</p>
                    </div>
                  ) : tab === 'followUps' ? (
                    <div className="panel" key={r.id}>
                      <h3>
                        {r.type} · {r.status}
                      </h3>
                      <p>
                        {fmt(r.dueAt)} · {r.agent}
                      </p>
                      <p>{r.outcomeNote}</p>
                      {['pending', 'missed'].includes(r.status) && (user.role === 'admin' || user.id === r.assignedToId) && (
                        <div className="tabs">
                          {['done', 'rescheduled', 'cancelled'].map((s) => (
                            <button
                              key={s}
                              onClick={() =>
                                open({
                                  kind: 'follow-update',
                                  status: s,
                                  followId: r.id,
                                  title: 'Mark ' + s,
                                })
                              }
                            >
                              {friendly(s)}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="panel" key={r.id}>
                      <h3>
                        {fmt(r.scheduledAt)} · {r.mode}
                      </h3>
                      <p>
                        {r.status} · {r.agent} · {r.rescheduleCount} reschedules
                      </p>
                      <p>{r.address || r.outcomeNote}</p>
                      {/^https?:\/\//i.test(r.meetingLink) && (
                        <a
                          target="_blank"
                          rel="noreferrer"
                          href={r.meetingLink}
                        >
                          Join meeting ↗
                        </a>
                      )}
                      <div className="tabs">
                        {user.role !== 'calling_agent' && (
                          <button
                            onClick={() =>
                              open({
                                kind: 'status',
                                pipeline: 'demo',
                                demo: r,
                                statusId: r.statusId,
                                title: 'Demo outcome',
                              })
                            }
                          >
                            Log outcome
                          </button>
                        )}
                        <button
                          onClick={() =>
                            open({
                              kind: 'demo',
                              title: 'Reschedule demo',
                              demo: r,
                            })
                          }
                        >
                          Reschedule
                        </button>
                      </div>
                    </div>
                  ),
                )}
                {rows[0]?.total > 10 && (
                  <Pagination
                    totalItems={rows[0].total}
                    currentPage={page}
                    onPageChange={turn}
                    pageSize={10}
                    pageSizeOptions={[10]}
                    onPageSizeChange={() => {}}
                  />
                )}
              </>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
