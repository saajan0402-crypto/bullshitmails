import React, { useLayoutEffect, useRef, useState } from 'react';

// 汎用の右クリックメニュー。items = [{ label, icon, onClick, danger }] / 'sep'
export default function Menu({ x, y, title, items, onClose }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const r = ref.current && ref.current.getBoundingClientRect();
    if (r) setPos({ left: Math.min(x, window.innerWidth - r.width - 12), top: Math.min(y, window.innerHeight - r.height - 12) });
  }, [x, y]);
  return (
    <div className="ctx" ref={ref} style={pos} role="menu" onClick={e => e.stopPropagation()} onContextMenu={e => e.preventDefault()}>
      {title && <div className="ctx-label">{title}</div>}
      {items.map((it, i) => (it === 'sep'
        ? <hr key={i} />
        : <button key={i} role="menuitem" disabled={it.disabled} style={it.danger ? { color: 'var(--danger)' } : undefined} onClick={() => { onClose(); it.onClick(); }}>{it.icon}{it.label}</button>))}
    </div>
  );
}
