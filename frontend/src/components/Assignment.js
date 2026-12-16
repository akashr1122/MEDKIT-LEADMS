import React, { useState } from 'react';
import { useWorkspace } from '../context/Workspace';

export default function Assignment({ l, submit, busy }) {
  const { agents, segments } = useWorkspace();
  const [previous] = useState({ calling: l.assignedCallingAgentId, demo: l.assignedDemoAgentId });
  const [choices, choose] = useState(previous);
  const [move, transfer] = useState(true);
  const updates = Object.fromEntries(Object.entries(choices).filter(([p,id]) => previous[p] !== id));
  const rotation = segments.find(s => s.key === l.segment)?.auto;
  return <form className="team-picker" onSubmit={e => {
    e.preventDefault();
    if (!busy && Object.keys(updates).length) submit('assign-team', { previous, ...updates, move });
  }}>
    <h3>Assign agents</h3>
    <small>Choose either or both roles. Only eligible agents are listed.</small>
    {['calling','demo'].map(p => {
      const pool = agents.filter(a => a.role === p+'_agent' && (!a.segments.length || a.segments.includes(l.segment)));
      const title = p === 'calling' ? 'Calling agent' : 'Demo agent';
      const current = p === 'calling' ? l.caller : l.specialist;
      return <fieldset key={p} className="agent-options" disabled={busy}>
        <legend>{title}</legend>
        <small>Current · {current || 'Unassigned'}</small>
        <div className="agent-list">
          {pool.map(a => <label key={a.id}>
            <input type="radio" name={p} checked={choices[p] === a.id} onChange={() => choose({...choices,[p]:a.id})}/>
            <span>{a.name}</span>
          </label>)}
          {!pool.length && <small>No active agents for this segment</small>}
        </div>
        <div className="agent-tools">
          {rotation && pool.some(a=>a.autoAssign) && <button type="button" aria-pressed={choices[p]==='auto'}
            onClick={()=>choose({...choices,[p]:'auto'})}>Auto-assign</button>}
          <button type="button" aria-pressed={choices[p]===null} onClick={()=>choose({...choices,[p]:null})}>Unassigned</button>
        </div>
      </fieldset>;
    })}
    {updates.demo !== undefined && <small>Upcoming scheduled demos will move with this assignment.</small>}
    <label className="move-tasks"><input type="checkbox" checked={move} onChange={e=>transfer(e.target.checked)}/> Move pending follow-ups</label>
    <button className="btn btn-primary save-action" disabled={busy || !Object.keys(updates).length}>
      {busy ? 'Saving…' : 'Save assignment'}
    </button>
  </form>;
}
