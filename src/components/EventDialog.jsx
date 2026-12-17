import React, { useEffect, useMemo, useRef, useState } from 'react';
import { descriptionParts, looksLikeHtml, firstUrl } from '../linkify.js';
import { useBack } from '../back.js';
import { IconX, IconTrash } from './Icons.jsx';
import { parseDate, ymd, hm, toLocalISO, addDays } from '../cal.js';
import { Swatches } from './ColorPicker.jsx';
import { ScopeChoice, SCOPES } from './RecurScope.jsx';

const api = window.bsm;
const EMAIL = /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/;
const STATUS = { accepted: '参加', declined: '不参加', tentative: '未定', needsAction: '未回答' };

const LAST_CAL = 'bsm.lastCalendar';
// 新しい予定の追加先：前回選んだカレンダー → メインのカレンダー → 書き込めるもの
function defaultCalendar(calendars) {
  let last = null;
  try { last = localStorage.getItem(LAST_CAL); } catch (e) { /* noop */ }
  const w = calendars.filter(c => c.writable);
  return ((last && w.find(c => c.id === last)) || w.find(c => c.primary) || w[0] || {}).id;
}

function initialForm(event, calendars) {
  const s = parseDate(event.start), e = parseDate(event.end);
  const endForDisplay = event.allDay ? addDays(e, -1) : e; // 終日予定の終了日は「翌日」で持つので表示は1日戻す
  return {
    title: event.title || '',
    calendarId: event.calendarId || defaultCalendar(calendars),
    allDay: !!event.allDay,
    startDate: ymd(s), startTime: hm(s),
    endDate: ymd(endForDisplay), endTime: hm(e),
    location: event.location || '',
    description: event.description || '',
    guests: (event.guests || []).map(g => g.email),
    meet: !!event.meetUrl || !!event.meet,
    colorId: event.colorId || null
  };
}

