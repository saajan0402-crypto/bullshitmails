import React from 'react';
import * as L from './labor.js';

export function Stat({ k, v, tone }) {
  return <div className={'bz-stat' + (tone ? ' ' + tone : '')}><span className="bz-stat-k">{k}</span><span className="bz-stat-v">{v}</span></div>;
}

export function MonthPicker({ ym, setYm }) {
  return (
    <div className="bz-month">
      <button className="m-icon-btn sm" aria-label="前の月" onClick={() => setYm(L.addYm(ym, -1))}>‹</button>
      <b>{ym.slice(0, 4)}年{+ym.slice(5)}月</b>
      <button className="m-icon-btn sm" aria-label="次の月" onClick={() => setYm(L.addYm(ym, 1))}>›</button>
    </div>
  );
}
