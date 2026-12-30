import { fmt } from '../context/Workspace';

export const groups = {
  'Quick overview': {
    contact: 'Lead details', ads: 'Ad & campaign', status: 'Status',
    owners: 'Assigned to', notes: 'Latest note', actions: 'Actions',
  },
  'Contact & business': {
    id: 'Lead ID', contactName: 'Contact name', businessName: 'Business name',
    phone: 'Phone', alternatePhone: 'Alternate phone', email: 'Email',
    city: 'City', state: 'State', address: 'Address', segment: 'Segment',
    priority: 'Priority', source: 'Source', tags: 'Tags', needForClinic: 'Requirements',
  },
  'Ads & attribution': {
    campaignName: 'Campaign name', adSetName: 'Ad set name', adName: 'Ad name',
    metaPlatform: 'Platform', metaRole: 'Meta form role', metaCreatedAt: 'Meta lead created',
    utm_source: 'UTM source', utm_medium: 'UTM medium', utm_campaign: 'UTM campaign',
    utm_content: 'UTM content', utm_term: 'UTM term',
  },
  'Pipeline & notes': {
    caller: 'Calling agent', specialist: 'Demo agent', callStatus: 'Call status',
    demoStatus: 'Demo status', stage: 'Stage', callNotes: 'Call notes',
    demoNotes: 'Demo notes', lostReason: 'Lost reason',
  },
  'Demos & follow-ups': {
    nextFollowUpAt: 'Next follow-up', nextDemo: 'Next demo', demoDate: 'Demo date',
    demoTime: 'Sheet demo time', demoMode: 'Demo mode', duration: 'Demo duration',
    meetingLink: 'Meeting link', demoAddress: 'Demo address', demoSource: 'Demo source',
    startsAt: 'Booked demo', bookingSource: 'Booking source',
  },
  'Activity dates': {
    arrivedAt: 'Received', createdAt: 'Created', updatedAt: 'Last updated', lastActivityAt: 'Last activity',
    firstCalledAt: 'First called', bookedAt: 'Booked on', wonAt: 'Won on', lostAt: 'Lost on',
  },
  'Clinic & hospital': {
    facilityType: 'Facility type', specialization: 'Specialization', doctors: 'Doctors',
    software: 'Current software', beds: 'Beds', departments: 'Departments',
  },
  Pharmacy: { storeType: 'Store type', licence: 'Drug licence', gst: 'GST', bills: 'Daily bills' },
  'Laboratory & radiology': {
    tests: 'Daily tests', branches: 'Branches', nabl: 'NABL', lis: 'Current LIS',
    modalities: 'Modalities', registered: 'PC-PNDT registered',
  },
};
export const labels = Object.assign({}, ...Object.values(groups));
export const allColumns = Object.keys(labels);
export const defaults = Object.keys(groups['Quick overview']);
export const widths = { contact: 225, ads: 155, status: 165, owners: 135, notes: 160, actions: 122,
  id: 90, email: 215, address: 230, campaignName: 210, adSetName: 210, callNotes: 220, demoNotes: 220 };

export function fieldText(key, lead, segment) {
  const fields = lead.customFields || {};
  const demo = lead.nextDemo;
  const aliases = {
    segment, callNotes: lead.notes, nextDemo: demo?.scheduledAt, demoMode: demo?.mode,
    duration: demo?.durationMin && demo.durationMin + ' min', demoAddress: demo?.address,
    meetingLink: demo?.meetingLink, demoSource: demo?.source,
    specialization: fields.specialization || lead.specialization,
  };
  const value = key.startsWith('utm_') ? fields.utm?.[key] :
    Object.hasOwn(aliases, key) ? aliases[key] : lead[key] ?? fields[key];
  if (value == null || value === '') return '—';
  if ((key.endsWith('At') || key === 'nextDemo' || key === 'startsAt') &&
      Number.isFinite(Date.parse(value))) return fmt(value);
  if (Array.isArray(value)) return value.join(', ') || '—';
  return String(value);
}
