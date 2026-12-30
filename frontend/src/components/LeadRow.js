import { fieldText } from './leadColumns';
import Platform from './Platform';
import StatusMenu from '../components/StatusMenu';
import React from 'react';
import { HiOutlinePencilAlt, HiOutlineUserAdd, HiOutlineCalendar, HiOutlineClock, HiOutlinePhone, HiOutlinePlus, HiOutlineClipboardCopy } from 'react-icons/hi';
import { FaWhatsapp } from 'react-icons/fa';
import { toast } from 'react-toastify';
import { day, fmt, useWorkspace, problem } from '../context/Workspace';

export function Received({ lead }) {
  if (!lead.arrivedAt) return null;
  const again = Date.parse(lead.arrivedAt) - Date.parse(lead.createdAt) > 60000;
  return (
    <small className="received">
      {day(lead.arrivedAt) === day() && <b className={again ? 'again' : ''}>{again ? 'REPEAT' : 'NEW'}</b>}
      {again ? 'Enquired again' : 'Received'} {fmt(lead.arrivedAt)}
    </small>
  );
}

export function LeadNotes({ lead, open, compact }) {
  const [expanded, expand] = React.useState(false);
  const notes = [...(lead.recentNotes || [])];
  for (const [label, value] of [['Call', lead.notes], ['Demo', lead.demoNotes]]) {
    const note = value?.trim();
    if (note && !notes.some(n => n.note === note)) notes.push({ id: label, actor: label, note });
  }
  if (!notes.length) return compact ? <small>—</small> : null;
  if (compact && !expanded) return (
    <button className="grid-note" aria-expanded="false"
      onClick={e => { e.stopPropagation(); expand(true); }}>
      <span>{notes[0].note}</span>
      <small>{notes[0].actor || 'Note'} · Expand</small>
    </button>
  );
  const more = compact || notes.length > 1 || notes[0].note.length > 150 || notes[0].note.includes('\n');
  return (
    <section className="lead-notes" onClick={e => e.stopPropagation()}>
      <div className="note-heading">
        <strong>Notes</strong>
        {more && <button aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? 'Show less' : 'Show more'}
        </button>}
        <button onClick={() => open(lead.id, { tab: 'activities' })}>Timeline →</button>
      </div>
      {(expanded ? notes : notes.slice(0, 1)).map(n => (
        <div key={n.id}>
          <small>{[n.actor, n.createdAt && fmt(n.createdAt)].filter(Boolean).join(' · ')}</small>
          <p>{!expanded && n.note.length > 150 ? n.note.slice(0, 150) + '…' : n.note}</p>
        </div>
      ))}
    </section>
  );
}

