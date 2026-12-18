import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider, useAuth } from '../context/AuthContext';
import api from '../services/api';
import { useLeadView } from './LeadViews';

jest.mock('../services/api', () => ({
  defaults: { headers: { common: {} } }, get: jest.fn(), put: jest.fn(),
}));
jest.mock('react-toastify', () => ({ toast: { error: jest.fn() } }));

function Controls() {
  return useLeadView().controls;
}
function Page() {
  return useAuth().user ? <Controls /> : null;
}
const mount = () => render(<AuthProvider><Page /></AuthProvider>);
const button = name => screen.getByRole('button', {name});
const selected = name => expect(button(name).getAttribute('aria-pressed')).toBe('true');

test('explicit desktop default survives resize, Cards and Kanban survive reload, failed saves roll back', async () => {
  let leadView = null;
  const media = new EventTarget();
  media.matches = false;
  window.matchMedia = () => media;
  localStorage.setItem('token', 'test-session');
  api.get.mockImplementation(async () => ({data:{user:{id:12,leadView}}}));
  api.put.mockImplementation(async (path, body) => { leadView = body.leadView; });
  let page = mount();
  await screen.findByRole('button', {name:'Table'});
  selected('Table');
  expect(api.put).not.toHaveBeenCalled();
  for (const name of ['Table','Cards','Kanban']) {
    fireEvent.click(button(name));
    await waitFor(() => expect(button(name).disabled).toBe(false));
    expect(api.put).toHaveBeenCalledWith('/auth/me/lead-view',
      {leadView: {Table:'table',Cards:'list',Kanban:'board'}[name]});
    media.matches = !media.matches;
    act(() => media.dispatchEvent(new Event('change')));
    selected(name);
    page.unmount();
    page = mount();
    await screen.findByRole('button', {name});
    selected(name);
  }
  api.put.mockRejectedValueOnce(new Error('Offline'));
  fireEvent.click(button('Cards'));
  await waitFor(() => selected('Kanban'));
  localStorage.removeItem('token');
});

test('six default columns, individual toggles, count, ordering, reload and reset', async () => {
  let leadColumns = null;
  window.matchMedia = () => new EventTarget();
  localStorage.setItem('token', 'test-session');
  api.get.mockImplementation(async () => ({data:{user:{id:27,leadView:'table',leadColumns}}}));
  api.put.mockImplementation(async (path, body) => { leadColumns = body.leadColumns; });
  let page = mount();
  fireEvent.click(await screen.findByText('Columns · 6'));
  const count = () => screen.getByLabelText('Visible columns');
  const ready = () => waitFor(() => expect(count().matches(':disabled')).toBe(false));
  fireEvent.click(screen.getByLabelText('Campaign name'));
  await ready();
  expect(count().value).toBe('7');
  fireEvent.click(button('Move Campaign name left'));
  await ready();
  fireEvent.click(button('Decrease visible columns'));
  await ready();
  expect(count().value).toBe('6');
  fireEvent.click(button('Increase visible columns'));
  await ready();
  expect(leadColumns[6]).toBe('actions');
  fireEvent.change(count(), {target:{value:'6'}});
  fireEvent.blur(count());
  await ready();
  expect(leadColumns).toEqual(['contact','ads','status','owners','campaignName','actions']);
  page.unmount();
  page = mount();
  fireEvent.click(await screen.findByText('Columns · 6'));
  expect(screen.getByLabelText('Campaign name').checked).toBe(true);
  expect(screen.getByLabelText('Actions').checked).toBe(true);
  fireEvent.click(button('Show all'));
  await ready();
  expect(leadColumns.length).toBeGreaterThan(50);
  expect(leadColumns.at(-1)).toBe('actions');
  expect(screen.queryByLabelText('Move Actions left')).toBeNull();
  fireEvent.click(button('Restore defaults'));
  await ready();
  expect(leadColumns).toEqual(['contact','ads','status','owners','notes','actions']);
  page.unmount();
  localStorage.removeItem('token');
});
