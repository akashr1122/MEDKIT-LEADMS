import { useWidths } from './ColumnResize';
import ColumnHandle, { actionsLast, reorder } from './ColumnHandle';
import React, { useState } from 'react';
import { HiOutlineMinus, HiOutlinePlus, HiOutlineSearch, HiOutlineRefresh, HiOutlineCheckCircle, HiOutlineAdjustments, HiOutlineArrowLeft, HiOutlineArrowRight } from 'react-icons/hi';
import { toast } from 'react-toastify';
import { useAuth } from '../context/AuthContext';
import { allColumns, defaults, groups, labels } from './leadColumns';

export default function ColumnPicker({ columns }) {
  const { savingColumns, saveLeadColumns } = useAuth();
  const { saved, save: resizeAll, savingWidths } = useWidths();
  const [query, setQuery] = useState('');
  const save = next => saveLeadColumns(actionsLast(next)).catch(() =>
    toast.error('Columns could not be saved. Your previous layout was restored.'));
  const [draft, setDraft] = useState(null);
  const [removed, setRemoved] = useState([]);
  const count = columns.length;
  const limit = allColumns.length;
  const resize = value => {
    setDraft(null);
    const next = Number(value);
    if (value === '' || next === count) return;
    if (!Number.isInteger(next) || next < 1 || next > limit) {
      toast.error('Enter a number from 1 to ' + limit + '.');
      return;
    }
    const keepActions = columns.includes('actions') && next > 1;
    const order = [...new Set([...columns, ...removed, ...allColumns])].filter(k => !keepActions || k !== 'actions');
    const visible = next - Number(keepActions);
    setRemoved(order.slice(visible));
    save([...order.slice(0, visible), ...(keepActions ? ['actions'] : [])]);
  };
  const move = (index, delta) => save(reorder(columns, index, index + delta));
  const lastMovable = count - (columns.includes('actions') ? 2 : 1);
  return (
    <details className="lead-columns">
      <summary><HiOutlineAdjustments /> Columns · {columns.length}</summary>
      <fieldset disabled={savingColumns}>
        <div className="column-tools">
          <div className="column-count">
            <span>Visible columns</span>
            <div className="count-stepper">
              <button type="button" aria-label="Decrease visible columns" disabled={count === 1}
                onMouseDown={e => e.preventDefault()} onClick={() => resize(count - 1)}><HiOutlineMinus /></button>
              <input type="text" inputMode="numeric" role="spinbutton" aria-label="Visible columns"
                aria-valuemin={1} aria-valuemax={limit} aria-valuenow={Number(draft || count)}
                value={draft ?? count} onFocus={e => e.target.select()}
                onChange={e => { if (/^\d{0,2}$/.test(e.target.value)) setDraft(e.target.value); }}
                onBlur={() => { if (draft !== null) resize(draft); }}
                onKeyDown={e => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') setDraft(null);
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    resize(Math.min(limit, Math.max(1, Number(draft || count) + (e.key === 'ArrowUp' ? 1 : -1))));
                  }
                }} />
              <button type="button" aria-label="Increase visible columns" disabled={count === limit}
                onMouseDown={e => e.preventDefault()} onClick={() => resize(count + 1)}><HiOutlinePlus /></button>
            </div>
            <small>of {limit}</small>
          </div>
          <div className="column-search">
            <HiOutlineSearch />
            <input type="search" aria-label="Search columns" placeholder="Search columns"
              value={query} onChange={e => setQuery(e.target.value)} />
          </div>
          <button onClick={() => save(allColumns)}>Show all</button>
          {Object.keys(saved).length > 0 && <button disabled={savingWidths}
            onClick={() => resizeAll({})}>Reset widths</button>}
          <button onClick={() => { setRemoved([]); save(defaults); }}><HiOutlineRefresh />Restore defaults</button>
        </div>
        <div className="column-order-heading">
          <strong>Column order · Drag to reorder</strong>
          <small role="status"><HiOutlineCheckCircle />{savingColumns ? 'Saving…' : 'Auto-save on'}</small>
        </div>
        <div className="column-order">
          {columns.map((key,i) => <div key={key} data-order-item={key}>
            {key !== 'actions' && <button aria-label={'Move '+labels[key]+' left'} disabled={!i} onClick={() => move(i,-1)}><HiOutlineArrowLeft /></button>}
            <ColumnHandle columns={columns} index={i} />
            {key !== 'actions' && <button aria-label={'Move '+labels[key]+' right'} disabled={i===lastMovable} onClick={() => move(i,1)}><HiOutlineArrowRight /></button>}
          </div>)}
        </div>
        <div className="column-options">
          {Object.entries(groups).map(([title, group]) => {
            const matches = Object.keys(group).filter(key =>
              (title+' '+labels[key]).toLowerCase().includes(query.trim().toLowerCase()));
            return matches.length > 0 && <section key={title}>
              <strong>{title}<small>{Object.keys(group).filter(key => columns.includes(key)).length} / {Object.keys(group).length}</small></strong>
              {matches.map(key => <label key={key}>
                <input type="checkbox" checked={columns.includes(key)}
                  disabled={columns.length === 1 && columns[0] === key}
                  onChange={e => save(e.target.checked ? [...columns,key] : columns.filter(k => k !== key))} />
                {labels[key]}
              </label>)}
            </section>;
          })}
        </div>
      </fieldset>
    </details>
  );
}