export default function LeadRow({ lead, pipeline, catalog, open, selected, toggle, columns }) {
  const { user, sla, segments } = useWorkspace();
  const admin = user.role === 'admin';
  const isDemo = pipeline === 'demo';
  const website = lead.segment === 'website';
  const fields = lead.customFields || {};
  const age = Math.max(0, Math.floor((Date.now() - Date.parse(lead.bookedAt || lead.createdAt)) / 60000));
  const late = website && !lead.firstCalledAt && age >= sla;
  const label = lead.segment === 'clinic' ? (fields.facilityType === 'hospital' ? 'Hospital' : 'Clinic')
    : segments.find(s => s.key === lead.segment)?.label || lead.segment;
  const phone = lead.phoneNormalized || lead.phone;
  const title = lead.contactName || lead.businessName || phone;
  const current = isDemo ? lead.demoStatus : lead.callStatus;
  const options = catalog.statuses.filter(s => s.isActive && s.pipeline === pipeline && (!s.segment || s.segment === lead.segment));
  const canAdd = admin || catalog.agentsCanAddStatus;
  const update = (statusId, custom = false) => open(lead.id, {
    kind: 'status', pipeline, statusId, custom, quick: true,
    demo: isDemo ? lead.nextDemo : undefined,
    title: isDemo ? 'Update demo status' : 'Update call status',
  });
  const appointment = lead.nextDemo;
  const meeting = () => {
    if (appointment) {
      if (appointment.source === 'website') return open(lead.id, { tab: 'demos' });
      return open(lead.id, { kind: 'demo', title: 'Reschedule demo', demo: appointment, quick: true });
    }
    const scheduled = catalog.statuses.find(s => s.pipeline === 'calling' && s.code === 'Demo Scheduled');
    if (!isDemo && scheduled) update(scheduled.id);
    else open(lead.id, { kind: 'demo', title: 'Schedule demo', quick: true });
  };
  const details = [lead.businessName, lead.city].filter(Boolean).join(' · ');
  const contact = phone && <div className="contact-tools" onClick={e => e.stopPropagation()}>
            <a href={'tel:' + phone} aria-label={'Call ' + title}><HiOutlinePhone />{lead.phone}</a>
            <a href={'https://wa.me/' + phone.replace(/\D/g, '')} target="_blank" rel="noreferrer"
              title="WhatsApp" aria-label={'WhatsApp ' + title}><FaWhatsapp /></a>
            <button title="Copy number" aria-label={'Copy number for ' + title}
              onClick={() => navigator.clipboard.writeText(lead.phone).then(() => toast.success('Copied')).catch(problem)}>
              <HiOutlineClipboardCopy />
            </button>
          </div>;
  const checkbox = admin && <input type="checkbox" aria-label={'Select ' + title} checked={selected}
          onClick={e => e.stopPropagation()} onChange={e => toggle(e.target.checked)} />;
  const statusMenu = <StatusMenu label={'Update status for '+title} title={columns ? current : 'Update status'} options={options}
            current={isDemo ? lead.demoStatusId : lead.callStatusId}
            onPick={id=>update(id)} add={canAdd ? ()=>update(undefined,true) : null} />;
  if (columns) {
    const demoLabel = appointment ? (appointment.source === 'website' ? 'View booked demo' : 'Reschedule demo') : 'Schedule demo';
    const campaign = fields.campaignName || fields.utm?.utm_campaign;
    const cells = {
      contact: <td key="contact">
          <div className="grid-person">{checkbox}<button className="grid-title">{title}</button></div>
          <Received lead={lead} />
          {contact}
          <small>{label} · <strong className={'priority-' + lead.priority}>{lead.priority}</strong></small>
          {details && <small className="grid-truncate" title={details}>{details}</small>}
          {admin && lead.phoneMatches > 1 && <small className="duplicate-label">#{lead.id} · Shared phone ({lead.phoneMatches})</small>}
          {late && <small className="breached">SLA breached</small>}
        </td>,
      ads: <td key="ads">
          {fields.adName || campaign ? (
            <button className="grid-ad" title={[fields.adName, campaign].filter(Boolean).join(' · ')}>
              {fields.adName && <span>{fields.adName}</span>}
              {campaign && <small>{campaign}</small>}
            </button>
          ) : <small>{website ? 'Website' : '—'}</small>}
          <Platform value={fields.metaPlatform} />
        </td>,
      status: <td key="status">
          {statusMenu}
          <small>{isDemo ? 'Call' : 'Demo'} · {isDemo ? lead.callStatus : lead.demoStatus}</small>
          {appointment ? <small>Demo · {fmt(appointment.scheduledAt)}</small>
            : lead.sheet_row_id && lead.demoTime && <small>Demo · {lead.demoTime.replace('T',' ')}</small>}
          {lead.nextFollowUpAt && <small className={Date.parse(lead.nextFollowUpAt) < Date.now() ? 'breached' : ''}>
            Follow-up · {fmt(lead.nextFollowUpAt)}</small>}
        </td>,
      owners: <td key="owners">
          <small>Call</small>{lead.caller || 'Unassigned'}
          <small>Demo</small>{lead.specialist || 'Unassigned'}
        </td>,
      notes: <td key="notes"><LeadNotes lead={lead} open={open} compact /></td>,
      actions: <td key="actions" className="fixed-actions">
          <div className="grid-actions" onClick={e => e.stopPropagation()}>
            <button title={demoLabel} aria-label={demoLabel + ' for ' + title} onClick={meeting}><HiOutlineCalendar /></button>
            <button title="Add note" aria-label={'Add note for ' + title}
              onClick={() => open(lead.id, { kind: 'note', title: 'Add note', quick: true })}><HiOutlinePencilAlt /></button>
            {admin && <button title="Assign agents" aria-label={'Assign agents for ' + title}
              onClick={() => open(lead.id, { kind: 'assign-team', quick: true })}><HiOutlineUserAdd /></button>}
          </div>
        </td>,
    };
    return (
      <tr data-lead={lead.id} aria-selected={selected} onClick={() => open(lead.id)}>
        {admin && !columns.includes('contact') && <td>{checkbox}</td>}
        {columns.map(key => cells[key] || <td key={key}>{fieldText(key, lead, label)}</td>)}
      </tr>
    );
  }
  return (
    <article className="lead-row" data-lead={lead.id} data-hot={website && !lead.firstCalledAt}
      onClick={() => open(lead.id)}>
      <div className="person">
          {checkbox}
        <div>
          <button className="person-name">{title}</button>
          <Received lead={lead} />
          {admin && lead.phoneMatches>1 && <small className="duplicate-label">#{lead.id} · {lead.phoneMatches} leads share {lead.phoneNormalized}</small>}
          <Platform value={fields.metaPlatform} />
          {(fields.adName || fields.campaignName) && (
            <button type="button" className="lead-ad" title="View ad details">
              {fields.adName && <span>Ad · {fields.adName}</span>}
              {fields.campaignName && <small>Campaign · {fields.campaignName}</small>}
            </button>
          )}
          {details && <small>{details}</small>}
          {lead.sheet_row_id && lead.address && <small style={{overflowWrap:'anywhere'}}>{lead.address}</small>}
          <small>{label} · <strong className={'priority-' + lead.priority}>{lead.priority}</strong></small>
          {late && <span className="breached">SLA breached</span>}
          {contact}
        </div>
      </div>
      <div className="lead-progress">
        <div className="current-status"><i style={{background: isDemo ? lead.demoColor : lead.callColor}}/>{current}</div>
        <small>{isDemo ? 'Demo' : 'Caller'} · {(isDemo ? lead.specialist : lead.caller) || 'Unassigned'}</small>
        <small>{isDemo ? 'Call' : 'Demo'} · {isDemo ? lead.callStatus : lead.demoStatus} · {(isDemo ? lead.caller : lead.specialist) || 'Unassigned'}</small>
        {admin && <button className="assign-team" aria-label={'Assign agents for '+title}
          onClick={e=>{e.stopPropagation();open(lead.id,{kind:'assign-team',quick:true});}}>
          <HiOutlineUserAdd /> Assign agents
        </button>}
        {!appointment && lead.sheet_row_id && lead.demoDate && lead.demoTime===lead.demoDate &&
          <small className="next-demo"><HiOutlineCalendar/> Demo · {lead.demoDate} · Time not set</small>}
        {!appointment && lead.sheet_row_id && lead.demoTime?.includes('T') &&
          <small><HiOutlineCalendar/> Sheet demo · {fmt(lead.demoTime + '+05:30')} IST</small>}
        {appointment && <small className="next-demo"><HiOutlineCalendar /> {fmt(appointment.scheduledAt)} IST</small>}
        <small>{lead.stage} · Last activity {fmt(lead.lastActivityAt)}</small>
        {lead.nextFollowUpAt && <small className={Date.parse(lead.nextFollowUpAt) < Date.now() ? 'breached' : ''}>
          <HiOutlineClock /> Follow-up {fmt(lead.nextFollowUpAt)}</small>}
      </div>
      <div className="lead-actions" onClick={e => e.stopPropagation()}>
        <div className="inline-status">
          {statusMenu}
          {canAdd && <button title="Add custom status" aria-label={'Add status for ' + title}
            onClick={() => update(undefined, true)}><HiOutlinePlus /></button>}
        </div>
        <button className="book-demo" onClick={meeting}><HiOutlineCalendar /> {appointment ? (appointment.source === 'website' ? 'View booked demo' : 'Reschedule demo') : 'Schedule demo'}</button>
      </div>
      <LeadNotes lead={lead} open={open} />
      {website && <div className="booking-line">
        <span>Booked for {fmt(fields.startsAt)} IST</span>
        <span>{[fields.bookingSource?.replaceAll('_',' '), fields.utm?.utm_source, fields.utm?.utm_campaign].filter(Boolean).join(' · ')}</span>
        <span>{age < 60 ? age + ' min' : age < 1440 ? Math.floor(age / 60) + ' hr' : Math.floor(age / 1440) + ' d'} ago</span>
      </div>}
    </article>
  );
}
