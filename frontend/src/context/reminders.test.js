import { newReminders } from './reminders';

test('overdue history is silent and a newly due task survives reload without replay', () => {
  const task = {id:23,dueAt:'2020-01-01T10:00:00Z'};
  expect(newReminders(1,[task],true,new Set())).toEqual([]);
  const next = {...task,id:24};
  expect(newReminders(1,[task,next],false,new Set())).toEqual([next]);
  expect(newReminders(1,[next],true,new Set())).toEqual([]);
  expect(newReminders(1,[next],false,new Set())).toEqual([]);
});

test('rescheduling and separate users each get a fresh alert', () => {
  const task = {id:32,dueAt:'2099-02-01T10:00:00Z'};
  expect(newReminders(1,[task],true,new Set())).toEqual([task]);
  expect(newReminders(1,[task],true,new Set())).toEqual([]);
  expect(newReminders(2,[task],true,new Set())).toEqual([task]);
  const later = {...task,dueAt:'2099-02-02T10:00:00Z'};
  expect(newReminders(1,[later],false,new Set())).toEqual([later]);
});
