import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import CallerActivity from './CallerActivity';
import api from '../services/api';
import { useWorkspace } from '../context/Workspace';

export default function MemberReport({member,close}) {
  const dialog = useRef(null);
  const [stats, set] = useState(null);
  const {events} = useWorkspace();
  const admin = member.role === 'admin';
  useEffect(()=>{
    const el = dialog.current;
    el.showModal();
    return ()=>el.close();
  },[]);
  useEffect(()=>{
    if(admin) return;
    let live = true;
    api.get('/leads/stats',{params:{agent:member.id}}).then(({data})=>{
      if(live) set({assigned:data.totalLeads,won:data.segments.reduce((sum,s)=>sum+s.won,0),
        lost:data.segments.reduce((sum,s)=>sum+s.lost,0)});
    }).catch(()=>{if(live) set({error:true});});
    return ()=>{live=false;};
  },[member.id,events,admin]);
  return <dialog ref={dialog} aria-label={'Analytics for '+member.name} className="ws member-report"
    onCancel={close} onClick={e=>{if(e.target===dialog.current) close();}}>
    <div>
      <div className="bar"><h2>{member.name}</h2><button onClick={close}>Close</button></div>
      <small>{member.role.replaceAll('_',' ')} · {member.isActive?'Active':'Inactive'}</small>
      <CallerActivity member={member}/>
      {!admin && <><div className="bar"><h3>Currently assigned leads</h3>
        <Link to={'/admin/leads?agent='+member.id}>View leads →</Link></div>
        {stats?.error ? <p>Lead counts unavailable</p> : stats && <div className="metrics">
          {Object.entries({Assigned:stats.assigned,Won:stats.won,Lost:stats.lost,Conversion:stats.assigned?Math.round(100*stats.won/stats.assigned)+'%':'—'})
            .map(([name,n])=><div className="panel" key={name}><small>{name}</small><strong>{n}</strong></div>)}
        </div>}
      </>}
    </div>
  </dialog>;
}
