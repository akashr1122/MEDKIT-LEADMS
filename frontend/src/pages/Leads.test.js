import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import api from '../services/api';
import { Received } from '../components/LeadRow';
import Leads from './Leads';

let mockUser;
const mockParams = [new URLSearchParams(), jest.fn()];
const mockEvents = [];
jest.mock('react-router-dom', () => ({ useSearchParams: () => mockParams }), { virtual: true });
jest.mock('react-toastify', () => ({ toast: { error: jest.fn() } }));
jest.mock('../services/api', () => ({ get: jest.fn() }));
jest.mock('../components/Agenda', () => () => null);
jest.mock('../components/LeadDrawer', () => () => null);
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../context/Workspace', () => ({
  day: (d = new Date()) => new Date(+new Date(d) + 19800000).toISOString().slice(0, 10),
  fmt: v => 'at ' + v,
  problem: e => { throw e; },
  useWorkspace: () => ({
    user: mockUser, agents: [], events: mockEvents, sla: 15,
    segments: [{ key: 'pharmacy', label: 'Pharmacy', enabled: true, createdToday: 2 }],
    queues: { createdToday: 7, createdYesterday: 4, createdWeek: 30, fresh: 0, overdue: 0, today: 0 },
  }),
}));

const sent = () => api.get.mock.calls.filter(([url]) => url === '/leads').at(-1)[1].params;
beforeEach(() => {
  window.matchMedia = () => new EventTarget();
  api.get.mockImplementation(async url => ({ data: url === '/statuses' ? { statuses: [] } : url === '/leads' ? { leads: [], total: 0 } : [] }));
});

test.each(['admin', 'calling_agent', 'demo_agent'])('%s starts with the newest lead and can open New today', async role => {
  mockUser = { id: 1, role, leadView: 'list' };
  render(<Leads />);
  await waitFor(() => expect(sent().sort).toBe('newest'));
  const tab = name => screen.getByRole('button', { name });
  expect(tab('Yesterday · 4')).toBeTruthy();
  expect(tab('Last 7 days · 30')).toBeTruthy();
  fireEvent.click(tab('New today · 7'));
  await waitFor(() => expect(sent()).toMatchObject({ queue: 'createdToday', sort: 'newest', page: 1 }));
  const select = screen.getByLabelText('Sort');
  fireEvent.change(select, { target: { value: 'oldest' } });
  await waitFor(() => expect(sent()).toMatchObject({ queue: 'createdToday', sort: 'oldest' }));
  const tabs = within(document.querySelectorAll('.lead-tabs')[1]);
  fireEvent.click(tabs.getByText('Overdue'));
  await waitFor(() => expect(sent()).toMatchObject({ queue: 'overdue', sort: 'followUp' }));
  expect(select.value).toBe('followUp');
  fireEvent.click(tabs.getByText('All leads'));
  await waitFor(() => expect(sent()).toMatchObject({ queue: '', sort: 'newest' }));
});

test('arrival label separates new, repeat and older leads', () => {
  const now = new Date().toISOString(), old = '2020-01-01T10:00:00.000Z';
  const view = render(<Received lead={{ createdAt: now, arrivedAt: now }} />);
  expect(view.container.textContent).toBe('NEWReceived at ' + now);
  view.rerender(<Received lead={{ createdAt: old, arrivedAt: now }} />);
  expect(view.container.textContent).toBe('REPEATEnquired again at ' + now);
  view.rerender(<Received lead={{ createdAt: old, arrivedAt: old }} />);
  expect(view.container.textContent).toBe('Received at ' + old);
});
