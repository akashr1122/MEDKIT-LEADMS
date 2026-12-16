import React, { useEffect, useState } from 'react';
import { day, useWorkspace } from '../context/Workspace';
import api from '../services/api';
import './caller-activity.css';

const presets = {Today:[0,0], Yesterday:[1,1], 'Last 7 days':[6,0], 'Last 30 days':[29,0]};
const callColumns = { calls:'Calls logged', connected:'Connected', rate:'Connect rate', booked:'Demos scheduled', pending:'Pending due', outstanding:'All pending' };
const format = date => new Date(date+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
function Counts({row,columns}) {
  return Object.entries(columns).map(([key,title])=>
    <td key={key} data-label={title}>{key === 'rate' ? (row.calls ? Math.round(100*row.connected/row.calls)+'%' : '—') : row[key]}</td>);
}

export default function CallerActivity({member, platform}) {
  const demo = member?.role === 'demo_agent';
  const memberId = member?.id;
  const heading = demo ? 'Demo activity' : member?.role === 'admin' ? 'Admin activity' : 'Calling agent activity';
  const columns = demo ? {appointments:'Appointments',delivered:'Delivered',absent:'No-show',cancelled:'Cancelled',pending:'Pending due',outstanding:'All pending'} : callColumns;
  const {segments,events} = useWorkspace();
  const [preset, pick] = useState('Today');
  const [custom, edit] = useState({from:day(),to:day()});
  const [segment, filter] = useState('');
  const [caller, select] = useState('');
  const [result, show] = useState(null);
  const [retry, reload] = useState(0);
  const [from,to] = presets[preset]?.map(n=>day(new Date(Date.now()-n*86400000))) || [custom.from,custom.to];
  const valid = from && to && from <= to;
  const key = [from,to,segment,memberId,platform].join('/');
  useEffect(()=>{
    if (!valid) return;
    let active = true;
    api.get('/leads/caller-activity',{params:{from,to,segment,platform,member:memberId}})
      .then(({data})=>{if(active) show({key,rows:data.rows});})
      .catch(()=>{if(active) show({key,error:true});});
    return ()=>{active=false;};
  },[from,to,segment,key,valid,events,retry,memberId,platform]);
  const rows = result?.key === key ? result.rows : null;
  const visible = rows?.filter(r=>!caller || String(r.id)===caller) || [];
  const totals = Object.fromEntries(Object.keys(columns).filter(k=>k!=='rate')
    .map(k=>[k,visible.reduce((sum,r)=>sum+r[k],0)]));
  return <section className="panel daily-calls" aria-label={heading}>
    <header><h3>{heading}</h3>
      <span>{valid && (from===to ? format(from) : format(from)+' – '+format(to))} · IST</span>
    </header>
    <div className="activity-controls">
      <div className="periods">
        {[...Object.keys(presets),'Custom'].map(label=><button key={label} aria-pressed={label===preset}
          onClick={()=>{if(label==='Custom' && preset!==label) edit({from,to});pick(label);}}>{label}</button>)}
      </div>
      <select aria-label="Activity segment" value={segment} onChange={e=>{filter(e.target.value);select('');}}>
        <option value="">All segments</option>
        {segments.map(s=><option key={s.key} value={s.key}>{s.label}</option>)}
      </select>
      {!member && <select aria-label="Activity caller" value={caller} onChange={e=>select(e.target.value)}>
        <option value="">All callers</option>
        {(rows||[]).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
      </select>}
    </div>
    {preset==='Custom' && <div className="activity-dates">
      {['from','to'].map(k=><label key={k}>{k==='from'?'Activity from':'Activity through'}
        <input type="date" value={custom[k]} onChange={e=>edit({...custom,[k]:e.target.value})}/>
      </label>)}
    </div>}
    {!valid ? <p role="alert">Choose both dates with the start on or before the end.</p> :
      result?.key===key && result.error ? <p role="alert">Could not load activity. <button onClick={()=>reload(retry+1)}>Retry</button></p> :
      !rows ? <p role="status">Loading activity…</p> : !visible.length ? <p>No callers found.</p> :
      <table aria-label={member ? 'Member results' : 'Daily caller results'}>
        <thead><tr><th>{member ? 'Member' : 'Calling agent'}</th>{Object.values(columns).map(label=><th key={label}>{label}</th>)}</tr></thead>
        <tbody>{visible.map(r=><tr key={r.id}><th scope="row">{r.name}{!r.isActive && ' · Inactive'}</th><Counts columns={columns} row={r}/></tr>)}</tbody>
        {visible.length>1 && <tfoot><tr><th scope="row">Team total</th><Counts columns={columns} row={totals}/></tr></tfoot>}
      </table>}
    <small>{demo ? 'Appointments use the scheduled date and show current outcomes.' : 'Calls and new demo bookings count on the day they are logged, including work on older leads.'} Pending due counts open follow-ups due in this period. All pending includes every due date.</small>
  </section>;
}
