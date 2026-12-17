import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { MobileHeader } from '../mobile/Mobile.jsx';
import { TimecardLoader, ChartLoader } from '../components/Loader.jsx';
import { biz, useBizSession, downloadCsv, refreshSession } from './api.js';
import BizSetup from './BizSetup.jsx';
import * as L from './labor.js';
import { Dialog, DayDialog, LeaveDialog, GrantDialog, ConfirmDialog, HolidayDialog, dateLabel } from './BizDialogs.jsx';
import { TeamTab, MonthTab, AlertsTab, MembersTab, CompanyTab, AlertList } from './TimecardsAdmin.jsx';
import { Stat, MonthPicker } from './ui.jsx';
import AlertDetail from './AlertDetail.jsx';
import './biz.css';

// 社員：自分の打刻・勤務表・休暇・申請。管理者（経営者）は打刻・有給の対象外で、社員の確認と承認だけ
const TABS = [['home', '打刻'], ['sheet', '勤務表'], ['leave', '休暇'], ['req', '申請']];
const ADMIN_TABS = [['team', '全員'], ['sheet', '勤務表'], ['leave', '休暇'], ['req', '承認'], ['month', '月次集計'], ['alerts', 'アラート'], ['members', '社員'], ['company', '会社設定']];

export function BizShell({ mobile, mode, theme, onTheme, children }) {
  if (!mobile) return <div className="bz-desktop">{children}</div>;
  return <div className="m-screen bz-m"><MobileHeader mode={mode} theme={theme} onTheme={onTheme} /><div className="bz-m-body">{children}</div></div>;
}

/** 接続の確認 → 未接続ならつなぐ画面、つながっていれば中身 */
export function BizGate({ mobile, mode, theme, onTheme, title, children }) {
  const s = useBizSession();
  const shell = c => <BizShell mobile={mobile} mode={mode} theme={theme} onTheme={onTheme}>{c}</BizShell>;
  if (s.loading) return shell(<div className="bz-center">{mode === 'projects' ? <ChartLoader label="会社のサーバーにつないでいます…" /> : <TimecardLoader label="会社のサーバーにつないでいます…" />}</div>);
  if (!s.me && s.error && !s.lost && s.status && s.status.connected) {
    return shell(<div className="bz-center"><div className="card bz-setup"><h2>会社のサーバーにつながりません</h2><p className="sub">{s.error}</p>
      <div className="dialog-foot"><button className="btn-sticker" onClick={refreshSession}>もう一度</button></div></div></div>);
  }
  if (!s.me || s.lost) return shell(<BizSetup status={s.status} lost={s.lost} title={title} />);
  return children(s.me);
}

export default function TimecardsView(props) {
  return <BizGate {...props} mode="timecards" title="BullShitTimecards">{me => <Timecards {...props} me={me} />}</BizGate>;
}

