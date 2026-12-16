import React, { useState, useRef, useEffect, useId } from 'react';
import { HiOutlineSearch, HiOutlineCheck, HiOutlinePlus, HiOutlineChevronDown } from 'react-icons/hi';
import './status-menu.css';

export default function StatusMenu({ options, current, label, title, onPick, add, reset }) {
  const ref = useRef(null), trigger = useRef(null), search = useRef(null);
  const [show, toggle] = useState(false), [query, find] = useState('');
  const id = useId();
  const selected = options.find(s => s.id === Number(current));
  const groups = new Map();
  for (const s of options) {
    if (!(s.name+' '+s.groupName).toLowerCase().includes(query.toLowerCase().trim())) continue;
    if (!groups.has(s.groupName)) groups.set(s.groupName, []);
    groups.get(s.groupName).push(s);
  }
  useEffect(() => {
    if (!show) return;
    const pop = ref.current;
    const place = () => {
      const box = trigger.current.getBoundingClientRect();
      const width = Math.min(354, window.innerWidth - 24);
      const below = window.innerHeight - box.bottom - 16, above = box.top - 16;
      const up = above > below && below < 330;
      const height = Math.min(420,Math.max(210,up?above:below),window.innerHeight-24);
      Object.assign(pop.style,{
        width: width+'px', maxHeight: height+'px',
        left: Math.max(12,Math.min(box.right-width,window.innerWidth-width-12))+'px',
        top: Math.max(12,Math.min(window.innerHeight-height-12,up?box.top-height-6:box.bottom+6))+'px',
      });
    };
    place();
    pop.showPopover();
    search.current.focus({preventScroll:true});
    const dismiss = e => {
      if (!pop.contains(e.target) && !trigger.current.contains(e.target)) toggle(false);
    };
    const closed = e => { if (e.newState==='closed' && !pop.matches(':popover-open')) toggle(false); };
    pop.addEventListener('toggle',closed);
    window.addEventListener('pointerdown',dismiss,true);
    window.addEventListener('scroll',place,true);
    window.addEventListener('resize',place);
    return () => {
      pop.removeEventListener('toggle',closed);
      window.removeEventListener('pointerdown',dismiss,true);
      window.removeEventListener('scroll',place,true);
      window.removeEventListener('resize',place);
      if (pop.matches(':popover-open')) pop.hidePopover();
    };
  },[show]);
  function finish(fn) {
    toggle(false);
    trigger.current.focus({preventScroll:true});
    fn?.();
  }
  function keys(e) {
    const items = [...ref.current.querySelectorAll('input,button')];
    const pos = items.indexOf(e.target);
    if (e.key === 'Escape') { e.preventDefault(); finish(); }
    if (e.key === 'Enter' && pos===0) { e.preventDefault(); ref.current.querySelector('[data-option]')?.click(); }
    if (['ArrowDown','ArrowUp'].includes(e.key)) {
      e.preventDefault();
      items[(pos + (e.key==='ArrowDown'?1:-1) + items.length)%items.length].focus();
    }
    if (e.key === 'Tab' && ((e.shiftKey && pos===0)||(!e.shiftKey && pos===items.length-1))) toggle(false);
  }
  return <div className="status-control" onClick={e=>e.stopPropagation()}>
    <button className="status-trigger" ref={trigger} type="button" aria-label={label}
      aria-expanded={show} aria-controls={id} aria-haspopup="dialog"
      onClick={()=>{find('');toggle(!show);}}>
      {selected && <i style={{background:selected.color}}/>}
      <span>{title || selected?.name || 'Choose status'}</span><HiOutlineChevronDown/>
    </button>
    {show && <div popover="manual" role="dialog" aria-label={label} id={id} className="status-pop" ref={ref} onKeyDown={keys}>
      <div className="status-search"><HiOutlineSearch/>
        <input ref={search} placeholder="Search statuses" aria-label="Search statuses"
          value={query} onChange={e=>{find(e.target.value);ref.current.querySelector('.status-options').scrollTop=0;}}/>
      </div>
      <div className="status-options">
        {reset && !query && <button type="button" onClick={()=>finish(reset)}>All statuses</button>}
        {[...groups].map(([group,rows])=><section key={group}>
          <h4>{group}</h4>
          {rows.map(s=><button type="button" key={s.id} data-option="" aria-pressed={s.id===selected?.id}
            onClick={()=>finish(()=>onPick(s.id))}>
            <i style={{background:s.color}}/><span>{s.name}{!s.isActive?' · Archived':''}</span>
            {s.id===selected?.id && <HiOutlineCheck/>}
          </button>)}
        </section>)}
        {!groups.size && <p>No matching status</p>}
      </div>
      {add && <button type="button" className="status-create" onClick={()=>finish(add)}>
        <HiOutlinePlus/> Add custom status
      </button>}
    </div>}
  </div>;
}
