import React, { useEffect, useRef } from 'react';
import { toast } from 'react-toastify';
import { useAuth } from '../context/AuthContext';
import { labels } from './leadColumns';

export function useWidths() {
  const { user, savingWidths, saveLeadWidths } = useAuth();
  const saved = user.leadWidths || {};
  const save = next => saveLeadWidths(next).catch(() =>
    toast.error('Could not save column widths. Previous widths restored.'));
  return { saved, save, savingWidths };
}

export default function ColumnResize({ name, width, minimum, maximum, preview }) {
  const { saved, save, savingWidths } = useWidths();
  const drag = useRef(null);
  const pinned = name === 'actions';
  const clamp = value => Math.max(minimum, Math.min(maximum, Math.round(value)));
  const reset = () => {
    if (savingWidths || !Object.hasOwn(saved, name)) return;
    const next = { ...saved };
    delete next[name];
    save(next);
  };
  const cancel = () => {
    if (!drag.current) return;
    drag.current = null;
    preview(null);
  };
  useEffect(() => {
    const escape = e => { if (e.key === 'Escape') cancel(); };
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', cancel);
    };
  });
  const start = e => {
    if (savingWidths || !e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, width, id: e.pointerId };
  };
  const update = e => {
    const initial = drag.current;
    if (!initial || initial.id !== e.pointerId) return;
    const delta = (e.clientX - initial.x) * (pinned ? -1 : 1);
    const px = clamp(initial.width + delta);
    if (e.type === 'pointerup') {
      cancel();
      if (px !== initial.width) save({ ...saved, [name]: px });
    } else preview({ name, px });
  };
  return <span role="separator" aria-orientation="vertical" tabIndex={0}
    aria-label={'Resize ' + labels[name]} aria-valuenow={width} aria-valuemin={minimum}
    aria-valuemax={maximum} aria-valuetext={width + ' pixels'}
    className={'column-resize' + (pinned ? ' resize-left' : '')}
    title="Drag to resize · Double-click to reset"
    onPointerDown={start} onPointerMove={update} onPointerUp={update}
    onPointerCancel={cancel} onLostPointerCapture={cancel} onDoubleClick={reset}
    onKeyDown={e => {
      if (savingWidths) return;
      if (e.key === 'Home') reset();
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const step = (e.shiftKey ? 30 : 10) * (pinned ? -1 : 1);
      save({ ...saved, [name]: clamp(width + (e.key === 'ArrowRight' ? step : -step)) });
    }} />;
}
