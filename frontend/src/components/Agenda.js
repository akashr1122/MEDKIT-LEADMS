import React, { useEffect, useState } from 'react';
import { HiOutlineCalendar, HiOutlineChevronLeft, HiOutlineChevronRight, HiOutlineClock } from 'react-icons/hi';
import { day, fmt, useWorkspace, problem } from '../context/Workspace';
import api from '../services/api';
import { ContactLinks } from './LeadDrawer';
import Pagination from './Pagination';
import './planner.css';

const shift = (date, n) => day(Date.parse(date + 'T00:00:00Z') + n * 86400000);
const label = date => new Date(date + 'T00:00Z').toLocaleDateString('en-IN', {
  weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata',
});
const amount = (number, label) => <span><b>{number}</b> {label}{number === 1 ? '' : 's'}</span>;
const extra = {overdue: 'Overdue', upcoming: 'All future', missed: 'Missed'};

export default function Agenda({ filters, open, filterLeads }) {
  const { events, user } = useWorkspace();
  const [view, choose] = useState('day');
  const [kind, select] = useState('all');
  const [page, turn] = useState(1);
  const [result, set] = useState(null);
  const [picked, pick] = useState('');
  const { agent, assignment, campaignName, adSetName, adName, segment, platform, from, to } = filters;
  const today = day(), tomorrow = shift(today, 1), date = picked || today;
  const daily = view === 'day';
  const admin = user.role === 'admin';
  const key = JSON.stringify([view, kind, date, page, agent, assignment, campaignName, adSetName, adName, segment, platform, from, to]);
  useEffect(() => {
    let active = true;
    api.get('/leads/agenda', { params: { view, kind, date, agent, assignment, campaignName, adSetName, adName, segment, platform, from, to, page, size: 5 } })
      .then(({ data }) => {
        if (!active) return;
        const last = Math.max(1, Math.ceil(data.total / 5));
        if (page > last) turn(last);
        else set({ ...data, key });
      })
      .catch((e) => { if (active) { set({key, error: true}); problem(e); } });
    return () => { active = false; };
  }, [events, view, kind, date, agent, assignment, campaignName, adSetName, adName, segment, platform, from, to, page, key]);
  const current = result?.key === key ? result : null;
  const counts = current?.counts;
  const linked = daily && (kind === 'demo' ? filters.demoDate === date :
    kind === 'follow' && filters.followUpDate === date);
  const changeDate = value => {
    if (linked && filterLeads) filterLeads(kind,value);
    pick(value === today ? '' : value);
    choose('day');
    turn(1);
  };
  const changeKind = value => {
    if (linked && filterLeads) filterLeads(value,date);
    choose('day'); select(value); turn(1);
  };
  return (
    <section className="panel planner" aria-label="Schedule planner">
      <header>
        <h3><HiOutlineCalendar /> {admin ? 'Team schedule' : 'My schedule'} <small>IST</small></h3>
        <div className="date-step">
          <button aria-label="Previous day" onClick={() => changeDate(shift(date,-1))}><HiOutlineChevronLeft /></button>
          <input aria-label="Schedule date" type="date" value={date}
            onChange={e => e.target.value && changeDate(e.target.value)} />
          <button aria-label="Next day" onClick={() => changeDate(shift(date,1))}><HiOutlineChevronRight /></button>
        </div>
      </header>
      <div className="plan-days">
        {[[today,'Today','today'],[tomorrow,'Tomorrow','tomorrow'],
          ...(date !== today && date !== tomorrow ? [[date,'Selected','']] : [])].map(([value, text, prefix]) => (
          <button key={value} aria-pressed={daily && date === value} onClick={() => changeDate(value)}>
            <span><b>{text}</b> {label(value)}</span>
            {counts && <span className="plan-totals">
              {amount(counts[prefix ? prefix+'Follow':'follow'], 'follow-up')}
              {amount(counts[prefix ? prefix+'Demo':'demo'], 'demo')}
            </span>}
          </button>
        ))}
      </div>
      <div className="plan-tools">
        {Object.entries({all:'All',follow:'Follow-ups',demo:'Demos'}).map(([k,text]) =>
          <button key={k} aria-pressed={daily && k===kind} onClick={()=>changeKind(k)}>{text}{' '}
            {counts && <b>{k==='all'?counts.follow+counts.demo:counts[k]}</b>}</button>)}
        <select aria-label="Other follow-up queues" value={daily ? '' : view}
          onChange={e=>{choose(e.target.value || 'day');turn(1);}}>
          <option value="">Other follow-ups</option>
          {Object.entries(extra).map(([k,text]) => <option key={k} value={k}>{text}</option>)}
        </select>
        {daily && kind !== 'all' && filterLeads && <button aria-pressed={linked} onClick={()=>filterLeads(linked?'all':kind,date)}>{linked?'Clear list filter ×':'Filter lead list →'}</button>}
      </div>
      {!daily && <h3>{extra[view]} follow-ups · {current?.total ?? '…'}</h3>}
      {!current ? <div className="skeleton" /> : current.error ?
        <p role="alert">Could not load this schedule.</p> : !current.total ?
        <p className="muted">No {daily ? {all:'pending follow-ups or demos',demo:'scheduled demos',follow:'pending follow-ups'}[kind]+' for '+label(date) : 'follow-ups in this view'}.</p> :
        current.items.map(f => {
          const demo = f.kind === 'demo';
          const time = new Date(f.dueAt).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'});
          return <article key={(f.kind||'follow')+f.id}>
            <div className="plan-time"><strong className={f.late ? 'late':''}><HiOutlineClock /> {daily ? (f.dueAt ? time.toUpperCase() : 'Time not set') : fmt(f.dueAt)}</strong>
              <small>{demo ? 'Demo' : f.type} {f.late && ' · overdue'}</small>
            </div>
            <button className="plan-name" onClick={() => open(f.leadId, demo && !f.dueAt ? {kind:'demo',title:'Set demo time',quick:true} : {tab:demo?'demos':'followUps'})}>
              {f.contactName || f.phone}
              <small>{demo ? 'Demo agent' : 'Owner'} · {f.agent || 'Unassigned'}</small>
            </button>
            <ContactLinks lead={f} />
            {!admin && !demo && <div className="bar">
              {['done','rescheduled'].map(status => {
                const title = status === 'done' ? 'Mark done' : 'Reschedule';
                return <button key={status} onClick={() => open(f.leadId, {
                  tab:'followUps',kind:'follow-update', followId:f.id,status,
                  title:title+' · '+f.type+' · '+fmt(f.dueAt),
                })}>{title}</button>;
              })}
            </div>}
          </article>;
        })}
      {current?.total > 5 && <Pagination totalItems={current.total} currentPage={page}
        pageSize={5} onPageChange={turn} itemLabel="tasks" />}
    </section>
  );
}
