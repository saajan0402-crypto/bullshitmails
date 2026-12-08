import React, { useEffect, useState } from 'react';
import { useBack } from '../back.js';
import { isoAt, jstHM, addDays, LEAVE_KINDS, LEAVE_UNITS, jstDate } from './labor.js';
import { DOW } from './api.js';

export function Dialog({ title, sticker, sub, onClose, children, foot, wide, className }) {
  useBack(() => { onClose(); return true; });
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={'dialog bz-dialog' + (wide ? ' wide' : '') + (className ? ' ' + className : '')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="dialog-title">{sticker && <span className="marker-sticker">{sticker}</span>}<h2>{title}</h2></div>
        {sub && <p className="sub">{sub}</p>}
        {children}
        <div className="dialog-foot">{foot}</div>
      </div>
    </div>
  );
}

export const dateLabel = d => { const [, m, dd] = d.split('-'); return `${+m}/${+dd}（${DOW[new Date(d + 'T00:00:00Z').getUTCDay()]}）`; };

// 時刻の入力 → ISO。出勤より前の時刻は「翌日」とみなす（深夜の退勤・休憩）
function toIso(date, hm, baseIso, allowSame) {
  if (!hm) return null;
  let iso = isoAt(date, hm);
  if (baseIso && (allowSame ? Date.parse(iso) < Date.parse(baseIso) : Date.parse(iso) <= Date.parse(baseIso))) iso = isoAt(date, hm, 1);
  return iso;
}

const ACTION_LABEL = { 'day.self': '本人が修正', 'day.edit': '管理者が修正', 'day.fix': '申請を承認して修正', 'punch.in': '出勤', 'punch.out': '退勤', 'punch.break_start': '休憩', 'punch.break_end': '戻り' };

