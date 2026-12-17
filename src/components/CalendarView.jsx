import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import EventDialog from './EventDialog.jsx';
import { ScopeDialog } from './RecurScope.jsx';
import CalendarSetup from './CalendarSetup.jsx';
import { NotebookLoader, useDelayed } from './Loader.jsx';
import ColorMenu from './ColorPicker.jsx';
import { IconRefresh, IconPlus } from './Icons.jsx';
import { useBack } from '../back.js';
import { useLongPress, MobileHeader } from '../mobile/Mobile.jsx';
import {
  DOW, addDays, addMinutes, startOfDay, startOfWeek, startOfMonth, sameDay, ymd, hm, toLocalISO, parseDate,
  viewRange, rangeTitle, textOn, layoutDay, allDayOn, eventsOnDay, EVENT_COLORS
} from '../cal.js';

const api = window.bsm;
const SNAP = 15;
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* noop */ } };
const snap = m => Math.round(m / SNAP) * SNAP;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function MiniMonth({ anchor, view, weekStart, onPick }) {
  const [month, setMonth] = useState(startOfMonth(anchor));
  useEffect(() => { setMonth(startOfMonth(anchor)); }, [anchor.getFullYear(), anchor.getMonth()]); // eslint-disable-line react-hooks/exhaustive-deps
  const start = startOfWeek(month, weekStart);
  const [rs, re] = viewRange(view, anchor, weekStart);
  const today = new Date();
  return (
    <div className="mini-month">
      <div className="mini-head">
        <button className="icon-btn" aria-label="前の月" onClick={() => setMonth(m => new Date(m.getFullYear(), m.getMonth() - 1, 1))}>‹</button>
        <b>{month.getFullYear()}年{month.getMonth() + 1}月</b>
        <button className="icon-btn" aria-label="次の月" onClick={() => setMonth(m => new Date(m.getFullYear(), m.getMonth() + 1, 1))}>›</button>
      </div>
      <div className="mini-grid">
        {Array.from({ length: 7 }, (_, i) => <span key={'h' + i} className="mini-dow">{DOW[(i + weekStart) % 7]}</span>)}
        {Array.from({ length: 42 }, (_, i) => {
          const d = addDays(start, i);
          const inRange = d >= rs && d < re;
          return (
            <button key={i} onClick={() => onPick(d)}
              className={'mini-day' + (d.getMonth() !== month.getMonth() ? ' out' : '') + (inRange ? ' in' : '') + (sameDay(d, today) ? ' today' : '')}
              aria-label={`${d.getMonth() + 1}月${d.getDate()}日`}>{d.getDate()}</button>
          );
        })}
      </div>
    </div>
  );
}

function TouchEventBlock({ it, color, hourH, onOpen, onLong }) {
  const ev = it.ev;
  const lp = useLongPress(e => onLong(e, ev), () => onOpen(ev));
  const top = it.top / 60 * hourH;
  const h = Math.max((it.bottom - it.top) / 60 * hourH - 2, 16);
  const w = 100 / it.cols;
  const short = h < 34;
  return (
    <div className="cal-ev" role="button" tabIndex={0} {...lp}
      style={{ top, height: h, left: `calc(${it.col * w}% + 1px)`, width: `calc(${w}% - 2px)`, background: color, color: textOn(color) }}>
      <div className={'cal-ev-title' + (short ? ' one' : '')}>{ev.title}</div>
      {!short && <div className="cal-ev-time">{hm(parseDate(ev.start))}〜{hm(parseDate(ev.end))}{ev.meetUrl ? ' ・Meet' : ''}</div>}
    </div>
  );
}