export default function EventDialog({ event, calendars, onClose, onSaved, onDeleted }) {
  useBack(() => { onClose(); return true; });
  const isNew = !event.id;
  const cal = calendars.find(c => c.id === event.calendarId);
  const readOnly = !isNew && (!cal || !cal.writable);
  const [f, setF] = useState(() => initialForm(event, calendars));
  const [guestInput, setGuestInput] = useState('');
  const [descEdit, setDescEdit] = useState(false); // 説明：最初はリンクを押せる表示、「編集する」で入力欄に
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState(null); // { kind: 'save'|'delete', count }
  const set = patch => setF(x => ({ ...x, ...patch }));
  const writable = calendars.filter(c => c.writable);
  const statusOf = useMemo(() => Object.fromEntries((event.guests || []).map(g => [g.email, g.status])), [event]);
  const [names, setNames] = useState(() => Object.fromEntries((event.guests || []).filter(g => g.name).map(g => [g.email, g.name])));
  useEffect(() => { if (!readOnly && api.gcal.warmGuests) api.gcal.warmGuests().catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function addGuests(text) {
    const list = String(text).split(/[\s,、;]+/).map(x => x.trim()).filter(Boolean);
    const bad = list.filter(x => !EMAIL.test(x));
    const good = list.filter(x => EMAIL.test(x));
    if (good.length) set({ guests: [...new Set([...f.guests, ...good])] });
    setGuestInput(bad.join(', '));
    if (bad.length) setErr(`メールアドレスの形式ではありません：${bad.join(', ')}`); else setErr('');
  }

  function build() {
    if (f.allDay) {
      const s = new Date(f.startDate + 'T00:00:00'), e = addDays(new Date(f.endDate + 'T00:00:00'), 1);
      if (e <= s) throw new Error('終了日が開始日より前になっています');
      return { start: ymd(s), end: ymd(e), allDay: true };
    }
    const s = new Date(`${f.startDate}T${f.startTime}:00`), e = new Date(`${f.endDate}T${f.endTime}:00`);
    if (!(e > s)) throw new Error('終了が開始より前になっています');
    return { start: toLocalISO(s), end: toLocalISO(e), allDay: false };
  }

  // ゲストがいる＝相手にメールが届くので、保存前に必ず確認する
  const newGuests = f.guests.filter(g => !(event.guests || []).some(x => x.email === g));
  const recurring = !isNew && !!event.recurringEventId;
  const [scope, setScope] = useState('this');
  const scopeLabel = recurring ? `（${SCOPES.find(x => x.id === scope).label}）` : '';
  function trySave() {
    setErr('');
    if (guestInput.trim()) { addGuests(guestInput); return; }
    try { build(); } catch (e) { setErr(e.message); return; }
    if (recurring) { setConfirm({ kind: 'scope', action: 'save' }); return; }
    afterScopeSave('this');
  }
  function afterScopeSave(sc) {
    setScope(sc);
    if (f.guests.length && (isNew || event.organizerSelf !== false)) { setConfirm({ kind: 'save', count: f.guests.length, fresh: newGuests.length, scope: sc }); return; }
    save(false, sc);
  }

  async function save(notify, sc = scope) {
    setBusy(true); setErr('');
    try {
      const times = build();
      const payload = { ...event, ...times, title: f.title.trim(), calendarId: f.calendarId, location: f.location, description: f.description, guests: f.guests, meet: f.meet, colorId: f.colorId,
        prevStart: event.start, fromCalendarId: isNew ? undefined : event.calendarId };
      const saved = isNew ? await api.gcal.create(payload, { notify }) : await api.gcal.update(payload, { notify, scope: sc });
      if (isNew) { try { localStorage.setItem(LAST_CAL, f.calendarId); } catch (e) { /* noop */ } }
      onSaved(saved, isNew, sc);
    } catch (e) { setErr(e.message); setBusy(false); setConfirm(null); }
  }

  async function remove(notify, sc = scope) {
    setBusy(true); setErr('');
    try { await api.gcal.remove(event, { notify, scope: sc }); onDeleted(event, sc); } catch (e) { setErr(e.message); setBusy(false); setConfirm(null); }
  }

  function tryDelete() {
    if (recurring) { setConfirm({ kind: 'scope', action: 'delete' }); return; }
    afterScopeDelete('this');
  }
  function afterScopeDelete(sc) {
    setScope(sc);
    if ((event.guests || []).length && event.organizerSelf !== false) setConfirm({ kind: 'delete', count: event.guests.length });
    else setConfirm({ kind: 'delete-plain' });
  }

  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog event-dialog" role="dialog" aria-modal="true" aria-label={isNew ? '予定を作成' : '予定'}
        onKeyDown={e => { if (e.key === 'Escape') onClose(); if (e.ctrlKey && e.key === 'Enter' && !readOnly && !confirm) trySave(); }}>
        <div className="dialog-title" style={{ justifyContent: 'space-between' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {cal && <span className="dot" style={{ background: cal.color, width: 12, height: 12 }} />}
            <h2>{isNew ? '予定を作成' : readOnly ? '予定の詳細' : '予定を編集'}</h2>
          </span>
          <button className="icon-btn" aria-label="閉じる" onClick={onClose}><IconX size={18} /></button>
        </div>

        {confirm ? (
          <div className="section">
            {confirm.kind === 'scope' && (
              <ScopeChoice action={confirm.action} busy={busy} onBack={() => setConfirm(null)}
                onChoose={sc => (confirm.action === 'delete' ? afterScopeDelete(sc) : afterScopeSave(sc))} />
            )}
            {confirm.kind === 'save' && (<>
              <div className="warn-box" style={{ background: 'var(--yellow-soft)', color: 'var(--text)' }}>
                {scopeLabel}ゲスト {confirm.count} 人に{isNew ? '招待' : '予定の変更'}メールを送ります。{!isNew && confirm.fresh ? `（新しいゲスト ${confirm.fresh} 人には招待が届きます）` : ''}
              </div>
              <div className="dialog-foot">
                <button className="btn-ghost" onClick={() => setConfirm(null)} disabled={busy}>戻る</button>
                <button className="btn-ghost" onClick={() => save(false)} disabled={busy}>送らずに保存</button>
                <button className="btn-sticker" style={{ height: 44 }} onClick={() => save(true)} disabled={busy}>{busy ? '保存中…' : '送信して保存'}</button>
              </div>
            </>)}
            {confirm.kind === 'delete' && (<>
              <div className="warn-box">この予定{scopeLabel}を削除します。ゲスト {confirm.count} 人にキャンセルを知らせますか？削除は元に戻せません。</div>
              <div className="dialog-foot">
                <button className="btn-ghost" onClick={() => setConfirm(null)} disabled={busy}>戻る</button>
                <button className="btn-ghost" onClick={() => remove(false)} disabled={busy}>知らせずに削除</button>
                <button className="btn-danger" onClick={() => remove(true)} disabled={busy}>{busy ? '削除中…' : 'キャンセルを知らせて削除'}</button>
              </div>
            </>)}
            {confirm.kind === 'delete-plain' && (<>
              <div className="warn-box">「{event.title}」{scopeLabel}を削除します。元に戻せません。</div>
              <div className="dialog-foot">
                <button className="btn-ghost" onClick={() => setConfirm(null)} disabled={busy}>戻る</button>
                <button className="btn-danger" onClick={() => remove(false)} disabled={busy}>{busy ? '削除中…' : '削除する'}</button>
              </div>
            </>)}
            {err && <span className="err" style={{ color: 'var(--danger)', fontSize: 13 }}>{err}</span>}
          </div>
        ) : (<>
          <input className="event-title" placeholder="タイトルを追加" value={f.title} onChange={e => set({ title: e.target.value })} disabled={readOnly} autoFocus={isNew} aria-label="タイトル" />

          <CalendarPicker calendars={readOnly ? calendars.filter(c => c.id === f.calendarId) : writable} value={f.calendarId}
            locked={readOnly || recurring} lockedNote={recurring ? '繰り返しの予定はカレンダーを移せません' : ''}
            label={isNew ? '追加先のカレンダー' : 'カレンダー'} onChange={id => set({ calendarId: id })} />

          <div className="event-when">
            <div className="row">
              <input type="date" aria-label="開始日" value={f.startDate} disabled={readOnly}
                onChange={e => { const d = e.target.value; const shift = (new Date(d) - new Date(f.startDate)) / 86400000; set({ startDate: d, endDate: ymd(addDays(new Date(f.endDate + 'T00:00:00'), shift || 0)) }); }} />
              {!f.allDay && <input type="time" aria-label="開始時刻" step="900" value={f.startTime} disabled={readOnly} onChange={e => {
                const [h, m] = e.target.value.split(':').map(Number); const [h0, m0] = f.startTime.split(':').map(Number);
                const [eh, em] = f.endTime.split(':').map(Number); const dur = (eh * 60 + em) - (h0 * 60 + m0);
                const end = h * 60 + m + Math.max(dur, 15);
                set({ startTime: e.target.value, ...(f.startDate === f.endDate && end < 24 * 60 ? { endTime: `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}` } : {}) });
              }} />}
              <span className="to">〜</span>
              <input type="date" aria-label="終了日" value={f.endDate} disabled={readOnly} onChange={e => set({ endDate: e.target.value })} />
              {!f.allDay && <input type="time" aria-label="終了時刻" step="900" value={f.endTime} disabled={readOnly} onChange={e => set({ endTime: e.target.value })} />}
            </div>
            <label className="opt"><input type="checkbox" checked={f.allDay} disabled={readOnly} onChange={e => set({ allDay: e.target.checked })} />終日</label>
          </div>

          <div className="field">
            <label htmlFor="ev-loc">場所</label>
            <div className="ev-loc-row">
              <input id="ev-loc" value={f.location} disabled={readOnly} onChange={e => set({ location: e.target.value })} placeholder="会議室・住所など" />
              {firstUrl(f.location) && <button type="button" className="linkish" onClick={() => api.openExternal(firstUrl(f.location))}>開く</button>}
            </div>
          </div>

          {!readOnly && (
            <div className="field">
              <label>色</label>
              <Swatches value={f.colorId} calendarColor={(calendars.find(c => c.id === f.calendarId) || {}).color || '#1C7ED6'} onPick={id => set({ colorId: id })} />
            </div>
          )}

          <div className="field">
            <label>Google Meet</label>
            {event.meetUrl && f.meet ? (
              <div className="meet-row">
                <button className="btn-sticker" onClick={() => api.openExternal(event.meetUrl)}>Meet に参加</button>
                <span className="meet-url">{event.meetUrl.replace('https://', '')}</span>
                <button className="linkish" onClick={() => api.copy(event.meetUrl)}>リンクをコピー</button>
                {!readOnly && <button className="linkish" onClick={() => set({ meet: false })}>外す</button>}
              </div>
            ) : (
              <label className="opt"><input type="checkbox" checked={f.meet} disabled={readOnly} onChange={e => set({ meet: e.target.checked })} />ビデオ会議（Google Meet）のリンクを付ける</label>
            )}
          </div>

          <div className="field">
            <label htmlFor="ev-guest">ゲスト</label>
            {f.guests.length > 0 && (
              <div className="guest-chips">
                {f.guests.map(g => (
                  <span key={g} className="guest-chip" title={g}>
                    {names[g] ? <>{names[g]} <small className="guest-mail">{g}</small></> : g}{statusOf[g] && <small>{STATUS[statusOf[g]] || statusOf[g]}</small>}
                    {!readOnly && <button aria-label={`${g} を外す`} onClick={() => set({ guests: f.guests.filter(x => x !== g) })}><IconX size={12} /></button>}
                  </span>
                ))}
              </div>
            )}
            {!readOnly && <GuestInput value={guestInput} onChange={setGuestInput} guests={f.guests}
              onAddText={addGuests}
              onPick={c => { set({ guests: [...new Set([...f.guests, c.email])] }); if (c.name) setNames(n => ({ ...n, [c.email]: c.name })); setGuestInput(''); setErr(''); }} />}
          </div>

          <div className="field">
            <div className="ev-desc-head">
              <label htmlFor="ev-desc">説明</label>
              {!readOnly && f.description && <button type="button" className="linkish" onClick={() => setDescEdit(x => !x)}>{descEdit ? 'リンクを表示' : '編集する'}</button>}
            </div>
            {f.description && (readOnly || !descEdit) ? (
              // 説明はリンクを押せる形で表示（編集は「編集する」から）
              <div className="ev-desc-view" onDoubleClick={() => !readOnly && setDescEdit(true)}>
                {descriptionParts(f.description).map((p, i) => (p.href
                  ? <a key={i} href={p.href} onClick={e => { e.preventDefault(); api.openExternal(p.href); }} title={p.href}>{p.text}</a>
                  : <span key={i}>{p.text}</span>))}
              </div>
            ) : (
              <>
                <textarea id="ev-desc" rows={4} value={f.description} disabled={readOnly} autoFocus={descEdit && !!f.description}
                  onChange={e => set({ description: e.target.value })} />
                {looksLikeHtml(f.description) && <small className="hint">Googleで書式つきで書かれた説明です（タグは消さずに編集してください）</small>}
              </>
            )}
          </div>

          {recurring && !readOnly && <div className="detected">繰り返しの予定です。保存・削除のときに「この予定のみ／これ以降／すべて」を選べます。</div>}

          <div className="dialog-foot">
            {err && <span className="err">{err}</span>}
            {!isNew && !readOnly && <button className="btn-ghost danger-text" onClick={tryDelete} style={{ marginRight: err ? 0 : 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}><IconTrash size={15} />削除</button>}
            {event.htmlLink && <button className="btn-ghost" onClick={() => api.openExternal(event.htmlLink)}>Googleで開く</button>}
            {readOnly
              ? <button className="btn-primary" onClick={onClose}>閉じる</button>
              : <button className="btn-sticker" style={{ height: 44, padding: '0 24px', fontSize: 14 }} onClick={trySave} disabled={busy}>{busy ? '保存中…' : '保存'}</button>}
          </div>
        </>)}
      </div>
    </div>
  );
}

// ゲストの入力欄：打つと候補（過去の予定のゲスト・メールでやりとりした人）、空のときは「よく招待する人」
function GuestInput({ value, onChange, guests, onAddText, onPick }) {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const seq = useRef(0);
  const token = value.split(/[,、;]/).pop().trim();
  useEffect(() => {
    if (!open || !api.gcal.suggestGuests) return undefined;
    const my = ++seq.current;
    const t = setTimeout(async () => {
      try { const r = await api.gcal.suggestGuests(token, guests); if (my === seq.current) { setItems(r || []); setHi(token && r && r.length ? 0 : -1); } } catch (e) { /* noop */ }
    }, token ? 80 : 0);
    return () => clearTimeout(t);
  }, [token, open, guests.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = c => {
    const rest = value.split(/[,、;]/).slice(0, -1).join(',').trim();
    if (rest) onAddText(rest);
    onPick(c);
    setHi(-1);
  };
  const show = open && items.length > 0;
  return (
    <div className="guest-input">
      <input id="ev-guest" value={value} placeholder="名前かメールアドレスを入れる（候補から選べます）" autoComplete="off"
        role="combobox" aria-expanded={show} aria-controls="guest-suggest" aria-autocomplete="list"
        onFocus={() => setOpen(true)}
        onChange={e => { onChange(e.target.value); setOpen(true); }}
        onKeyDown={e => {
          if (show && e.key === 'ArrowDown') { e.preventDefault(); setHi(h => (h + 1) % items.length); }
          else if (show && e.key === 'ArrowUp') { e.preventDefault(); setHi(h => (h <= 0 ? items.length - 1 : h - 1)); }
          else if ((e.key === 'Enter' || e.key === 'Tab') && show && hi >= 0) { e.preventDefault(); pick(items[hi]); }
          else if (e.key === 'Enter' && value.trim()) { e.preventDefault(); onAddText(value); }
          else if (e.key === 'Escape' && show) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
        }}
        onBlur={() => setTimeout(() => {
          setOpen(false);
          // メールアドレスの形になっている分だけ入れる（途中まで打った名前は残しておく）
          if (value.split(/[\s,、;]+/).some(x => EMAIL.test(x))) onAddText(value);
        }, 150)} />
      {show && (
        <ul className="guest-suggest" id="guest-suggest" role="listbox">
          {!token && <li className="guest-suggest-head">よく招待する人</li>}
          {items.map((c, i) => (
            <li key={c.email} role="option" aria-selected={i === hi} className={i === hi ? 'on' : ''}
              onMouseDown={e => { e.preventDefault(); pick(c); }} onMouseEnter={() => setHi(i)}>
              <span className="guest-av">{(c.name || c.email).slice(0, 1).toUpperCase()}</span>
              <span className="guest-txt"><b>{c.name || c.email}</b>{c.name && <small>{c.email}</small>}</span>
              {c.meetings > 0 && <span className="guest-tag">予定 {c.meetings}回</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// 追加先のカレンダー：色つきのボタンで選ぶ（1つしかなければ名前だけ）
function CalendarPicker({ calendars, value, onChange, locked, lockedNote, label }) {
  const cur = calendars.find(c => c.id === value) || calendars[0];
  if (!cur) return null;
  if (locked || calendars.length < 2) {
    return (
      <div className="cal-pick one">
        <span className="cal-pick-label">{label}</span>
        <span className="cal-chip on" style={{ '--c': cur.color }}><span className="dot" style={{ background: cur.color }} />{cur.name}</span>
        {locked && lockedNote && calendars.length > 1 && <small className="hint">{lockedNote}</small>}
      </div>
    );
  }
  return (
    <div className="cal-pick" role="radiogroup" aria-label={label}>
      <span className="cal-pick-label">{label}</span>
      {calendars.map(c => (
        <button key={c.id} type="button" role="radio" aria-checked={c.id === value} className={'cal-chip' + (c.id === value ? ' on' : '')}
          style={{ '--c': c.color }} onClick={() => onChange(c.id)} title={c.name}>
          <span className="dot" style={{ background: c.color }} />{c.name}{c.primary && <small>メイン</small>}
        </button>
      ))}
    </div>
  );
}