/** 1日の出退勤を直す。mode：admin＝管理者が直接、self＝本人が直接（会社設定で許可）、request＝修正申請 */
export function DayDialog({ date, day, who, mode, pending, onClose, onSubmit, onDelete, loadHistory }) {
  const admin = mode === 'admin';
  const [inT, setIn] = useState(day && day.in ? jstHM(day.in) : '');
  const [outT, setOut] = useState(day && day.out ? jstHM(day.out) : '');
  const [breaks, setBreaks] = useState(((day && day.breaks) || []).map(b => ({ s: jstHM(b.s), e: b.e ? jstHM(b.e) : '' })));
  const [note, setNote] = useState((day && day.note) || '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [history, setHistory] = useState(null);
  useEffect(() => { if (loadHistory) loadHistory().then(setHistory).catch(() => setHistory([])); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const inIso = inT ? isoAt(date, inT) : null;
  const outIso = toIso(date, outT, inIso);
  const outNext = outIso && jstDate(outIso) !== date;
  // 休憩の始まりは出勤以降、終わりは始まり以降（同じ分は0分＝保存しない）
  const toBreaks = () => breaks.filter(b => b.s).map(b => { const s = toIso(date, b.s, inIso, true); return { s, e: b.e ? toIso(date, b.e, s, true) : null }; })
    .filter(b => !b.e || Date.parse(b.e) > Date.parse(b.s));
  const breakMin = toBreaks().reduce((n, b) => n + (b.e ? Math.max(0, (Date.parse(b.e) - Date.parse(b.s)) / 60000) : 0), 0);

  const submit = async () => {
    setErr('');
    if (outT && !inT) { setErr('出勤の時刻を入れてください'); return; }
    if (mode === 'request' && !reason.trim()) { setErr('修正の理由を入れてください'); return; }
    if (outT && breaks.some(b => b.s && !b.e)) { setErr('休憩の終わりの時刻を入れてください'); return; }
    setBusy(true);
    try { await onSubmit({ in: inIso, out: outIso, breaks: toBreaks(), note }, reason.trim()); onClose(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const title = { admin: '管理者の修正', self: '時刻を直す', request: '修正申請' }[mode];
  const sub = admin ? `${who} さんの記録を直接書き換えます。変更は記録に残ります。`
    : mode === 'self' ? '押し忘れた出退勤や休憩をここで直せます。直した日は勤務表に「手動」と出て、管理者にも記録が残ります。'
      : '管理者が承認すると勤務表に反映されます。';

  return (
    <Dialog title={`${dateLabel(date)} の勤務`} sticker={title} onClose={onClose} sub={sub}
      foot={<>
        {err && <span className="err">{err}</span>}
        {admin && day && onDelete && <button className="btn danger" disabled={busy} onClick={async () => { setBusy(true); try { await onDelete(); onClose(); } catch (e) { setErr(e.message); setBusy(false); } }}>この日の記録を消す</button>}
        <button className="btn-ghost" onClick={onClose}>やめる</button>
        <button className="btn-sticker" disabled={busy} onClick={submit}>{busy ? '送っています…' : mode === 'request' ? '申請する' : '保存'}</button>
      </>}>
      {pending && <div className="bz-note">この日はすでに修正申請が出ています（承認待ち）。</div>}
      <div className="grid2">
        <div className="field"><label htmlFor="dd-in">出勤</label><input id="dd-in" type="time" value={inT} onChange={e => setIn(e.target.value)} /></div>
        <div className="field"><label htmlFor="dd-out">退勤{outNext && <b className="bz-next">翌日</b>}</label><input id="dd-out" type="time" value={outT} onChange={e => setOut(e.target.value)} />
          {!outT && inT && <span className="hint">空欄のままなら勤務中のままです</span>}</div>
      </div>
      <div className="section">
        <div className="section-label"><span>休憩（{breaks.filter(b => b.s).length}回・合計 {Math.floor(breakMin / 60)}:{String(Math.round(breakMin % 60)).padStart(2, '0')}）</span><button className="linkish" onClick={() => setBreaks(b => [...b, { s: '', e: '' }])}>＋ 休憩を足す</button></div>
        {breaks.length === 0 && <div className="bz-muted">休憩の記録はありません</div>}
        {breaks.map((b, i) => (
          <div className="bz-break-row" key={i}>
            <input type="time" aria-label="休憩の始まり" value={b.s} onChange={e => setBreaks(x => x.map((y, j) => j === i ? { ...y, s: e.target.value } : y))} />
            <span>〜</span>
            <input type="time" aria-label="休憩の終わり" value={b.e} onChange={e => setBreaks(x => x.map((y, j) => j === i ? { ...y, e: e.target.value } : y))} />
            {!b.e && b.s && !outT && <span className="bz-flag info">休憩中</span>}
            <button className="m-icon-btn sm" aria-label="この休憩を消す" onClick={() => setBreaks(x => x.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <span className="field"><span className="hint">出勤より前の時刻は翌日として扱います（深夜の退勤など）。</span></span>
      </div>
      {admin
        ? <div className="field"><label htmlFor="dd-note">メモ</label><input id="dd-note" value={note} onChange={e => setNote(e.target.value)} placeholder="例：直行直帰・打刻忘れのため修正" /></div>
        : <div className="field"><label htmlFor="dd-reason">{mode === 'self' ? '直した理由（任意）' : '修正の理由'}</label><input id="dd-reason" value={reason} onChange={e => setReason(e.target.value)} placeholder="例：休憩ボタンを押し忘れました" /></div>}
      {admin && history && history.length > 0 && (
        <div className="section">
          <div className="section-label">この日の記録</div>
          <ul className="bz-list bz-history">
            {history.map(h => (
              <li key={h.id}><span>{new Date(h.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                <span>{ACTION_LABEL[h.action] || h.action}{h.detail && h.detail.reason ? `（${h.detail.reason}）` : ''}</span></li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}

/** 休暇の申請（社員）・登録（管理者） */
export function LeaveDialog({ who, admin, balance, onClose, onSubmit }) {
  const [date, setDate] = useState(addDays(jstDate(), 1));
  const [kind, setKind] = useState('paid');
  const [unit, setUnit] = useState('full');
  const [hours, setHours] = useState(1);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    setBusy(true); setErr('');
    try { await onSubmit({ date, kind, unit, hours: unit === 'hour' ? Number(hours) : null, reason: reason.trim() }); onClose(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Dialog title={admin ? `${who} さんの休暇を登録` : '休暇を申請'} sticker="休暇" onClose={onClose}
      sub={kind === 'paid' ? `有給の残り：${balance}日` : '特別休暇は有給の残日数を減らしません（慶弔など会社が定める休暇）。'}
      foot={<>{err && <span className="err">{err}</span>}<button className="btn-ghost" onClick={onClose}>やめる</button><button className="btn-sticker" disabled={busy || !date} onClick={submit}>{busy ? '送っています…' : admin ? '登録' : '申請する'}</button></>}>
      <div className="grid2">
        <div className="field"><label htmlFor="lv-date">日付</label><input id="lv-date" type="date" value={date} onChange={e => setDate(e.target.value)} /></div>
        <div className="field"><label>種類</label>
          <div className="chips">{Object.entries(LEAVE_KINDS).map(([k, v]) => <button key={k} className={'chip' + (kind === k ? ' on' : '')} onClick={() => setKind(k)}>{v}</button>)}</div>
        </div>
      </div>
      <div className="field"><label>単位</label>
        <div className="chips">
          {Object.entries(LEAVE_UNITS).map(([k, v]) => <button key={k} className={'chip' + (unit === k ? ' on' : '')} onClick={() => setUnit(k)}>{v}</button>)}
          {unit === 'hour' && <select className="bz-select" aria-label="時間数" value={hours} onChange={e => setHours(e.target.value)}>{[1, 2, 3, 4, 5, 6, 7].map(h => <option key={h} value={h}>{h}時間</option>)}</select>}
        </div>
        {unit === 'hour' && <span className="hint">時間単位の有給は年5日分までです（労使協定が必要）。年5日の取得義務には数えません。</span>}
      </div>
      {!admin && <div className="field"><label htmlFor="lv-reason">理由（任意）</label><input id="lv-reason" value={reason} onChange={e => setReason(e.target.value)} placeholder="例：私用のため" /></div>}
    </Dialog>
  );
}

/** 有給の付与を手で追加（前倒し付与・会社独自の付与など） */
export function GrantDialog({ who, onClose, onSubmit }) {
  const [date, setDate] = useState(jstDate());
  const [days, setDays] = useState(1);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <Dialog title={`${who} さんに有給を付与`} sticker="付与" onClose={onClose}
      sub="法定の付与（入社6か月後から毎年）は自動で入ります。ここでは前倒しの付与や会社独自の付与を足せます。時効は付与日から2年です。"
      foot={<>{err && <span className="err">{err}</span>}<button className="btn-ghost" onClick={onClose}>やめる</button>
        <button className="btn-sticker" disabled={busy} onClick={async () => { setBusy(true); setErr(''); try { await onSubmit({ date, days: Number(days), note }); onClose(); } catch (e) { setErr(e.message); setBusy(false); } }}>付与する</button></>}>
      <div className="grid2">
        <div className="field"><label htmlFor="gr-date">付与日</label><input id="gr-date" type="date" value={date} onChange={e => setDate(e.target.value)} /></div>
        <div className="field"><label htmlFor="gr-days">日数</label><input id="gr-days" type="number" min="0.5" step="0.5" value={days} onChange={e => setDays(e.target.value)} /></div>
      </div>
      <div className="field"><label htmlFor="gr-note">メモ</label><input id="gr-note" value={note} onChange={e => setNote(e.target.value)} placeholder="例：入社時の前倒し付与" /></div>
    </Dialog>
  );
}

/** 社員の追加・編集 */
export function MemberDialog({ member, onClose, onSubmit }) {
  const [f, setF] = useState(() => ({
    name: '', email: '', role: 'member', hireDate: '', weeklyDays: 5, weeklyHours: 40, dailyHours: '', active: true,
    ...(member || {}), dailyHours: member && member.dailyHours != null ? member.dailyHours : ''
  }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  return (
    <Dialog title={member ? `${member.name} さん` : '社員を追加'} sticker="社員" onClose={onClose}
      foot={<>{err && <span className="err">{err}</span>}<button className="btn-ghost" onClick={onClose}>やめる</button>
        <button className="btn-sticker" disabled={busy || !f.name.trim()} onClick={async () => { setBusy(true); setErr(''); try { await onSubmit(f); onClose(); } catch (e) { setErr(e.message); setBusy(false); } }}>{member ? '保存' : '追加する'}</button></>}>
      <div className="grid2">
        <div className="field"><label htmlFor="mb-name">名前</label><input id="mb-name" value={f.name} onChange={e => set('name', e.target.value)} /></div>
        <div className="field"><label htmlFor="mb-mail">メール（任意）</label><input id="mb-mail" type="email" value={f.email || ''} onChange={e => set('email', e.target.value)} /></div>
        <div className="field"><label htmlFor="mb-hire">入社日</label><input id="mb-hire" type="date" value={f.hireDate || ''} onChange={e => set('hireDate', e.target.value)} />
          <span className="hint">有給の自動付与（6か月後から毎年）に使います。</span></div>
        <div className="field"><label>役割</label>
          <div className="chips">{[['member', '社員'], ['admin', '管理者']].map(([k, v]) => <button key={k} className={'chip' + (f.role === k ? ' on' : '')} onClick={() => set('role', k)}>{v}</button>)}</div>
          <span className="hint">管理者は社員の勤怠の確認・承認、社員と会社の設定を扱えます。管理者自身は打刻・有給の対象外です。</span></div>
        <div className="field"><label htmlFor="mb-wd">週の所定労働日数</label><input id="mb-wd" type="number" min="1" max="7" step="1" value={f.weeklyDays} onChange={e => set('weeklyDays', e.target.value)} /></div>
        <div className="field"><label htmlFor="mb-wh">週の所定労働時間</label><input id="mb-wh" type="number" min="1" max="60" step="0.5" value={f.weeklyHours} onChange={e => set('weeklyHours', e.target.value)} />
          <span className="hint">週30時間未満かつ週4日以下は、有給が比例付与になります。</span></div>
        <div className="field"><label htmlFor="mb-dh">1日の標準時間（空欄＝会社の設定）</label><input id="mb-dh" type="number" min="1" max="12" step="0.5" value={f.dailyHours} onChange={e => set('dailyHours', e.target.value)} placeholder="例：6" /></div>
        {member && <div className="field"><label>状態</label>
          <div className="chips">{[[true, '在籍'], [false, '無効（退職など）']].map(([k, v]) => <button key={String(k)} className={'chip' + (!!f.active === k ? ' on' : '')} onClick={() => set('active', k)}>{v}</button>)}</div>
          <span className="hint">無効にすると、その人の端末はすべて使えなくなります。記録は残ります。</span></div>}
      </div>
    </Dialog>
  );
}

/** 招待コードの表示 */
export function InviteDialog({ member, invite, onClose }) {
  const [copied, setCopied] = useState(false);
  const exp = new Date(invite.expiresAt);
  return (
    <Dialog title={`${member.name} さんの招待コード`} sticker="招待" onClose={onClose}
      sub="BullShitJobs の「勤怠」か「案件」を開き、サーバーのURLとこのコードを入れると、その端末が登録されます。1回だけ使えます。"
      foot={<button className="btn-sticker" onClick={onClose}>閉じる</button>}>
      <div className="bz-invite">
        <span className="bz-invite-code">{invite.code}</span>
        <button className="btn" onClick={() => { window.bsm.copy(invite.code); setCopied(true); }}>{copied ? 'コピーしました' : 'コピー'}</button>
      </div>
      <div className="bz-muted">期限：{exp.getMonth() + 1}/{exp.getDate()} {String(exp.getHours()).padStart(2, '0')}:{String(exp.getMinutes()).padStart(2, '0')} まで（7日間）。PCとスマホの両方で使う場合は、端末ごとに発行してください。</div>
    </Dialog>
  );
}

/** はい/いいえ */
export function ConfirmDialog({ title, body, okLabel = 'OK', danger, onClose, onOk }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <Dialog title={title} onClose={onClose} className="m-prompt"
      foot={<>{err && <span className="err">{err}</span>}<button className="btn-ghost" onClick={onClose}>やめる</button>
        <button className={danger ? 'btn danger bz-danger-solid' : 'btn-sticker'} disabled={busy} onClick={async () => { setBusy(true); try { await onOk(); onClose(); } catch (e) { setErr(e.message); setBusy(false); } }}>{okLabel}</button></>}>
      {body && <p className="sub">{body}</p>}
    </Dialog>
  );
}

/** 1日の休日の設定（承認なし）。いつも通り／休日／出勤日 */
export function HolidayDialog({ date, own, companyWork, companyName, onClose, onSave }) {
  const [kind, setKind] = useState(own ? own.kind : null);
  const [note, setNote] = useState(own ? own.note : '');
  const presetsOff = ['公休', '振替休日', '代休', '夏季休暇', '年末年始'];
  const base = companyWork ? '会社の所定労働日' : `会社の休み${companyName ? `（${companyName}）` : ''}`;
  const save = () => { onSave(kind, kind === 'off' ? (note || '休日') : kind === 'work' ? (note || '出勤日') : ''); onClose(); };
  return (
    <Dialog title={`${dateLabel(date)} の休日の設定`} sticker="休日" onClose={onClose} className="m-prompt"
      sub={`この日はふだんは${base}です。`}
      foot={<><button className="btn-ghost" onClick={onClose}>やめる</button><button className="btn-sticker" onClick={save}>保存</button></>}>
      <div className="chips">
        <button className={'chip' + (kind == null ? ' on' : '')} onClick={() => setKind(null)}>いつも通り</button>
        <button className={'chip' + (kind === 'off' ? ' on' : '')} onClick={() => setKind('off')}>休日にする</button>
        <button className={'chip' + (kind === 'work' ? ' on' : '')} onClick={() => setKind('work')}>出勤日にする</button>
      </div>
      {kind === 'off' && (
        <div className="field"><label htmlFor="hd-note">休みの名前</label>
          <div className="chips">{presetsOff.map(p => <button key={p} className={'chip' + (note === p ? ' on' : '')} onClick={() => setNote(p)}>{p}</button>)}</div>
          <input id="hd-note" value={note} onChange={e => setNote(e.target.value)} placeholder="例：振替休日" /></div>
      )}
      {kind === 'work' && <div className="field"><label htmlFor="hd-note2">メモ（任意）</label><input id="hd-note2" value={note} onChange={e => setNote(e.target.value)} placeholder="例：振替出勤" /></div>}
    </Dialog>
  );
}

/** Excel の取り込みの確認 */
export function ImportDialog({ member, fileName, built, dry, onClose, onOk }) {
  const st = built.stats;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [showLeaves, setShowLeaves] = useState(false);
  const fmt = d => (d ? d.replace(/-/g, '/') : '—');
  return (
    <Dialog title={`${member.name} さんの勤怠を取り込む`} sticker="Excel" wide onClose={onClose}
      sub={`${fileName}（${fmt(st.from)}〜${fmt(st.to)}）。アプリにすでに記録がある日は上書きしません。`}
      foot={<>{err && <span className="err">{err}</span>}<button className="btn-ghost" onClick={onClose}>やめる</button>
        <button className="btn-sticker" disabled={busy || (dry.days + dry.leaves + dry.holidays === 0)} onClick={async () => { setBusy(true); setErr(''); try { await onOk(); onClose(); } catch (e) { setErr(e.message); setBusy(false); } }}>{busy ? '取り込んでいます…' : '取り込む'}</button></>}>
      <div className="bz-stats wide">
        <div className="bz-stat"><span className="bz-stat-k">勤務した日</span><span className="bz-stat-v">{dry.days}日</span></div>
        <div className="bz-stat"><span className="bz-stat-k">有給</span><span className="bz-stat-v">{st.paidFull}日＋半休{st.paidHalf}</span></div>
        <div className="bz-stat"><span className="bz-stat-k">特別休暇</span><span className="bz-stat-v">{st.special}日</span></div>
        <div className="bz-stat"><span className="bz-stat-k">休日の設定</span><span className="bz-stat-v">{dry.holidays}日</span></div>
        <div className="bz-stat"><span className="bz-stat-k">記録があるので飛ばす</span><span className="bz-stat-v">{dry.skipped}件</span></div>
      </div>
      <ul className="bz-import-notes">
        <li>休憩は合計時間しか分からないため、勤務のまん中に1回分として入れます。</li>
        <li>備考の「有給」→有給（全日）、「午前休・午後休」→有給（半休）、「誕生日」→特別休暇として入れます。<button className="linkish" onClick={() => setShowLeaves(x => !x)}>{showLeaves ? '閉じる' : '日付を見る'}</button></li>
        {showLeaves && <li className="bz-muted">{built.leaves.map(l => `${fmt(l.date)} ${l.kind === 'special' ? '特別休暇' : l.unit === 'full' ? '有給' : l.unit === 'am' ? '午前半休' : '午後半休'}`).join('、')}</li>}
        <li>会社の所定労働日に「公休・振替休日・代休・お盆休み」などとある日は、その人の休日にします（{st.off}日）。会社の休みの日に出勤している日は、その人の出勤日にします（{st.work}日）。</li>
        {!member.hireDate && <li className="bz-warn">入社日が未登録です。有給の付与がないため、取り込んだ有給は「残日数を超えた取得」になります。先に「編集」で入社日を入れてください。</li>}
      </ul>
      {(built.warnings.length > 0 || dry.errors.length > 0) && (
        <div className="bz-warn">確認してください：{[...built.warnings, ...dry.errors].join('、')}{built.warnings.some(w => w.includes('退勤')) && '（退勤のない日は「打刻漏れ」として出るので、勤務表で直せます）'}</div>
      )}
    </Dialog>
  );
}