function EventBlock({ it, color, hourH, onPointerDown, onResizeDown, preview, onContextMenu }) {
  const ev = it.ev;
  const top = it.top / 60 * hourH;
  const h = Math.max((it.bottom - it.top) / 60 * hourH - 2, 14);
  const w = 100 / it.cols;
  const fg = textOn(color);
  const short = h < 34;
  return (
    <div className={'cal-ev' + (preview ? ' preview' : '')} role="button" tabIndex={0}
      style={{ top, height: h, left: `calc(${it.col * w}% + 2px)`, width: `calc(${w}% - 4px)`, background: color, color: fg }}
      onPointerDown={onPointerDown} onContextMenu={onContextMenu}
      title={`${ev.title}\n${hm(parseDate(ev.start))}〜${hm(parseDate(ev.end))}${ev.location ? '\n' + ev.location : ''}`}>
      <div className={'cal-ev-title' + (short ? ' one' : '')}>{ev.title}{short && <span className="cal-ev-time"> {hm(parseDate(ev.start))}</span>}</div>
      {!short && <div className="cal-ev-time">{hm(parseDate(ev.start))}〜{hm(parseDate(ev.end))}{ev.meetUrl ? ' ・Meet' : ''}</div>}
      {!short && h > 56 && ev.location && <div className="cal-ev-time">{ev.location}</div>}
      {onResizeDown && <span className="cal-ev-resize" onPointerDown={onResizeDown} />}
    </div>
  );
}

