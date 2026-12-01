import React, { useLayoutEffect, useRef, useState } from 'react';
import { EVENT_COLORS, COLOR_ORDER } from '../cal.js';

// Googleカレンダーと同じ11色＋「カレンダーの色」
export function Swatches({ value, calendarColor, onPick, size = 26 }) {
  return (
    <div className="swatch-grid" role="radiogroup" aria-label="予定の色">
      <button type="button" role="radio" aria-checked={!value} title="カレンダーの色" aria-label="カレンダーの色"
        className={'ev-swatch' + (!value ? ' on' : '')} style={{ width: size, height: size, background: calendarColor }} onClick={() => onPick(null)}>
        <span className="cal-mark" />
      </button>
      {COLOR_ORDER.map(id => (
        <button key={id} type="button" role="radio" aria-checked={value === id} title={EVENT_COLORS[id][1]} aria-label={EVENT_COLORS[id][1]}
          className={'ev-swatch' + (value === id ? ' on' : '')} style={{ width: size, height: size, background: EVENT_COLORS[id][0] }} onClick={() => onPick(id)} />
      ))}
    </div>
  );
}

/** 予定を右クリックしたときの色メニュー */
export default function ColorMenu({ x, y, event, calendarColor, onPick, onEdit, onClose }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const r = ref.current && ref.current.getBoundingClientRect();
    if (r) setPos({ left: Math.min(x, window.innerWidth - r.width - 12), top: Math.min(y, window.innerHeight - r.height - 12) });
  }, [x, y]);
  return (
    <div className="ctx color-menu" ref={ref} style={pos} role="menu" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
      <div className="ctx-label">{event.title}</div>
      <Swatches value={event.colorId} calendarColor={calendarColor} size={24} onPick={id => { onClose(); onPick(id); }} />
      <hr />
      <button role="menuitem" onClick={() => { onClose(); onEdit(); }}>予定を開く</button>
    </div>
  );
}
