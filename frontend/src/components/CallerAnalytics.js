import React, { useState } from 'react';

const percent = (n,d) => Number(d) ? (100*n/d).toFixed(1)+'%' : '—';
const metrics = [
  ['assigned','Assigned',''],['untouched','Uncontacted','new'],['withDemo','Demo booked','scheduled'],
  ['won','Won','won'],['lost','Lost','lost'],
];
export default function CallerAnalytics({ rows, link }) {
  const [sort, order] = useState('assigned');
  const [term, search] = useState('');
  const callers = rows.filter(a=>a.name.toLowerCase().includes(term.trim().toLowerCase()))
    .map(a=>({...a,conversion:a.assigned ? a.won/a.assigned : -1}))
    .sort((a,b)=>b[sort]-a[sort] || a.name.localeCompare(b.name));
  return <section className="caller-report">
    <div className="bar">
      <h3>Calling agent performance</h3>
      <input type="search" aria-label="Search callers" placeholder="Search callers" value={term} onChange={e=>search(e.target.value)}/>
      <select aria-label="Sort callers" value={sort} onChange={e=>order(e.target.value)}>
        {Object.entries({assigned:'Most assigned',calls:'Most calls',connected:'Most connected',overdue:'Most overdue',won:'Most wins',conversion:'Highest conversion'})
          .map(([k,label])=><option key={k} value={k}>{label}</option>)}
      </select>
    </div>
    <small>Dates filter lead creation. Lead counts reflect current ownership. Activity counts reflect work by each caller on the filtered leads.</small>
    {!callers.length && <p>No matching callers</p>}
    <div className="caller-grid">
      {callers.map(a=><article key={a.id} className="panel">
        <header><strong>{a.name}{!a.isActive && ' · Inactive'}</strong>
          <button onClick={link({agent:a.id})}>View leads →</button>
        </header>
        <div className="caller-counts">
          {metrics.map(([key,label,queue])=><button key={key} disabled={!Number(a[key])}
            onClick={link({agent:a.id,queue})}><span>{label}</span><b>{a[key]}</b></button>)}
        </div>
        <div className="conversion-line">Won / assigned <b>{percent(a.won,a.assigned)}</b></div>
        <progress value={Math.max(0,a.conversion)} max="1" aria-label={'Conversion for '+a.name}/>
        <dl>
          {Object.entries({'Calls logged':a.calls,'Connected':a.connected,'Connect rate':percent(a.connected,a.calls),
            'Interested':a.interested,'Demos booked':a.booked,'Avg first call':a.response==null?'—':a.response+' min',
            'Pending':a.pending,'Overdue':a.overdue,'Completed':a.finished,'Missed':a.missed})
            .map(([k,v],i)=><React.Fragment key={k}>{i===6 && <dt className="tasks-title">Follow-ups</dt>}
              <div className={k==='Overdue' && Number(v)>0?'late-tasks':''}><dt>{k}</dt><dd>{v}</dd></div></React.Fragment>)}
        </dl>
      </article>)}
    </div>
  </section>;
}
