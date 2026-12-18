import React, { useEffect, useRef } from 'react';
import { FaGripVertical } from 'react-icons/fa';
import { HiOutlineLockClosed } from 'react-icons/hi';
import { toast } from 'react-toastify';
import { useAuth } from '../context/AuthContext';
import { labels } from './leadColumns';

export function actionsLast(keys) {
  return keys.includes('actions') ? [...keys.filter(k => k !== 'actions'), 'actions'] : keys;
}

export function reorder(columns, from, to) {
  const next = [...columns];
  if (next[from] !== 'actions') next.splice(to, 0, ...next.splice(from, 1));
  return actionsLast(next);
}

export default function ColumnHandle({ columns, index }) {
  const { savingColumns, saveLeadColumns } = useAuth();
  const cleanup = useRef(null);
  useEffect(() => () => cleanup.current?.(), []);
  const key = columns[index];
  if (key === 'actions') return <span className="column-fixed" title="Always last"><HiOutlineLockClosed />Actions</span>;
  const last = columns.length - (columns.includes('actions') ? 2 : 1);
  const move = to => {
    if (savingColumns || to < 0 || to > last || to === index) return;
    saveLeadColumns(reorder(columns,index,to)).catch(() =>
      toast.error('Could not save the column order. Previous order restored.'));
  };
  const start = e => {
    if (savingColumns || !last || e.button !== 0 || !e.isPrimary) return;
    const handle = e.currentTarget;
    const scroller = handle.closest('.column-order, .lead-grid-scroll');
    const items = [...scroller.querySelectorAll('[data-order-item]')];
    const id = e.pointerId;
    handle.setPointerCapture(id);
    const x0 = e.clientX;
    let x = x0, target = index, frame, active = false;
    const clear = () => {
      cancelAnimationFrame(frame);
      items[index].classList.remove('moving-column');
      items[target].removeAttribute('data-drop');
      handle.removeEventListener('pointermove', drag);
      handle.removeEventListener('pointerup', finish);
      handle.removeEventListener('lostpointercapture', clear);
      handle.removeEventListener('pointercancel', clear);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', clear);
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
      cleanup.current = null;
    };
    const escape = ev => { if (ev.key === 'Escape') clear(); };
    const place = () => {
      const box = scroller.getBoundingClientRect();
      const edge = box.right - (columns.includes('actions') && scroller.classList.contains('lead-grid-scroll')
        ? items[last+1].offsetWidth : 0);
      const speed = x < box.left+28 ? -10 : x > edge-28 ? 10 : 0;
      if (speed) scroller.scrollLeft += speed;
      items[target].removeAttribute('data-drop');
      const hit = items.findIndex(item => x < item.getBoundingClientRect().right);
      target = hit < 0 ? last : Math.min(hit,last);
      if (target !== index) items[target].dataset.drop = target < index ? 'before' : 'after';
      if (speed) frame = requestAnimationFrame(place);
    };
    const drag = ev => {
      if (ev.pointerId !== id) return;
      x = ev.clientX;
      if (!active && Math.abs(x-x0) < 5) return;
      active = true;
      items[index].classList.add('moving-column');
      cancelAnimationFrame(frame);
      place();
    };
    const finish = ev => {
      if (ev.pointerId !== id) return;
      clear();
      if (active) move(target);
    };
    cleanup.current = clear;
    handle.addEventListener('pointermove', drag);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', clear);
    handle.addEventListener('lostpointercapture', clear);
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', clear);
  };
  return <span className="column-handle" tabIndex={last > 0 ? 0 : undefined}
    title="Drag to reorder or use left and right arrows" onPointerDown={start}
    onKeyDown={e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        move(index + (e.key === 'ArrowLeft' ? -1 : 1));
      }
    }}>
    {last > 0 && <FaGripVertical aria-hidden />}{labels[key]}
  </span>;
}