function TimeGrid({ days, events, colorOf, writableOf, hourH, setHourH, onCreate, onOpen, onMove, onColorMenu, touch }) {
  const gutter = touch ? 40 : 56;
  const scrollRef = useRef(null);
  const colsRef = useRef(null);
  const [drag, setDrag] = useState(null);
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);

  // 最初は朝8時あたりを表示
  useLayoutEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = hourH * 7.5; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Ctrl + ホイールで縦方向に拡大縮小（カーソル位置を基準に）
  const hRef = useRef(hourH);
  hRef.current = hourH;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = e => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const cur = hRef.current;
      const rect = el.getBoundingClientRect();
      const y = e.clientY - rect.top;
      const minuteAtCursor = (el.scrollTop + y) / cur * 60;
      const next = clamp(Math.round(cur * (e.deltaY < 0 ? 1.12 : 1 / 1.12)), 20, 180);
      if (next === cur) return;
      hRef.current = next;
      setHourH(next);
      requestAnimationFrame(() => { el.scrollTop = minuteAtCursor / 60 * next - y; });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setHourH]);

  // スマホ：2本指でつまんで拡大・縮小（指の間の時刻を基準に）
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !touch) return undefined;
    let pinch = null;
    const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const start = e => {
      if (e.touches.length !== 2) return;
      const rect = el.getBoundingClientRect();
      const y = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
      pinch = { d: dist(e.touches), h: hRef.current, y, minute: (el.scrollTop + y) / hRef.current * 60 };
    };
    const move = e => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const next = clamp(Math.round(pinch.h * dist(e.touches) / pinch.d), 24, 160);
      if (next === hRef.current) return;
      hRef.current = next;
      setHourH(next);
      requestAnimationFrame(() => { el.scrollTop = pinch ? pinch.minute / 60 * next - pinch.y : el.scrollTop; });
    };
    const end = e => { if (e.touches.length < 2) pinch = null; };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => { el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move); el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', end); };
  }, [touch, setHourH]);

  const pos = e => {
    const r = colsRef.current.getBoundingClientRect();
    const day = clamp(Math.floor((e.clientX - r.left) / (r.width / days.length)), 0, days.length - 1);
    const min = clamp((e.clientY - r.top) / hourH * 60, 0, 24 * 60);
    return { day, min };
  };

  const dragRef = useRef(null);
  const setDragBoth = d => { dragRef.current = d; setDrag(d); };
  useEffect(() => {
    if (!drag) return;
    const move = e => {
      const d = dragRef.current;
      if (!d) return;
      const moved = d.moved || Math.abs(e.clientX - d.x0) > 4 || Math.abs(e.clientY - d.y0) > 4;
      setDragBoth({ ...d, cur: pos(e), moved });
    };
    const up = () => {
      const d = dragRef.current;
      setDragBoth(null);
      if (d) finish(d);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [drag ? drag.kind : null]); // eslint-disable-line react-hooks/exhaustive-deps

  function finish(d) {
    if (d.kind === 'create') {
      const a = snap(Math.min(d.start.min, d.cur.min)), b = snap(Math.max(d.start.min, d.cur.min));
      const day = days[d.start.day];
      const s = addMinutes(startOfDay(day), d.moved ? a : Math.floor(d.start.min / 30) * 30);
      const e = d.moved && b - a >= SNAP ? addMinutes(startOfDay(day), b) : addMinutes(s, 60);
      onCreate({ start: toLocalISO(s), end: toLocalISO(e), allDay: false });
      return;
    }
    if (!d.moved) { onOpen(d.ev); return; }
    const res = result(d);
    if (res) onMove(d.ev, res.start, res.end);
  }

  function result(d) {
    if (!d || !d.cur) return null;
    const s0 = parseDate(d.ev.start), e0 = parseDate(d.ev.end);
    if (d.kind === 'move') {
      const dayShift = d.cur.day - d.start.day;
      const minShift = snap(d.cur.min - d.start.min);
      const s = addMinutes(addDays(s0, dayShift), minShift);
      return { start: s, end: new Date(s.getTime() + (e0 - s0)) };
    }
    if (d.kind === 'resize') {
      const e = addMinutes(e0, snap(d.cur.min - d.start.min));
      return { start: s0, end: e > addMinutes(s0, SNAP) ? e : addMinutes(s0, SNAP) };
    }
    return null;
  }

  // ドラッグ中の見た目（移動・伸縮した予定を仮表示）
  const shown = useMemo(() => {
    if (!drag || !drag.moved || drag.kind === 'create') return events;
    const r = result(drag);
    if (!r) return events;
    return events.map(ev => (ev === drag.ev ? { ...ev, start: toLocalISO(r.start), end: toLocalISO(r.end), _preview: true } : ev));
  }, [events, drag]); // eslint-disable-line react-hooks/exhaustive-deps

  const startDrag = (kind, ev) => e => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (kind !== 'create' && !writableOf(ev)) { onOpen(ev); return; }
    const p = pos(e);
    setDragBoth({ kind, ev, start: p, cur: p, x0: e.clientX, y0: e.clientY, moved: false });
  };

  const sel = drag && drag.kind === 'create' && drag.moved
    ? { day: drag.start.day, a: snap(Math.min(drag.start.min, drag.cur.min)), b: snap(Math.max(drag.start.min, drag.cur.min)) } : null;
  const hours = Array.from({ length: 24 }, (_, i) => i);

  return (
    <div className="tg">
      <div className="tg-head" style={{ gridTemplateColumns: `${gutter}px repeat(${days.length}, minmax(0, 1fr))` }}>
        <span />
        {days.map(d => (
          <div key={+d} className={'tg-day' + (sameDay(d, now) ? ' today' : '')}>
            <span className="dow">{DOW[d.getDay()]}</span><span className="num">{d.getDate()}</span>
          </div>
        ))}
      </div>
      <div className="tg-allday" style={{ gridTemplateColumns: `${gutter}px repeat(${days.length}, minmax(0, 1fr))` }}>
        <span className="tg-allday-label">終日</span>
        {days.map(d => (
          <div key={+d} className="tg-allday-cell" onDoubleClick={() => onCreate({ start: ymd(d), end: ymd(addDays(d, 1)), allDay: true })}
            onClick={touch ? e => { if (e.target === e.currentTarget) onCreate({ start: ymd(d), end: ymd(addDays(d, 1)), allDay: true }); } : undefined}>
            {allDayOn(shown, d).map(ev => (
              <button key={ev.id} className="chip-ev" style={{ background: colorOf(ev), color: textOn(colorOf(ev)) }} onClick={() => onOpen(ev)} onContextMenu={e => onColorMenu(e, ev)} title={ev.title}>{ev.title}</button>
            ))}
          </div>
        ))}
      </div>
      <div className="tg-scroll" ref={scrollRef}>
        <div className="tg-body" style={{ height: hourH * 24, gridTemplateColumns: `${gutter}px minmax(0, 1fr)` }}>
          <div className="tg-gutter">
            {hours.map(h => <span key={h} style={{ top: h * hourH }}>{h === 0 ? '' : `${h}:00`}</span>)}
          </div>
          <div className="tg-cols" ref={colsRef} style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`, backgroundSize: `100% ${hourH}px` }}>
            {days.map((d, di) => (
              <div key={+d} className={'tg-col' + (sameDay(d, now) ? ' today' : '')}
                onPointerDown={touch ? undefined : e => { if (e.button === 0 && e.target === e.currentTarget) startDrag('create')(e); }}
                onClick={touch ? e => {
                  if (e.target !== e.currentTarget) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  const s = addMinutes(startOfDay(d), Math.floor(clamp((e.clientY - r.top) / hourH * 60, 0, 23.5 * 60) / 30) * 30);
                  onCreate({ start: toLocalISO(s), end: toLocalISO(addMinutes(s, 60)), allDay: false });
                } : undefined}>
                {sel && sel.day === di && <div className="tg-sel" style={{ top: sel.a / 60 * hourH, height: Math.max((sel.b - sel.a) / 60 * hourH, 6) }}>{`${hm(addMinutes(startOfDay(d), sel.a))}〜${hm(addMinutes(startOfDay(d), sel.b))}`}</div>}
                {touch && layoutDay(shown, d).map(it => (
                  <TouchEventBlock key={it.ev.id} it={it} color={colorOf(it.ev)} hourH={hourH} onOpen={onOpen} onLong={onColorMenu} />
                ))}
                {!touch && layoutDay(shown, d).map(it => (
                  <EventBlock key={it.ev.id + (it.ev._preview ? 'p' : '')} it={it} color={colorOf(it.ev)} hourH={hourH} preview={it.ev._preview}
                    onPointerDown={startDrag('move', it.ev)} onContextMenu={e => onColorMenu(e, it.ev)}
                    onResizeDown={writableOf(it.ev) ? startDrag('resize', it.ev) : null} />
                ))}
                {sameDay(d, now) && <div className="tg-now" style={{ top: (now.getHours() * 60 + now.getMinutes()) / 60 * hourH }} />}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function MonthGrid({ anchor, weekStart, events, colorOf, rowH, setRowH, onOpen, onDay, onCreate, onColorMenu, touch }) {
  const ref = useRef(null);
  const start = startOfWeek(startOfMonth(anchor), weekStart);
  const today = new Date();
  const rRef = useRef(rowH);
  rRef.current = rowH;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = e => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const next = clamp(Math.round(rRef.current * (e.deltaY < 0 ? 1.12 : 1 / 1.12)), 72, 320);
      rRef.current = next;
      setRowH(next);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setRowH]);
  const maxChips = Math.max(1, Math.floor((rowH - 30) / 22));
  return (
    <div className="mg" ref={ref}>
      <div className="mg-head">{Array.from({ length: 7 }, (_, i) => <span key={i}>{DOW[(i + weekStart) % 7]}</span>)}</div>
      <div className="mg-body" style={{ gridAutoRows: `minmax(${rowH}px, auto)` }}>
        {Array.from({ length: 42 }, (_, i) => {
          const d = addDays(start, i);
          const list = eventsOnDay(events, d);
          return (
            <div key={i} className={'mg-cell' + (d.getMonth() !== anchor.getMonth() ? ' out' : '')}
              onClick={touch ? () => onDay(d) : undefined}
              onDoubleClick={e => { if (e.target === e.currentTarget) onCreate({ start: toLocalISO(addMinutes(startOfDay(d), 600)), end: toLocalISO(addMinutes(startOfDay(d), 660)), allDay: false }); }}>
              <button className={'mg-num' + (sameDay(d, today) ? ' today' : '')} onClick={() => onDay(d)} aria-label={`${d.getMonth() + 1}月${d.getDate()}日を日表示`}>{d.getDate()}</button>
              {list.slice(0, maxChips).map(ev => (
                <button key={ev.id + ymd(d)} className={'mg-ev' + (ev.allDay ? ' allday' : '')} onClick={e => { e.stopPropagation(); if (touch) onDay(d); else onOpen(ev); }} onContextMenu={e => onColorMenu(e, ev)} title={ev.title}
                  style={ev.allDay ? { background: colorOf(ev), color: textOn(colorOf(ev)) } : undefined}>
                  {!ev.allDay && <span className="dot" style={{ background: colorOf(ev), width: 7, height: 7 }} />}
                  {!ev.allDay && <span className="t">{hm(parseDate(ev.start))}</span>}{ev.title}
                </button>
              ))}
              {list.length > maxChips && <button className="mg-more" onClick={() => onDay(d)}>他 {list.length - maxChips} 件</button>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function CalendarView({ settings, status, onStatus, sideWidth, showToast, mobile, theme, onTheme }) {
  const weekStart = Number(settings.weekStart || 0);
  const VIEW_KEY = mobile ? 'bsm.calViewM' : 'bsm.calView';
  const [view, setView] = useState(() => load(VIEW_KEY, mobile ? '3day' : 'week'));
  const [calPanel, setCalPanel] = useState(false);
  useBack(() => { setCalPanel(false); return true; }, !!(mobile && calPanel));
  const [anchor, setAnchor] = useState(() => new Date());
  const [calendars, setCalendars] = useState([]);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [hourH, setHourHRaw] = useState(() => load('bsm.calHourH', 48));
  const [rowH, setRowHRaw] = useState(() => load(mobile ? 'bsm.calRowHM' : 'bsm.calRowH', mobile ? 96 : 120));
  const [dialog, setDialog] = useState(null);
  const hidden = useMemo(() => new Set(status.hidden || []), [status.hidden]);
  const connected = status.connected && !status.needsReauth;
  const showLoader = useDelayed(loading, 300);
  const reqId = useRef(0);

  const setHourH = useCallback(v => { setHourHRaw(v); save('bsm.calHourH', v); }, []);
  const setRowH = useCallback(v => { setRowHRaw(v); save(mobile ? 'bsm.calRowHM' : 'bsm.calRowH', v); }, [mobile]);
  useEffect(() => { save(VIEW_KEY, view); }, [view, VIEW_KEY]);

  useEffect(() => {
    if (!connected) return;
    api.gcal.calendars().then(setCalendars).catch(e => setErr(e.message));
  }, [connected]);

  const visibleIds = calendars.filter(c => !hidden.has(c.id)).map(c => c.id);
  const [rs, re] = viewRange(view, anchor, weekStart);

  const reload = useCallback(async () => {
    if (!connected || calendars.length === 0) return;
    const id = ++reqId.current;
    setLoading(true); setErr('');
    try {
      const list = await api.gcal.events(calendars.map(c => c.id), toLocalISO(addDays(rs, -1)), toLocalISO(addDays(re, 1)));
      if (id === reqId.current) setEvents(list);
    } catch (e) { if (id === reqId.current) setErr(e.message); }
    if (id === reqId.current) setLoading(false);
  }, [connected, calendars, +rs, +re]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { reload(); }, [reload]);
  useEffect(() => {
    const t = setInterval(reload, 2 * 60 * 1000);
    const onFocus = () => reload();
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus); };
  }, [reload]);

  // キーボード：T 今日 / ← → 前後 / D W M 表示切替 / N 新規
  useEffect(() => {
    const onKey = e => {
      if (mobile || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || dialog) return;
      if (e.key === 't') setAnchor(new Date());
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'd') setView('day');
      else if (e.key === 'w') setView('week');
      else if (e.key === 'm') setView('month');
      else if (e.key === 'n') newEvent();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const calById = useMemo(() => Object.fromEntries(calendars.map(c => [c.id, c])), [calendars]);
  const calColor = ev => (calById[ev.calendarId] || {}).color || '#1C7ED6';
  const colorOf = ev => (ev.colorId && EVENT_COLORS[ev.colorId] ? EVENT_COLORS[ev.colorId][0] : calColor(ev));
  const [colorMenu, setColorMenu] = useState(null);
  const openColorMenu = (e, ev) => {
    e.preventDefault(); e.stopPropagation();
    if (!writableOf(ev)) return;
    setColorMenu({ x: e.clientX, y: e.clientY, ev });
  };
  useEffect(() => {
    if (!colorMenu) return;
    const close = () => setColorMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close); };
  }, [colorMenu]);
  async function changeColor(ev, colorId) {
    const same = x => x.id === ev.id && x.calendarId === ev.calendarId;
    setEvents(list => list.map(x => (same(x) ? { ...x, colorId } : x)));
    try {
      const saved = await api.gcal.color({ calendarId: ev.calendarId, id: ev.id, colorId });
      setEvents(list => list.map(x => (same(x) ? saved : x)));
    } catch (e) { showToast(`色を変えられませんでした：${e.message}`); reload(); }
  }
  const writableOf = ev => !!(calById[ev.calendarId] || {}).writable;
  const shown = events.filter(ev => !hidden.has(ev.calendarId));

  function step(n) {
    setAnchor(a => (view === 'day' ? addDays(a, n) : view === '3day' ? addDays(a, 3 * n) : view === 'week' ? addDays(a, 7 * n) : new Date(a.getFullYear(), a.getMonth() + n, 1)));
  }
  function newEvent(times) {
    const base = new Date(); base.setMinutes(base.getMinutes() < 30 ? 30 : 60, 0, 0);
    const day = view === 'day' || (view === '3day' && !sameDay(rs, new Date())) || !(new Date() >= rs && new Date() < re) ? (() => { const d = new Date(rs); d.setHours(10, 0, 0, 0); return d; })() : base;
    setDialog(times || { start: toLocalISO(day), end: toLocalISO(addMinutes(day, 60)), allDay: false });
  }

  const [scopeAsk, setScopeAsk] = useState(null); // 繰り返し予定をドラッグしたとき { ev, start, end }
  function moveEvent(ev, start, end) {
    if (ev.recurringEventId) { setScopeAsk({ ev, start, end }); return; }
    doMove(ev, start, end, 'this');
  }
  async function doMove(ev, start, end, scope) {
    const notify = ev.guests.length > 0 && ev.organizerSelf
      ? window.confirm(`「${ev.title}」の時間を ${start.getMonth() + 1}/${start.getDate()} ${hm(start)}〜${hm(end)} に変更します。\n\nゲスト ${ev.guests.length} 人に変更を知らせますか？\nOK：知らせる　／　キャンセル：知らせずに変更`)
      : false;
    const patch = { ...ev, start: toLocalISO(start), end: toLocalISO(end), prevStart: ev.start };
    setEvents(list => list.map(x => (x.id === ev.id && x.calendarId === ev.calendarId ? patch : x)));
    try {
      const saved = await api.gcal.move(patch, { notify, scope });
      if (saved && saved.series) reload();
      else setEvents(list => list.map(x => (x.id === ev.id && x.calendarId === ev.calendarId ? saved : x)));
      showToast(`「${ev.title}」を ${hm(start)}〜${hm(end)} に変更しました${notify ? '（ゲストに通知）' : ''}`);
    } catch (e) { showToast(`変更できませんでした：${e.message}`); reload(); }
  }

  if (!connected) {
    return (
      <div className={'cal-main' + (mobile ? ' m-cal-setup' : '')}>
        {mobile && <MobileHeader mode="calendar" theme={theme} onTheme={onTheme} />}
        <div className="card cal-setup">
          <div className="dialog-title"><h2>Googleカレンダーをつなぐ</h2><span className="marker-sticker">Plug it in.</span></div>
          <p className="sub">Gmail のカレンダーをこの画面で見たり、予定を作ったりできるようにします。最初の1回だけ準備が必要です。</p>
          <CalendarSetup status={status} onStatus={onStatus} />
        </div>
      </div>
    );
  }

  const days = view === 'day' ? [startOfDay(anchor)] : Array.from({ length: view === '3day' ? 3 : 7 }, (_, i) => addDays(rs, i));

  const eventDialog = dialog && (
    <EventDialog
      event={dialog} calendars={calendars}
      onClose={() => setDialog(null)}
      onSaved={(saved, isNew, scope) => {
        const prev = dialog;
        setDialog(null);
        if (saved.series) reload();
        else setEvents(list => (isNew ? [...list, saved] : list.map(x => (x.id === prev.id && x.calendarId === prev.calendarId ? saved : x))));
        showToast((isNew ? `「${saved.title}」を作成しました` : `「${saved.title}」を保存しました`) + (scope === 'all' ? '（すべての予定）' : scope === 'following' ? '（これ以降の予定）' : ''));
        setTimeout(reload, 800);
      }}
      onDeleted={(ev, scope) => {
        setDialog(null);
        setEvents(list => list.filter(x => !(x.id === ev.id && x.calendarId === ev.calendarId)));
        if (scope === 'all' || scope === 'following') reload();
        showToast(`「${ev.title}」を削除しました` + (scope === 'all' ? '（すべての予定）' : scope === 'following' ? '（これ以降の予定）' : ''));
      }}
    />
  );
  const scopeEl = scopeAsk && (
    <ScopeDialog title={`「${scopeAsk.ev.title}」の時間を変更`} action="save" onCancel={() => setScopeAsk(null)}
      onChoose={sc => { const a = scopeAsk; setScopeAsk(null); doMove(a.ev, a.start, a.end, sc); }} />
  );
  const colorMenuEl = colorMenu && (
    <ColorMenu x={colorMenu.x} y={colorMenu.y} event={colorMenu.ev} calendarColor={calColor(colorMenu.ev)}
      onPick={id => changeColor(colorMenu.ev, id)} onEdit={() => setDialog(colorMenu.ev)} onClose={() => setColorMenu(null)} />
  );

  if (mobile) {
    // ---- スマホ版：3日表示が基本・左右スワイプで前後・2本指で拡大縮小 ----
    const mTitle = view === 'month' || view === 'week' || view === '3day'
      ? `${rs.getFullYear()}年${(view === 'month' ? anchor : rs).getMonth() + 1}月`
      : `${anchor.getMonth() + 1}月${anchor.getDate()}日（${DOW[anchor.getDay()]}）`;
    return (
      <div className="m-cal">
        <MobileHeader mode="calendar" theme={theme} onTheme={onTheme}>
          <button className="m-today" onClick={() => setAnchor(new Date())}>今日</button>
        </MobileHeader>
        <div className="m-cal-bar">
          <button className="m-icon-btn sm" aria-label="前へ" onClick={() => step(-1)}>‹</button>
          <h2 className="m-cal-title">{mTitle}</h2>
          <button className="m-icon-btn sm" aria-label="次へ" onClick={() => step(1)}>›</button>
          <div className="spacer" />
          <div className="m-seg" role="group" aria-label="表示切替">
            {[['day', '日'], ['3day', '3日'], ['week', '週'], ['month', '月']].map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} aria-pressed={view === k} onClick={() => setView(k)}>{l}</button>)}
          </div>
        </div>
        {err && <div className="m-banner bad">{err}</div>}
        <div className={'cal-body m-cal-body v-' + view}
          onTouchStart={e => { if (e.touches.length === 1) e.currentTarget._sw = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() }; else e.currentTarget._sw = null; }}
          onTouchEnd={e => {
            const sw = e.currentTarget._sw; e.currentTarget._sw = null;
            if (!sw || !e.changedTouches[0]) return;
            const dx = e.changedTouches[0].clientX - sw.x, dy = e.changedTouches[0].clientY - sw.y;
            if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6 && Date.now() - sw.t < 600) step(dx < 0 ? 1 : -1);
          }}>
          {showLoader && <div className="list-loading"><NotebookLoader /></div>}
          {view === 'month'
            ? <MonthGrid touch anchor={anchor} weekStart={weekStart} events={shown} colorOf={colorOf} rowH={rowH} setRowH={setRowH}
                onOpen={ev => setDialog(ev)} onDay={d => { setAnchor(d); setView('day'); }} onCreate={t => newEvent(t)} onColorMenu={openColorMenu} />
            : <TimeGrid touch days={days} events={shown} colorOf={colorOf} writableOf={writableOf} hourH={hourH} setHourH={setHourH}
                onCreate={t => newEvent(t)} onOpen={ev => setDialog(ev)} onMove={moveEvent} onColorMenu={openColorMenu} />}
        </div>
        <div className="m-cal-foot">
          <button className="m-chip-btn" onClick={() => setCalPanel(true)}>表示するカレンダー</button>
          <button className="m-icon-btn sm" aria-label="予定を再読み込み" onClick={reload}><IconRefresh size={17} /></button>
        </div>
        <button className="m-fab" onClick={() => newEvent()}><IconPlus size={20} />予定</button>
        {calPanel && (
          <div className="m-sheet-overlay" onClick={() => setCalPanel(false)}>
            <div className="m-sheet" onClick={e => e.stopPropagation()}>
              <div className="m-sheet-grip" />
              <div className="m-sheet-title">表示するカレンダー</div>
              <div className="m-sheet-items">
                {calendars.map(c => (
                  <label key={c.id} className="m-sheet-item">
                    <input type="checkbox" checked={!hidden.has(c.id)} style={{ accentColor: c.color, width: 20, height: 20 }}
                      onChange={async e => { const next = e.target.checked ? [...hidden].filter(x => x !== c.id) : [...hidden, c.id]; onStatus({ ...status, hidden: await api.gcal.setHidden(next) }); }} />
                    <span className="m-sheet-label">{c.name}</span>
                    {!c.writable && <small>閲覧のみ</small>}
                  </label>
                ))}
              </div>
              <div className="m-sheet-note">{status.email}</div>
            </div>
          </div>
        )}
        {colorMenuEl}
        {eventDialog}{scopeEl}
      </div>
    );
  }

  return (
    <div className="cal-main">
      <aside className="cal-side" style={{ width: sideWidth }}>
        <button className="btn-primary" onClick={() => newEvent()} style={{ justifyContent: 'center' }}><IconPlus size={16} />新しい予定</button>
        <MiniMonth anchor={anchor} view={view} weekStart={weekStart} onPick={d => setAnchor(d)} />
        <div className="cal-list">
          <div className="nav-label"><span className="tag-sticker">CALENDARS</span>カレンダー</div>
          {calendars.map(c => (
            <label key={c.id} className="cal-item">
              <input type="checkbox" checked={!hidden.has(c.id)} style={{ accentColor: c.color }}
                onChange={async e => { const next = e.target.checked ? [...hidden].filter(x => x !== c.id) : [...hidden, c.id]; onStatus({ ...status, hidden: await api.gcal.setHidden(next) }); }} />
              <span className="cal-name">{c.name}</span>
              {!c.writable && <small>閲覧のみ</small>}
            </label>
          ))}
          <div className="tree-hint">{status.email}</div>
        </div>
      </aside>

      <section className="card cal-card">
        <div className="cal-toolbar">
          <button className="btn" onClick={() => setAnchor(new Date())}>今日</button>
          <div className="cal-nav">
            <button className="icon-btn" aria-label="前へ" onClick={() => step(-1)}>‹</button>
            <button className="icon-btn" aria-label="次へ" onClick={() => step(1)}>›</button>
          </div>
          <h2 className="cal-title">{rangeTitle(view, anchor, weekStart)}</h2>
          <div className="spacer" />
          {err && <span className="cal-err" title={err}>{err}</span>}
          <span className="cal-zoom-hint">Ctrl＋ホイールで拡大・縮小</span>
          <div className="seg cal-seg" role="group" aria-label="表示">
            {[['day', '日'], ['week', '週'], ['month', '月']].map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} aria-pressed={view === k} onClick={() => setView(k)}>{l}</button>)}
          </div>
          <button className="icon-btn" aria-label="予定を再読み込み" title="再読み込み" onClick={reload}><IconRefresh size={17} /></button>
        </div>
        <div className="cal-body">
          {showLoader && <div className="list-loading"><NotebookLoader /></div>}
          {view === 'month'
            ? <MonthGrid anchor={anchor} weekStart={weekStart} events={shown} colorOf={colorOf} rowH={rowH} setRowH={setRowH}
                onOpen={ev => setDialog(ev)} onDay={d => { setAnchor(d); setView('day'); }} onCreate={t => newEvent(t)} onColorMenu={openColorMenu} />
            : <TimeGrid days={days} events={shown} colorOf={colorOf} writableOf={writableOf} hourH={hourH} setHourH={setHourH}
                onCreate={t => newEvent(t)} onOpen={ev => setDialog(ev)} onMove={moveEvent} onColorMenu={openColorMenu} />}
        </div>
      </section>

      {colorMenuEl}
      {eventDialog}{scopeEl}
    </div>
  );
}