function useNow(ms = 10000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

function Timecards({ me, mobile, theme, onTheme, showToast }) {
  const admin = me.isAdmin;
  const myId = me.user.id;
  const [tab, setTabRaw] = useState(() => {
    let t = 'home'; try { t = localStorage.getItem('bsm.tcTab') || 'home'; } catch (e) { /* noop */ }
    const ok = (admin ? ADMIN_TABS : TABS).some(([k]) => k === t);
    return ok ? t : admin ? 'team' : 'home';
  });
  const setTab = t => { setTabRaw(t); try { localStorage.setItem('bsm.tcTab', t); } catch (e) { /* noop */ } };
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [viewUser, setViewUser] = useState(admin ? null : myId);
  const [dialog, setDialog] = useState(null);
  const [sheetYm, setSheetYm] = useState(() => L.jstDate().slice(0, 7));
  const now = useNow();

  const load = useCallback(async () => {
    try { setData(await biz('GET', `/api/overview?user=${admin ? 'all' : 'me'}`)); setErr(''); } catch (e) { setErr(e.message); }
  }, [admin]);
  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    const f = () => load();
    window.addEventListener('focus', f);
    return () => { clearInterval(t); window.removeEventListener('focus', f); };
  }, [load]);

  const ctx = useMemo(() => {
    if (!data) return null;
    const settings = L.withDefaults(data.settings);
    const per = {};
    for (const u of data.users) per[u.id] = { user: u, days: [], leaves: [], grants: [], requests: [], holidays: [] };
    for (const [k, list] of [['days', data.days], ['leaves', data.leaves], ['grants', data.grants], ['requests', data.requests], ['holidays', data.holidays || []]]) {
      for (const x of list) if (per[x.userId]) per[x.userId][k].push(x);
    }
    const staff = data.users.filter(u => u.role !== 'admin' && u.active);
    return { settings, users: data.users, staff, per };
  }, [data]);
  const bucket = Math.floor(now / 300000);
  const alerts = useMemo(() => {
    if (!ctx) return {};
    return Object.fromEntries(ctx.staff.map(u => [u.id, L.computeAlerts({ ...ctx.per[u.id], settings: ctx.settings, now: Date.now() })]));
  }, [ctx, bucket]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn, okMsg) => {
    try { const r = await fn(); if (okMsg) showToast(typeof okMsg === 'function' ? okMsg(r) : okMsg); await load(); return r; } catch (e) { if (!e.quiet) showToast(e.message); throw e; }
  };
  const act = {
    punch: (kind, extra) => run(async () => {
      let r;
      try { r = await biz('POST', '/api/punch', { kind, ...(extra || {}) }); } catch (e) {
        if (e.data && e.data.code === 'break_short') { e.quiet = true; } // 画面で「休憩を入れて退勤」を出す
        throw e;
      }
      setData(d => ({ ...d, days: [...d.days.filter(x => !(x.userId === myId && x.date === r.day.date)), r.day] }));
      return r;
    }, () => `${{ in: '出勤', out: '退勤', break_start: '休憩に入りました', break_end: '休憩から戻りました' }[kind]}（${L.jstHM(Date.now())}）`),
    saveDay: (userId, date, payload, reason, mode) => mode === 'admin'
      ? run(() => biz('PUT', `/api/admin/days/${userId}/${date}`, payload), '勤務を保存しました')
      : mode === 'self'
        ? run(() => biz('PUT', `/api/days/${date}`, { ...payload, reason }), '勤務を直しました')
        : run(() => biz('POST', '/api/requests', { type: 'fix', date, payload, reason }), '修正を申請しました'),
    deleteDay: (userId, date) => run(() => biz('PUT', `/api/admin/days/${userId}/${date}`, { in: null, out: null, breaks: [] }), 'この日の記録を消しました'),
    leave: (userId, f) => admin
      ? run(() => biz('POST', '/api/admin/leaves', { userId, ...f }), '休暇を登録しました')
      : run(() => biz('POST', '/api/leaves', { date: f.date, kind: f.kind, unit: f.unit, hours: f.hours }), '休暇を登録しました'),
    setHoliday: async (userId, date, kind, note) => {
      // すぐ画面に出してから送る（承認はいらない）
      setData(d => ({ ...d, holidays: [...(d.holidays || []).filter(h => !(h.userId === userId && h.date === date)), ...(kind ? [{ userId, date, kind, note }] : [])] }));
      try { await biz('PUT', userId === myId ? `/api/holidays/${date}` : `/api/admin/holidays/${userId}/${date}`, { kind, note }); } catch (e) { showToast(e.message); load(); }
    },
    deleteLeave: id => run(() => biz('DELETE', admin ? `/api/admin/leaves/${id}` : `/api/leaves/${id}`), '休暇を取り消しました'),
    grant: (userId, f) => run(() => biz('POST', '/api/admin/grants', { userId, ...f }), '有給を付与しました'),
    deleteGrant: id => run(() => biz('DELETE', `/api/admin/grants/${id}`), '付与を取り消しました'),
    restoreGrant: id => run(() => biz('POST', `/api/admin/grants/${id}/restore`), '付与を戻しました'),
    decide: (id, approve, comment) => run(() => biz('POST', `/api/requests/${id}/decide`, { approve, comment }), approve ? '承認しました' : '却下しました'),
    cancel: id => run(() => biz('POST', `/api/requests/${id}/cancel`), '申請を取り消しました'),
    reload: load
  };

  // 1日の勤務を直すダイアログ（勤務表・アラートの詳しい画面から）
  const editDay = (p, date) => {
    const today = L.jstDate();
    const mode = admin ? 'admin' : ctx.settings.selfEdit && date >= L.addDays(today, -35) ? 'self' : 'request';
    const day = p.days.find(d => d.date === date) || null;
    const pending = p.requests.some(r => r.type === 'fix' && r.status === 'pending' && r.date === date);
    setDialog(<DayDialog date={date} day={day} who={p.user.name} mode={mode} pending={pending}
      onClose={() => setDialog(null)}
      onSubmit={(payload, reason) => act.saveDay(p.user.id, date, payload, reason, mode)}
      onDelete={admin ? () => act.deleteDay(p.user.id, date) : null}
      loadHistory={admin && day ? () => biz('GET', `/api/admin/audit?user=${p.user.id}&date=${date}`).then(r => r.audit) : null} />);
  };
  const openAlert = (userId, alert) => {
    const p = ctx.per[userId];
    if (!p) return;
    setDialog(<AlertDetail alert={alert} p={p} settings={ctx.settings} now={Date.now()} canEdit={admin || userId === myId}
      onClose={() => setDialog(null)}
      onOpenDay={date => editDay(p, date)}
      onOpenSheet={ym => { setDialog(null); setViewUser(userId); setSheetYm(ym); setTab('sheet'); }}
      onOpenLeave={() => { setViewUser(userId); setTab('leave'); }} />);
  };

  if (!ctx) {
    return <BizShell mobile={mobile} mode="timecards" theme={theme} onTheme={onTheme}>
      <div className="bz-center">{err ? <div className="card bz-setup"><h2>読み込めませんでした</h2><p className="sub">{err}</p><div className="dialog-foot"><button className="btn-sticker" onClick={load}>もう一度</button></div></div> : <TimecardLoader />}</div>
    </BizShell>;
  }

  const allPending = Object.values(ctx.per).flatMap(p => p.requests.filter(r => r.status === 'pending'));
  const myPending = ctx.per[myId] ? ctx.per[myId].requests.filter(r => r.status === 'pending') : [];
  const alertCount = Object.values(alerts).reduce((n, list) => n + list.filter(a => a.level !== 'info').length, 0);
  const tabs = admin ? ADMIN_TABS : TABS;
  const badge = { req: admin ? allPending.length : myPending.length, alerts: alertCount };
  const viewP = admin ? ctx.per[viewUser && ctx.per[viewUser] ? viewUser : (ctx.staff[0] || {}).id] : ctx.per[myId];
  const userName = id => (ctx.per[id] ? ctx.per[id].user.name : '（削除された社員）');
  const picker = admin && viewP && ['sheet', 'leave'].includes(tab) && (
    <select className="bz-select bz-user-pick" aria-label="社員" value={viewP.user.id} onChange={e => setViewUser(e.target.value)}>
      {ctx.staff.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
    </select>
  );
  const noStaff = admin && !viewP && ['sheet', 'leave'].includes(tab) && (
    <div className="card bz-empty">まだ社員がいません。「社員」タブで社員を追加して、招待コードを渡してください。</div>
  );
  const common = { ctx, me, myId, admin, now, alerts, act, setDialog, userName, mobile, showToast, openAlert, editDay };
  const body = (
    <>
      {!admin && tab === 'home' && <HomeTab {...common} p={ctx.per[myId]} pending={badge.req} goto={setTab} />}
      {noStaff}
      {tab === 'sheet' && viewP && <SheetTab {...common} p={viewP} picker={picker} ym={sheetYm} setYm={setSheetYm} />}
      {tab === 'leave' && viewP && <LeaveTab {...common} p={viewP} picker={picker} />}
      {tab === 'req' && <ReqTab {...common} />}
      {admin && tab === 'team' && <TeamTab {...common} open={id => { setViewUser(id); setTab('sheet'); }} />}
      {admin && tab === 'month' && <MonthTab {...common} open={id => { setViewUser(id); setTab('sheet'); }} />}
      {admin && tab === 'alerts' && <AlertsTab {...common} open={id => { setViewUser(id); setTab('sheet'); }} />}
      {admin && tab === 'members' && <MembersTab {...common} />}
      {admin && tab === 'company' && <CompanyTab {...common} onSaved={s => setData(d => ({ ...d, settings: s }))} />}
    </>
  );
  const tabBar = (
    <div className={mobile ? 'bz-mtabs' : 'td-tabs bz-tabs'} role="tablist" aria-label="勤怠の画面">
      {tabs.map(([k, label], i) => (
        <React.Fragment key={k}>
          <button role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {label}{badge[k] > 0 && <span className={'bz-badge' + (k === 'alerts' ? ' warn' : '')}>{badge[k]}</span>}
          </button>
        </React.Fragment>
      ))}
    </div>
  );

  return (
    <BizShell mobile={mobile} mode="timecards" theme={theme} onTheme={onTheme}>
      {mobile ? tabBar : (
        <div className="td-bar bz-bar">
          {tabBar}
          <div className="spacer" />
          <span className="bz-co">{ctx.settings.companyName || ''}{admin && <span className="tag-sticker">ADMIN</span>}</span>
        </div>
      )}
      {err && <div className="bz-warn bz-inline">{err}<button className="linkish" onClick={load}>再読み込み</button></div>}
      <div className={mobile ? 'bz-m-main' : 'bz-main'}>{body}</div>
      {dialog}
    </BizShell>
  );
}

