import React, { useEffect, useState, useRef } from 'react';
import { HiOutlineTable, HiOutlineViewList, HiOutlineViewBoards } from 'react-icons/hi';
import { useAuth } from '../context/AuthContext';
import { toast } from 'react-toastify';
import ColumnResize, { useWidths } from './ColumnResize';
import ColumnPicker from './ColumnPicker';
import ColumnHandle, { actionsLast } from './ColumnHandle';
import { allColumns, defaults, widths } from './leadColumns';
import './lead-views.css';

const views = [
  ['table', 'Table', HiOutlineTable],
  ['list', 'Cards', HiOutlineViewList],
  ['board', 'Kanban', HiOutlineViewBoards],
];
const mobile = '(max-width: 860px)';
const defaultView = () => window.matchMedia(mobile).matches ? 'list' : 'table';

export function useLeadView() {
  const { user, saveLeadView, savingView } = useAuth();
  const [fallback, setFallback] = useState(defaultView);
  const mode = user.leadView || fallback;
  const choose = key => saveLeadView(key).catch(() =>
    toast.error('Could not save your lead view. Please try again.'));
  const saved = user.leadColumns?.filter(key => allColumns.includes(key));
  const columns = saved?.length ? actionsLast(saved) : defaults;
  useEffect(() => {
    const media = window.matchMedia(mobile);
    const resize = () => setFallback(defaultView());
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  const controls = (
    <div className="lead-views">
      <div role="group" aria-label="Lead view">
        {views.map(([key, label, Icon]) => (
          <button key={key} aria-pressed={mode === key} disabled={savingView} onClick={() => choose(key)}>
            <Icon />{label}
          </button>
        ))}
      </div>
      {mode === 'table' && <ColumnPicker columns={columns} />}
    </div>
  );
  return { mode, columns, controls };
}

export function LeadTable({ children, columns }) {
  const { user } = useAuth();
  const select = user.role === 'admin' && !columns.includes('contact');
  const { saved } = useWidths();
  const scroller = useRef(null);
  const [available, setAvailable] = useState(0);
  const [drag, preview] = useState(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width));
    observer.observe(scroller.current);
    return () => observer.disconnect();
  }, []);
  const selectionWidth = select ? 44 : 0;
  const base = columns.reduce((sum, key) => sum + (widths[key] || 165), 0);
  const scale = Math.max(1, (available - selectionWidth) / base);
  const sizes = columns.map(name => {
    const minimum = ({ contact: 145, status: 112, actions: 122 })[name] || 80;
    const maximum = name === 'actions' ? Math.max(minimum, Math.min(320, Math.floor(available * 0.42))) : 800;
    const natural = Math.floor((widths[name] || 165) * scale);
    const px = drag?.name === name ? drag.px : saved[name] ?? natural;
    return { name, minimum, maximum, width: Math.min(maximum, Math.max(minimum, px)) };
  });
  const tableWidth = sizes.reduce((sum, item) => sum + item.width, selectionWidth);
  return (
    <div ref={scroller} className="lead-grid-scroll" role="region" aria-label="Leads table" tabIndex={0}>
      <table className="lead-grid" style={{ width: tableWidth }}>
        <thead><tr>
          {select && <th scope="col" style={{width:44}} aria-label="Select" />}
          {sizes.map((item,index) => <th key={item.name} scope="col" data-order-item={item.name}
            data-resizing={drag?.name === item.name} style={{width: item.width}}>
            <ColumnHandle columns={columns} index={index} />
            <ColumnResize {...item} preview={preview} />
          </th>)}
        </tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