// ---------- 打刻 ----------
function stateOf(p, now) {
  const today = L.jstDate(now);
  const open = p.days.filter(d => d.in && !d.out && now - Date.parse(d.in) < L.STALE_MS).sort((a, b) => b.in.localeCompare(a.in))[0];
  if (open) return { state: (open.breaks || []).some(b => !b.e) ? 'break' : 'work', day: open };
  const t = p.days.find(d => d.date === today && d.in);
  if (t) return { state: 'done', day: t };
  return { state: 'off', day: null };
}

function HomeTab({ ctx, p, now, alerts, act, pending, goto, myId, mobile, openAlert }) {
  const [busy, setBusy] = useState(false);
  const st = stateOf(p, now);
  const w = st.day ? L.dayWork(st.day, { now, legalHolidayDow: ctx.settings.legalHolidayDow }) : null;
  const ym = L.jstDate(now).slice(0, 7);
  const sum = L.monthSummary({ user: p.user, days: p.days, leaves: p.leaves, holidays: p.holidays, settings: ctx.settings, ym, now });
  const ledger = L.leaveLedger({ grants: p.grants, leaves: p.leaves, dailyHours: p.user.dailyHours || ctx.settings.stdHoursPerDay, today: L.jstDate(now), expireMonths: ctx.settings.leaveExpireMonths });
  const five = L.fiveDayStatus({ grants: p.grants, leaves: p.leaves, today: L.jstDate(now), warnMonths: ctx.settings.fiveDayWarnMonths }).filter(f => f.windowEnd > L.jstDate(now)).pop();
  const [short, setShort] = useState(null); // 退勤しようとしたら休憩が足りなかった
  const press = async (kind, extra) => {
    setBusy(true);
    try { await act.punch(kind, extra); setShort(null); return true; }
    catch (e) { if (e.data && e.data.code === 'break_short') setShort(e.data); return false; /* ほかはトースト済み */ }
    finally { setBusy(false); }
  };
  const d = new Date(now);
  const label = { off: '勤務外', work: '勤務中', break: '休憩中', done: '退勤済み' }[st.state];
  const todayLeaves = p.leaves.filter(l => l.date === L.jstDate(now));
  const events = [];
  if (st.day) {
    events.push(['出勤', st.day.in]);
    for (const b of st.day.breaks || []) events.push(['休憩', b.s, b.e || 'now']);
    if (st.day.out) events.push(['退勤', st.day.out]);
  }
  const mine = alerts[myId] || [];
  const openBreak = st.day && (st.day.breaks || []).find(b => !b.e);
  const breakNow = openBreak ? Math.max(0, Math.floor((now - Date.parse(openBreak.s)) / 60000)) : 0;
  return (
    <div className={mobile ? 'bz-col' : 'bz-home'}>
      <section className={'card bz-punch s-' + st.state}>
        <div className="bz-punch-top">
          <span className={'bz-state s-' + st.state}>{label}</span>
          <span className="bz-date">{d.getMonth() + 1}月{d.getDate()}日（{['日', '月', '火', '水', '木', '金', '土'][d.getDay()]}）</span>
        </div>
        <div className="bz-clock" aria-live="polite">{String(d.getHours()).padStart(2, '0')}<span className="bz-colon">:</span>{String(d.getMinutes()).padStart(2, '0')}</div>
        {w && <div className="bz-worked">今日の労働 <b>{L.fmtHM(w.workMin)}</b>{w.breakMin > 0 && <> ・ 休憩 {L.fmtHM(w.breakMin)}</>}</div>}
        {todayLeaves.length > 0 && <div className="bz-worked">今日は {todayLeaves.map(L.leaveLabel).join('・')}</div>}
        {(st.state === 'off' || st.state === 'done') && (
          <div className="bz-punch-btns">
            {st.state === 'off' && <button className="btn-sticker bz-big" disabled={busy} onClick={() => press('in')}>出勤</button>}
            {st.state === 'done' && <button className="btn bz-big-ghost" disabled={busy} onClick={() => press('in')}>もう一度出勤</button>}
          </div>
        )}
        {(st.state === 'work' || st.state === 'break') && (
          <div className="bz-punch-stack">
            <button className={'bz-break-toggle' + (st.state === 'break' ? ' on' : '')} disabled={busy} aria-pressed={st.state === 'break'}
              onClick={() => press(st.state === 'break' ? 'break_end' : 'break_start')}>
              {st.state === 'break'
                ? <><span className="bz-bt-main">休憩おわり</span><span className="bz-bt-sub">休憩中 {L.fmtHM(breakNow)}</span></>
                : <><span className="bz-bt-main">休憩する</span><span className="bz-bt-sub">何回でもOK・退勤時にまとめて休憩として入ります</span></>}
            </button>
            <button className="btn bz-out" disabled={busy} onClick={() => press('out')}>退勤</button>
          </div>
        )}
        {st.day && (st.day.breaks || []).length > 0 && <div className="bz-break-sum">今日の休憩 <b>{(st.day.breaks || []).length}回</b>・合計 <b>{L.fmtHM(w ? w.breakMin : 0)}</b></div>}
        {events.length > 0 && (
          <ol className="bz-timeline">
            {events.map(([k, t, e], i) => <li key={i} className={k === '休憩' ? 'brk' : ''}><span className="bz-tl-k">{k}</span><span className="bz-tl-t">{L.jstHM(t)}{e ? `–${e === 'now' ? '' : L.jstHM(e)}` : ''}</span></li>)}
          </ol>
        )}
        <div className="bz-punch-note">打刻はサーバーの時刻で記録します。押し忘れ・押し間違いは「勤務表」の日付を押して直せます。休憩が法定（6時間超は45分・8時間超は60分）より短いと退勤できません。</div>
      </section>
      {short && <BreakShortDialog info={short} onClose={() => setShort(null)}
        onTakeBreak={async () => { setShort(null); await press('break_start'); }}
        onSubmit={brk => press('out', { addBreaks: [brk] })} />}

      <div className="bz-col">
        <section className="card bz-panel">
          <div className="bz-panel-head"><h3>{+ym.slice(5)}月の勤務（フレックス）</h3><button className="linkish" onClick={() => goto('sheet')}>勤務表へ</button></div>
          <div className="bz-stats">
            <Stat k="実労働" v={L.fmtHM(sum.actualMin)} />
            <Stat k={`所定（${sum.scheduledDays}日）`} v={L.fmtHM(sum.scheduledMin)} />
            <Stat k="過不足（今日まで）" v={(sum.balanceToDateMin >= 0 ? '+' : '') + L.fmtHM(sum.balanceToDateMin)} tone={sum.balanceToDateMin < 0 ? 'minus' : 'plus'} />
            <Stat k="時間外（法定外）" v={L.fmtHM(sum.overtimeMin)} tone={sum.overtimeMin > 45 * 60 ? 'bad' : sum.overtimeMin >= 36 * 60 ? 'warn' : ''} />
          </div>
          <div className="bz-meter" title="時間外の上限 月45時間に対する割合">
            <div className="bz-meter-bar" style={{ width: Math.min(100, (sum.overtimeMin / (45 * 60)) * 100) + '%' }} data-tone={sum.overtimeMin > 45 * 60 ? 'bad' : sum.overtimeMin >= 36 * 60 ? 'warn' : ''} />
          </div>
          <div className="bz-muted">所定まであと {L.fmtHM(Math.max(0, sum.scheduledMin - sum.actualMin - sum.creditMin))}。法定労働時間の総枠 {L.fmtHM(sum.frameMin)} を超えた分が時間外です（上限 月45時間）{sum.projectedOvertimeMin > 0 && ` ・ このペースだと月末の時間外は ${L.fmtHM(sum.projectedOvertimeMin)}`}</div>
        </section>
        <section className="card bz-panel">
          <div className="bz-panel-head"><h3>有給休暇</h3><button className="linkish" onClick={() => goto('leave')}>休暇へ</button></div>
          <div className="bz-stats">
            <Stat k="残り" v={`${ledger.balance}日`} />
            {five && <Stat k="年5日の取得" v={`${five.taken} / 5日`} tone={five.state === 'ok' ? 'plus' : ['warn', 'danger', 'violated'].includes(five.state) ? 'warn' : ''} />}
          </div>
          {five && five.need > 0 && <div className="bz-muted">{L.addDays(five.windowEnd, -1).replace(/-/g, '/')} までにあと {five.need}日 取得が必要です</div>}
        </section>
        {pending > 0 && <button className="card bz-panel bz-pending" onClick={() => goto('req')}><span>承認待ちの申請が <b>{pending}件</b> あります</span></button>}
        {mine.length > 0 && <section className="card bz-panel"><div className="bz-panel-head"><h3>お知らせ</h3></div><AlertList list={mine} onOpen={a => openAlert(myId, a)} /></section>}
      </div>
    </div>
  );
}


// ---------- 勤務表 ----------

function SheetTab({ ctx, p, now, admin, myId, act, setDialog, picker, mobile, userName, ym, setYm, editDay }) {
  const sum = L.monthSummary({ user: p.user, days: p.days, leaves: p.leaves, holidays: p.holidays, settings: ctx.settings, ym, now });
  const today = L.jstDate(now);
  const pendingFix = new Set(p.requests.filter(r => r.type === 'fix' && r.status === 'pending').map(r => r.date));
  const canEdit = admin || p.user.id === myId;
  const [holMode, setHolMode] = useState(false);
  const selfLimit = L.addDays(today, -35);
  const openHoliday = row => setDialog(<HolidayDialog date={row.date} own={row.own} companyWork={L.isWorkday(row.date, ctx.settings)} companyName={L.holidayName(row.date, ctx.settings)}
    onClose={() => setDialog(null)} onSave={(kind, note) => act.setHoliday(p.user.id, row.date, kind, note)} />);
  const modeFor = date => (admin ? 'admin' : ctx.settings.selfEdit && date >= selfLimit ? 'self' : 'request');
  const open = row => {
    if (canEdit && holMode) return openHoliday(row);
    if (!canEdit || row.date > today) return;
    editDay(p, row.date);
  };
  const csv = () => downloadCsv(`勤務表_${p.user.name}_${ym}.csv`, [
    ['日付', '曜日', '区分', '出勤', '退勤', '休憩', '労働時間', '深夜', '休暇', 'メモ'],
    ...sum.rows.map(r => [r.date, ['日', '月', '火', '水', '木', '金', '土'][L.dowOf(r.date)], r.holiday || (r.workday ? '' : '休日'),
      r.day && r.day.in ? L.jstHM(r.day.in) : '', r.day && r.day.out ? L.jstHM(r.day.out) : '',
      r.work ? L.fmtHM(r.work.breakMin) : '', r.work ? L.fmtHM(r.work.workMin) : '', r.work && r.work.nightMin ? L.fmtHM(r.work.nightMin) : '',
      r.leaves.map(L.leaveLabel).join(' '), r.day ? r.day.note : '']),
    [],
    ['実労働', L.fmtHM(sum.actualMin)], ['所定総労働時間', L.fmtHM(sum.scheduledMin)], ['過不足', L.fmtHM(sum.balanceMin)],
    ['法定労働時間の総枠', L.fmtHM(sum.frameMin)], ['時間外（法定外）', L.fmtHM(sum.overtimeMin)], ['法定休日労働', L.fmtHM(sum.holidayMin)], ['深夜', L.fmtHM(sum.nightMin)]
  ]);
  const fmtT = (iso, date) => iso ? L.jstHM(iso) + (L.jstDate(iso) !== date ? '⁺¹' : '') : '';

  return (
    <div className="bz-col">
      <div className="bz-toolbar">
        {picker}
        <MonthPicker ym={ym} setYm={setYm} />
        <div className="spacer" />
        {canEdit && <button className={holMode ? 'btn-sticker' : 'btn'} aria-pressed={holMode} onClick={() => setHolMode(x => !x)}>{holMode ? '休日の設定を終わる' : '休日を設定'}</button>}
        <button className="btn" onClick={csv}>CSVで保存</button>
      </div>
      {holMode && <div className="bz-note">休み（公休・振替休日・代休など）や、会社の休みの日に出勤する日を、日付を押して設定できます。過去も先の日もOK・承認はいりません。所定の日数と過不足の計算に反映されます。</div>}
      <div className="bz-stats wide card bz-panel">
        <Stat k="出勤日数" v={`${sum.workDays}日`} />
        <Stat k="実労働" v={L.fmtHM(sum.actualMin)} />
        <Stat k={`所定（${sum.scheduledDays}日）`} v={L.fmtHM(sum.scheduledMin)} />
        {sum.current
          ? <Stat k="過不足（今日まで）" v={(sum.balanceToDateMin >= 0 ? '+' : '') + L.fmtHM(sum.balanceToDateMin)} tone={sum.balanceToDateMin < 0 ? 'minus' : 'plus'} />
          : <Stat k="過不足" v={(sum.balanceMin >= 0 ? '+' : '') + L.fmtHM(sum.balanceMin)} tone={sum.balanceMin < 0 ? 'minus' : 'plus'} />}
        <Stat k="時間外" v={L.fmtHM(sum.overtimeMin)} tone={sum.overtimeMin > 45 * 60 ? 'bad' : ''} />
        <Stat k="法定休日" v={L.fmtHM(sum.holidayMin)} />
        <Stat k="深夜" v={L.fmtHM(sum.nightMin)} />
        <Stat k="有給" v={`${sum.paidDays}日`} />
      </div>
      {mobile ? (
        <div className="m-card bz-mlist">
          {sum.rows.map(r => (
            <button key={r.date} className={'bz-mrow' + (r.workday ? '' : ' off') + (r.date === today ? ' today' : '') + (holMode ? ' hol' : '')} onClick={() => open(r)} disabled={!canEdit || (r.date > today && !holMode)}>
              <span className="bz-mrow-d">{dateLabel(r.date)}{r.holiday && <small>{r.holiday}</small>}{r.own && r.own.kind === 'work' && <small className="bz-own">出勤日</small>}</span>
              <span className="bz-mrow-t">
                {r.day && r.day.in ? `${fmtT(r.day.in, r.date)}–${r.day.out ? fmtT(r.day.out, r.date) : (r.work && r.work.stale ? '打刻漏れ' : '勤務中')}` : r.leaves.length ? r.leaves.map(L.leaveLabel).join('・') : ''}
                {r.work && r.work.breakShort && <span className="bz-flag">休憩不足</span>}
                {r.day && r.day.manual && <span className="bz-flag info">手動</span>}
                {pendingFix.has(r.date) && <span className="bz-flag info">申請中</span>}
              </span>
              <span className="bz-mrow-w">{r.work && r.work.workMin ? L.fmtHM(r.work.workMin) : ''}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="card bz-table-wrap">
          <table className="bz-table">
            <thead><tr><th>日付</th><th>出勤</th><th>退勤</th><th>休憩</th><th className="num">労働</th><th className="num">深夜</th><th>休暇・メモ</th><th /></tr></thead>
            <tbody>
              {sum.rows.map(r => (
                <tr key={r.date} className={(r.workday ? '' : 'off ') + (r.date === today ? 'today ' : '') + (canEdit && (r.date <= today || holMode) ? 'click ' : '') + (holMode ? 'hol' : '')} onClick={() => open(r)}>
                  <td className="bz-td-date">{dateLabel(r.date)}{r.holiday && <small className={r.own ? 'bz-own' : ''}>{r.holiday}</small>}{r.own && r.own.kind === 'work' && <small className="bz-own">出勤日</small>}</td>
                  <td>{r.day ? fmtT(r.day.in, r.date) : ''}</td>
                  <td>{r.day && r.day.in ? (r.day.out ? fmtT(r.day.out, r.date) : r.work && r.work.stale ? <span className="bz-flag">打刻漏れ</span> : <span className="bz-flag info">勤務中</span>) : ''}</td>
                  <td>{r.work && r.work.breakMin ? L.fmtHM(r.work.breakMin) : ''}{r.work && r.work.breakShort && <span className="bz-flag">不足</span>}</td>
                  <td className="num">{r.work && r.work.workMin ? L.fmtHM(r.work.workMin) : ''}{r.work && r.work.legalHoliday && r.work.workMin > 0 && <span className="bz-flag info">休日</span>}</td>
                  <td className="num">{r.work && r.work.nightMin ? L.fmtHM(r.work.nightMin) : ''}</td>
                  <td className="bz-td-note">{r.leaves.map(l => <span key={l.id} className="bz-leave-chip">{L.leaveLabel(l)}</span>)}{r.day && r.day.note}</td>
                  <td>{r.day && r.day.manual && <span className="bz-flag info" title={`${r.day.updatedBy === p.user.id ? '本人' : '管理者'}が直しました`}>手動</span>}{pendingFix.has(r.date) && <span className="bz-flag info">申請中</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="bz-muted">{canEdit ? (admin ? '行をクリックすると直接修正でき、本人が直した記録も確認できます。' : ctx.settings.selfEdit ? '行を押すと時刻を直せます（直近35日。それより前は修正の申請）。' : '行を押すと修正を申請できます。') : ''} フレックスタイム制（清算期間1か月）で計算しています。⁺¹ は翌日の時刻です。</div>
    </div>
  );
}

// ---------- 休暇 ----------
function LeaveTab({ ctx, p, now, admin, myId, act, setDialog, picker, mobile }) {
  const today = L.jstDate(now);
  const daily = p.user.dailyHours || ctx.settings.stdHoursPerDay;
  const ledger = L.leaveLedger({ grants: p.grants, leaves: p.leaves, dailyHours: daily, today, expireMonths: ctx.settings.leaveExpireMonths });
  const five = L.fiveDayStatus({ grants: p.grants, leaves: p.leaves, today, warnMonths: ctx.settings.fiveDayWarnMonths });
  const deletedGrants = p.grants.filter(g => g.deleted);
  const self = p.user.id === myId;
  const history = [...p.leaves].sort((a, b) => b.date.localeCompare(a.date));
  const pendingLeaves = p.requests.filter(r => r.type === 'leave' && r.status === 'pending');
  const csv = () => downloadCsv(`年次有給休暇管理簿_${p.user.name}.csv`, [
    ['氏名', p.user.name], ['入社日', p.user.hireDate || ''], [],
    ['基準日（付与日）', '付与日数', '取得日数', '残日数', '時効', '状態', '区分'],
    ...ledger.grants.map(g => [g.date, g.days, g.used, g.remaining, L.addDays(g.expires, -1), { active: '有効', expired: '時効', future: '付与前' }[g.state], g.source === 'auto' ? '法定' : '手動']),
    [], ['取得日', '種類', '単位', '日数換算'],
    ...history.map(l => [l.date, L.LEAVE_KINDS[l.kind], l.unit === 'hour' ? `${l.hours}時間` : L.LEAVE_UNITS[l.unit], L.leaveDays(l, daily)])
  ]);
  return (
    <div className="bz-col">
      <div className="bz-toolbar">
        {picker}
        <div className="spacer" />
        {admin && <button className="btn" onClick={() => setDialog(<GrantDialog who={p.user.name} onClose={() => setDialog(null)} onSubmit={f => act.grant(p.user.id, f)} />)}>付与を追加</button>}
        <button className="btn" onClick={csv}>有給管理簿（CSV）</button>
        {(admin || self) && <button className="btn-sticker" onClick={() => setDialog(<LeaveDialog who={p.user.name} admin={admin} balance={ledger.balance} onClose={() => setDialog(null)} onSubmit={f => act.leave(p.user.id, f)} />)}>休暇を登録</button>}
      </div>
      <div className={mobile ? 'bz-col' : 'bz-grid2'}>
        <section className="card bz-panel">
          <div className="bz-panel-head"><h3>残り</h3></div>
          <div className="bz-hero">{ledger.balance}<small>日</small></div>
          {!p.user.hireDate && <div className="bz-warn">入社日が未登録のため、法定の有給が自動で付与されません。{admin ? '「社員」画面で入社日を入れてください。' : '管理者に伝えてください。'}</div>}
          <div className="bz-muted">{ctx.settings.leaveMode === 'fixed'
            ? `毎年${ctx.settings.leaveGrantMonth}月${ctx.settings.leaveGrantDay}日に${ctx.settings.leaveGrantDays}日を付与します（入社6か月までにその日が来ない人は、入社6か月で法定の日数を先に付与）。`
            : '入社6か月後から毎年、法定の日数を自動で付与します。'}古い付与分から使い、使わなかった分は付与日から{ctx.settings.leaveExpireMonths}か月で消えます。出勤率8割以上が前提で、満たさない場合は管理者が付与を取り消してください。</div>
        </section>
        <section className="card bz-panel">
          <div className="bz-panel-head"><h3>年5日の取得義務</h3></div>
          {five.length === 0 && <div className="bz-muted">10日以上の付与がないため、いまは対象外です。</div>}
          {five.map(f => (
            <div key={f.grantDate} className="bz-five">
              <div className="bz-five-top"><span>{f.grantDate.replace(/-/g, '/')}〜{L.addDays(f.windowEnd, -1).replace(/-/g, '/')}</span><b className={'s-' + f.state}>{f.taken} / 5日</b></div>
              <div className="bz-meter"><div className="bz-meter-bar" style={{ width: Math.min(100, f.taken / 5 * 100) + '%' }} data-tone={f.state === 'ok' ? 'ok' : ['danger', 'violated'].includes(f.state) ? 'bad' : f.state === 'warn' ? 'warn' : ''} /></div>
              <div className="bz-muted">{f.state === 'ok' ? '達成しています' : f.state === 'violated' ? '期限までに5日取得できませんでした' : `あと${f.need}日（期限まで${f.daysLeft}日）`}。時間単位の有給は数えません。</div>
            </div>
          ))}
        </section>
      </div>
      {pendingLeaves.length > 0 && <div className="bz-note">承認待ちの休暇申請：{pendingLeaves.map(r => `${dateLabel(r.date)} ${L.leaveLabel(r.payload)}`).join('、')}</div>}
      <section className="card bz-panel">
        <div className="bz-panel-head"><h3>付与の記録</h3></div>
        <div className="bz-table-wrap">
          <table className="bz-table compact">
            <thead><tr><th>付与日</th><th className="num">日数</th><th className="num">使用</th><th className="num">残り</th><th>時効</th><th>状態</th>{admin && <th />}</tr></thead>
            <tbody>
              {ledger.grants.length === 0 && <tr><td colSpan={7} className="bz-muted">まだ付与がありません</td></tr>}
              {ledger.grants.map(g => (
                <tr key={g.id} className={g.state === 'expired' ? 'off' : ''}>
                  <td>{g.date.replace(/-/g, '/')}{g.source === 'manual' && <span className="bz-flag info">手動</span>}</td>
                  <td className="num">{g.days}</td><td className="num">{g.used}</td><td className="num">{g.state === 'expired' ? <span title="時効で消えた日数">0<small className="bz-sub">{g.remaining > 0 ? `${g.remaining}日 時効` : ''}</small></span> : <b>{g.remaining}</b>}</td>
                  <td>{L.addDays(g.expires, -1).replace(/-/g, '/')}</td>
                  <td>{{ active: '有効', expired: '時効', future: '付与前' }[g.state]}</td>
                  {admin && <td><button className="linkish" onClick={() => setDialog(<ConfirmDialog title="この付与を取り消しますか？" body={`${g.date.replace(/-/g, '/')} の ${g.days}日。出勤率が8割に届かなかった場合などに使います。あとで戻せます。`} okLabel="取り消す" danger onClose={() => setDialog(null)} onOk={() => act.deleteGrant(g.id)} />)}>取り消す</button></td>}
                </tr>
              ))}
              {admin && deletedGrants.map(g => (
                <tr key={g.id} className="off"><td>{g.grant_date || g.date}（取り消し済み）</td><td className="num">{g.days}</td><td colSpan={4} /><td><button className="linkish" onClick={() => act.restoreGrant(g.id)}>戻す</button></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card bz-panel">
        <div className="bz-panel-head"><h3>取得の記録</h3></div>
        {history.length === 0 && <div className="bz-muted">まだ休暇の記録はありません</div>}
        <ul className="bz-list">
          {history.map(l => (
            <li key={l.id}><span>{dateLabel(l.date)} <small>{l.date.slice(0, 4)}</small></span><span>{L.leaveLabel(l)}</span>
              {(admin || (self && l.createdBy === myId)) && <button className="linkish" onClick={() => setDialog(<ConfirmDialog title="この休暇を取り消しますか？" body={`${dateLabel(l.date)} ${L.leaveLabel(l)}`} okLabel="取り消す" danger onClose={() => setDialog(null)} onOk={() => act.deleteLeave(l.id)} />)}>取り消す</button>}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// ---------- 申請 ----------
export function reqDetail(r) {
  if (r.type === 'leave') return L.leaveLabel(r.payload);
  const p = r.payload;
  const t = iso => (iso ? L.jstHM(iso) + (L.jstDate(iso) !== r.date ? '⁺¹' : '') : '—');
  if (!p.in) return '記録を消す';
  return `${t(p.in)}–${t(p.out)}${(p.breaks || []).length ? ` ・ 休憩 ${(p.breaks || []).map(b => `${t(b.s)}–${t(b.e)}`).join(', ')}` : ''}`;
}

function ReqTab({ ctx, admin, myId, act, userName, setDialog }) {
  const [view, setView] = useState(admin ? 'pending' : 'mine');
  const all = Object.values(ctx.per).flatMap(p => p.requests).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const list = view === 'pending' ? all.filter(r => r.status === 'pending') : view === 'mine' ? all.filter(r => r.userId === myId) : all;
  const ST = { pending: '承認待ち', approved: '承認', rejected: '却下', cancelled: '取り消し' };
  return (
    <div className="bz-col">
      <div className="bz-toolbar">
        <div className="seg">
          {admin && <button className={view === 'pending' ? 'on' : ''} onClick={() => setView('pending')}>承認待ち（{all.filter(r => r.status === 'pending').length}）</button>}
          <button className={view === 'mine' ? 'on' : ''} onClick={() => setView('mine')}>自分の申請</button>
          {admin && <button className={view === 'all' ? 'on' : ''} onClick={() => setView('all')}>すべて</button>}
        </div>
      </div>
      {list.length === 0 && <div className="card bz-empty">{view === 'pending' ? '承認待ちの申請はありません' : '申請はまだありません'}</div>}
      {list.map(r => (
        <div key={r.id} className={'card bz-req s-' + r.status}>
          <div className="bz-req-main">
            <div className="bz-req-top">
              <span className={'bz-req-st s-' + r.status}>{ST[r.status]}</span>
              <b>{r.type === 'leave' ? '休暇' : '打刻の修正'}</b>
              <span>{dateLabel(r.date)}</span>
              {r.userId !== myId && <span className="bz-req-who">{userName(r.userId)}</span>}
            </div>
            <div className="bz-req-detail">{reqDetail(r)}</div>
            {r.reason && <div className="bz-muted">理由：{r.reason}</div>}
            {r.comment && <div className="bz-muted">管理者より：{r.comment}</div>}
          </div>
          {r.status === 'pending' && (
            <div className="bz-req-btns">
              {r.userId === myId && <button className="btn" onClick={() => act.cancel(r.id)}>取り消す</button>}
              {admin && <button className="btn" onClick={() => setDialog(<RejectDialog onClose={() => setDialog(null)} onOk={c => act.decide(r.id, false, c)} />)}>却下</button>}
              {admin && <button className="btn-sticker" onClick={() => act.decide(r.id, true, '')}>承認</button>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function RejectDialog({ onClose, onOk }) {
  const [c, setC] = useState('');
  return (
    <ConfirmDialog title="申請を却下しますか？" okLabel="却下する" danger onClose={onClose} onOk={() => onOk(c)}
      body={<span className="field"><input aria-label="却下の理由" value={c} onChange={e => setC(e.target.value)} placeholder="理由（任意・本人に表示されます）" /></span>} />
  );
}

// 退勤しようとしたら休憩が足りない：取り忘れた休憩を入れて退勤する／いまから休憩する
function BreakShortDialog({ info, onClose, onSubmit, onTakeBreak }) {
  const inMs = Date.parse(info.clockIn), nowMs = Date.now();
  const taken = (info.breaks || []).map(b => [Date.parse(b.s), Date.parse(b.e)]);
  const free = (s, e) => !taken.some(([a, b]) => s < b && a < e);
  // 初期値：12:00 から（勤務時間内で、ほかの休憩と重ならなければ）。だめなら勤務の真ん中あたり
  const guess = () => {
    const len = info.need * 60000;
    const noon = L.dateStartMs(L.jstDate(inMs)) + 12 * 3600e3;
    for (const s of [noon, inMs + Math.floor((nowMs - inMs - len) / 2), inMs + 60 * 60000]) {
      const t = Math.round(s / 300000) * 300000;
      if (t >= inMs && t + len <= nowMs && free(t, t + len)) return t;
    }
    return Math.max(inMs, nowMs - len);
  };
  const [start, setStart] = useState(() => L.jstHM(guess()));
  const [mins, setMins] = useState(info.need);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const date = L.jstDate(inMs);
  const sIso = () => {
    let iso = L.isoAt(date, start);
    if (Date.parse(iso) < inMs) iso = L.isoAt(date, start, 1); // 日付をまたぐ勤務
    return iso;
  };
  const submit = async () => {
    setErr('');
    const s = Date.parse(sIso()), e = s + Number(mins) * 60000;
    if (!(Number(mins) > 0)) { setErr('休憩の長さを入れてください'); return; }
    if (s < inMs || e > nowMs) { setErr(`休憩は出勤（${L.jstHM(inMs)}）から今までの間で入れてください`); return; }
    if (!free(s, e)) { setErr('ほかの休憩と時間が重なっています'); return; }
    setBusy(true);
    const ok = await onSubmit({ s: new Date(s).toISOString(), e: new Date(e).toISOString() });
    setBusy(false);
    if (!ok) setErr('まだ足りないか、退勤できませんでした。時間を見直してください');
  };
  return (
    <Dialog title="休憩が足りないため退勤できません" sticker="休憩" onClose={onClose}
      sub={`今日の労働 ${L.fmtHM(info.workMin)}・休憩 ${info.breakMin}分。労働が6時間を超えると45分、8時間を超えると60分の休憩が必要です。あと ${info.need}分 足りません。`}
      foot={<>{err && <span className="err">{err}</span>}
        <button className="btn-ghost" onClick={onClose} disabled={busy}>やめる</button>
        <button className="btn" onClick={onTakeBreak} disabled={busy}>いまから休憩する</button>
        <button className="btn-sticker" onClick={submit} disabled={busy}>{busy ? '退勤しています…' : '休憩を入れて退勤'}</button></>}>
      <div className="bz-muted">休憩ボタンを押し忘れていた場合は、実際に休んだ時間を入れてください。</div>
      <div className="grid2">
        <div className="field"><label htmlFor="bs-start">休憩の開始</label><input id="bs-start" type="time" step="300" value={start} onChange={e => setStart(e.target.value)} /></div>
        <div className="field"><label htmlFor="bs-min">長さ（分）</label><input id="bs-min" type="number" min="1" max="300" step="5" value={mins} onChange={e => setMins(e.target.value)} /></div>
      </div>
    </Dialog>
  );
}
