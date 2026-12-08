import React, { useEffect, useState } from 'react';
import * as L from './labor.js';
import { biz, downloadCsv, DOW, setMe } from './api.js';
import { MemberDialog, InviteDialog, ConfirmDialog, ImportDialog } from './BizDialogs.jsx';
import { buildImport } from './importKintai.js';
import { Stat, MonthPicker } from './ui.jsx';

const LEVEL = { danger: '要対応', warn: '注意', info: 'お知らせ' };

export function AlertList({ list, who, onOpen }) {
  return (
    <ul className="bz-alerts">
      {list.map((a, i) => (
        <li key={i}>
          <button className={'bz-alert ' + a.level} onClick={() => onOpen && onOpen(a)} disabled={!onOpen}>
            <span className="bz-alert-lv">{LEVEL[a.level]}</span>
            <div><b>{who ? `${who}：` : ''}{a.title}</b><div className="bz-alert-d">{a.detail}</div></div>
            {onOpen && <span className="bz-alert-more">くわしく ›</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

// ---------- 全員の今日 ----------
export function TeamTab({ ctx, now, alerts, open, mobile }) {
  const today = L.jstDate(now);
  const rows = ctx.staff.map(u => {
    const p = ctx.per[u.id];
    const open_ = p.days.find(d => d.in && !d.out && now - Date.parse(d.in) < L.STALE_MS);
    const t = p.days.find(d => d.date === today && d.in);
    const lv = p.leaves.filter(l => l.date === today);
    let st = 'off', text = '未出勤';
    if (open_) { const br = (open_.breaks || []).some(b => !b.e); st = br ? 'break' : 'work'; text = `${br ? '休憩中' : '勤務中'}（${L.jstHM(open_.in)}〜）`; }
    else if (t) { st = 'done'; text = `退勤済み（${L.jstHM(t.in)}–${L.jstHM(t.out)}）`; }
    if (lv.length && st === 'off') { st = 'leave'; text = lv.map(L.leaveLabel).join('・'); }
    const w = (open_ || t) ? L.dayWork(open_ || t, { now, legalHolidayDow: ctx.settings.legalHolidayDow }) : null;
    const a = alerts[u.id] || [];
    return { u, st, text, w, danger: a.filter(x => x.level === 'danger').length, warn: a.filter(x => x.level === 'warn').length };
  });
  const count = k => rows.filter(r => r.st === k).length;
  if (rows.length === 0) return <div className="card bz-empty">まだ社員がいません。「社員」タブで社員を追加して、招待コードを渡してください。</div>;
  return (
    <div className="bz-col">
      <div className="bz-stats wide card bz-panel">
        <Stat k="勤務中" v={`${count('work')}人`} /><Stat k="休憩中" v={`${count('break')}人`} /><Stat k="退勤済み" v={`${count('done')}人`} />
        <Stat k="休暇" v={`${count('leave')}人`} /><Stat k="未出勤" v={`${count('off')}人`} />
      </div>
      <div className={mobile ? 'bz-col' : 'bz-team'}>
        {rows.map(r => (
          <button key={r.u.id} className={'card bz-member s-' + r.st} onClick={() => open(r.u.id)}>
            <span className="bz-avatar">{r.u.name.slice(0, 1)}</span>
            <span className="bz-member-main"><b>{r.u.name}</b><span className={'bz-member-st s-' + r.st}>{r.text}</span>
              {r.w && r.w.workMin > 0 && <small>今日 {L.fmtHM(r.w.workMin)}</small>}</span>
            {(r.danger > 0 || r.warn > 0) && <span className={'bz-badge ' + (r.danger ? 'bad' : 'warn')}>{r.danger + r.warn}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- 月次集計 ----------
export function MonthTab({ ctx, now, open, mobile }) {
  const [ym, setYm] = useState(L.jstDate(now).slice(0, 7));
  const today = L.jstDate(now);
  const rows = ctx.staff.map(u => {
    const p = ctx.per[u.id];
    const s = L.monthSummary({ user: u, days: p.days, leaves: p.leaves, holidays: p.holidays, settings: ctx.settings, ym, now });
    const ledger = L.leaveLedger({ grants: p.grants, leaves: p.leaves, dailyHours: u.dailyHours || ctx.settings.stdHoursPerDay, today, expireMonths: ctx.settings.leaveExpireMonths });
    return { u, s, balance: ledger.balance };
  });
  const csv = () => downloadCsv(`月次勤怠_${ym}.csv`, [
    ['氏名', '出勤日数', '実労働', '所定総労働時間', '過不足', '法定労働時間の総枠', '時間外（法定外）', '法定休日労働', '深夜', '有給取得（日）', '有給残（日）', '打刻漏れ', '休憩不足'],
    ...rows.map(({ u, s, balance }) => [u.name, s.workDays, L.fmtHM(s.actualMin), L.fmtHM(s.scheduledMin), L.fmtHM(s.balanceMin), L.fmtHM(s.frameMin), L.fmtHM(s.overtimeMin), L.fmtHM(s.holidayMin), L.fmtHM(s.nightMin), s.paidDays, balance, s.missingOut.length, s.breakShort.length])
  ]);
  const tone = s => (s.overtimeMin > 45 * 60 || s.overtimeMin + s.holidayMin >= 80 * 60 ? 'bad' : s.overtimeMin >= 36 * 60 ? 'warn' : '');
  return (
    <div className="bz-col">
      <div className="bz-toolbar"><MonthPicker ym={ym} setYm={setYm} /><div className="spacer" /><button className="btn" onClick={csv}>CSVで保存（給与計算用）</button></div>
      {mobile ? rows.map(({ u, s, balance }) => (
        <button key={u.id} className="card bz-panel bz-mm" onClick={() => open(u.id)}>
          <div className="bz-panel-head"><h3>{u.name}</h3><span className={'bz-ot ' + tone(s)}>時間外 {L.fmtHM(s.overtimeMin)}</span></div>
          <div className="bz-stats">
            <Stat k="実労働" v={L.fmtHM(s.actualMin)} /><Stat k="過不足" v={(s.balanceMin >= 0 ? '+' : '') + L.fmtHM(s.balanceMin)} tone={s.balanceMin < 0 ? 'minus' : 'plus'} />
            <Stat k="休日・深夜" v={`${L.fmtHM(s.holidayMin)} / ${L.fmtHM(s.nightMin)}`} /><Stat k="有給 取得/残" v={`${s.paidDays} / ${balance}日`} />
          </div>
        </button>
      )) : (
        <div className="card bz-table-wrap">
          <table className="bz-table">
            <thead><tr><th>氏名</th>{['出勤日数', '実労働', '所定', '過不足', '時間外', '法定休日', '深夜', '有給 取得', '有給 残'].map(h => <th key={h} className="num">{h}</th>)}<th>要確認</th></tr></thead>
            <tbody>
              {rows.map(({ u, s, balance }) => (
                <tr key={u.id} className="click" onClick={() => open(u.id)}>
                  <td><b>{u.name}</b></td><td className="num">{s.workDays}</td><td className="num">{L.fmtHM(s.actualMin)}</td><td className="num">{L.fmtHM(s.scheduledMin)}</td>
                  <td className={'num ' + (s.balanceMin < 0 ? 'minus' : '')}>{(s.balanceMin >= 0 ? '+' : '') + L.fmtHM(s.balanceMin)}</td>
                  <td className={'num ' + tone(s)}>{L.fmtHM(s.overtimeMin)}</td><td className="num">{L.fmtHM(s.holidayMin)}</td><td className="num">{L.fmtHM(s.nightMin)}</td>
                  <td className="num">{s.paidDays}</td><td className="num">{balance}</td>
                  <td>{s.missingOut.length > 0 && <span className="bz-flag">打刻漏れ{s.missingOut.length}</span>}{s.breakShort.length > 0 && <span className="bz-flag">休憩不足{s.breakShort.length}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="bz-muted">所定 = 所定労働日数 × 1日の標準時間。過不足 = 実労働 + 休暇 − 所定（フレックスの清算）。時間外 = 実労働 − 法定労働時間の総枠（{L.fmtHM(Math.floor(40 * 60 * L.daysInMonth(ym) / 7))}）。法定休日（{DOW[ctx.settings.legalHolidayDow]}曜）の労働は別に数えます。</div>
    </div>
  );
}

// ---------- アラート ----------
export function AlertsTab({ ctx, alerts, open, openAlert }) {
  const [showInfo, setShowInfo] = useState(false);
  const groups = ctx.staff.map(u => ({ u, list: (alerts[u.id] || []).filter(a => showInfo || a.level !== 'info') })).filter(g => g.list.length);
  return (
    <div className="bz-col">
      <div className="bz-toolbar">
        <label className="bz-check"><input type="checkbox" checked={showInfo} onChange={e => setShowInfo(e.target.checked)} />お知らせ（時効が近い有給・勤務間インターバル）も表示</label>
      </div>
      {groups.length === 0 && <div className="card bz-empty">いまは対応が必要なアラートはありません 👍</div>}
      {groups.map(({ u, list }) => (
        <section key={u.id} className="card bz-panel">
          <div className="bz-panel-head"><h3>{u.name}</h3><button className="linkish" onClick={() => open(u.id)}>勤務表を見る</button></div>
          <AlertList list={list} onOpen={a => openAlert(u.id, a)} />
        </section>
      ))}
      <div className="bz-muted">
        チェックしている内容：時間外 月45時間（特別条項ありは年6か月まで）・年360時間（特別条項ありは720時間）、時間外＋休日 月100時間未満・2〜6か月平均80時間以内、
        年5日の有給取得（10日以上付与された人）、有給の残日数超え、時間単位有給の年5日分、退勤の打刻漏れ、休憩不足（6時間超で45分・8時間超で60分）、有給の時効、勤務間インターバル。
        36協定の内容は「会社設定」で合わせてください。法律の判断が必要なときは社会保険労務士などの専門家に確認してください。
      </div>
    </div>
  );
}

// ---------- 社員 ----------
export function MembersTab({ ctx, myId, setDialog, showToast, act }) {
  const [users, setUsers] = useState(null);
  const [devices, setDevices] = useState({});
  const load = async () => { try { const r = await biz('GET', '/api/users'); setUsers(r.users); } catch (e) { showToast(e.message); } };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (u, f) => {
    const r = u ? await biz('PUT', `/api/admin/users/${u.id}`, f) : await biz('POST', '/api/admin/users', f);
    if (u && u.id === myId) setMe(await biz('GET', '/api/me'));
    showToast(u ? '保存しました' : `${r.user.name} さんを追加しました。招待コードを発行して渡してください`);
    await load(); await act.reload();
  };
  const invite = async u => {
    try { const r = await biz('POST', `/api/admin/users/${u.id}/invite`); setDialog(<InviteDialog member={u} invite={r} onClose={() => setDialog(null)} />); } catch (e) { showToast(e.message); }
  };
  // これまでの勤怠表（Excel）を取り込む
  const importFor = async u => {
    try {
      const files = await window.bsm.pickFiles();
      if (!files || !files.length) return;
      const f = files[0];
      const parsed = await window.bsm.biz.readKintai(f.path ? { path: f.path } : { base64: f.base64 });
      const built = buildImport(parsed.rows, ctx.settings, L.jstDate());
      const payload = { userId: u.id, days: built.days, leaves: built.leaves, holidays: built.holidays, fileName: f.name };
      const dry = await biz('POST', '/api/admin/import', { ...payload, dryRun: true });
      setDialog(<ImportDialog member={u} fileName={f.name} built={built} dry={dry} onClose={() => setDialog(null)}
        onOk={async () => { const r = await biz('POST', '/api/admin/import', payload); showToast(`取り込みました：勤務${r.days}日・休暇${r.leaves}件・休日の設定${r.holidays}日`); await act.reload(); }} />);
    } catch (e) { showToast(e.message); }
  };
  const showDevices = async u => {
    try { const r = await biz('GET', `/api/admin/users/${u.id}/devices`); setDevices(d => ({ ...d, [u.id]: r.devices })); } catch (e) { showToast(e.message); }
  };
  const revoke = (u, dev) => setDialog(<ConfirmDialog title="この端末の登録を取り消しますか？" body={`${u.name} さんの「${dev.name || '端末'}」は使えなくなります。もう一度使うには招待コードが必要です。`} okLabel="取り消す" danger
    onClose={() => setDialog(null)} onOk={async () => { await biz('POST', `/api/admin/users/${u.id}/revoke`, { device: dev.id }); showToast('取り消しました'); await showDevices(u); }} />);
  if (!users) return <div className="bz-muted">読み込み中…</div>;
  return (
    <div className="bz-col">
      <div className="bz-toolbar"><div className="spacer" /><button className="btn-sticker" onClick={() => setDialog(<MemberDialog onClose={() => setDialog(null)} onSubmit={f => save(null, f)} />)}>＋ 社員を追加</button></div>
      {users.map(u => (
        <section key={u.id} className={'card bz-panel bz-mem' + (u.active ? '' : ' inactive')}>
          <div className="bz-mem-row">
            <span className="bz-avatar">{u.name.slice(0, 1)}</span>
            <div className="bz-member-main">
              <b>{u.name}{u.role === 'admin' && <span className="tag-sticker">ADMIN</span>}{!u.active && <span className="bz-flag">無効</span>}{u.id === myId && <small>（自分）</small>}</b>
              <small>{u.role === 'admin' ? '管理者（勤怠・有給の対象外）' : `入社 ${u.hireDate ? u.hireDate.replace(/-/g, '/') : '未登録'} ・ 週${u.weeklyDays}日/${u.weeklyHours}時間${u.dailyHours ? ` ・ 1日${u.dailyHours}時間` : ''}`}{u.email ? ` ・ ${u.email}` : ''}</small>
            </div>
            <div className="bz-mem-btns">
              {u.active && u.role !== 'admin' && <button className="btn" onClick={() => importFor(u)}>Excel取り込み</button>}
              {u.active && <button className="btn" onClick={() => invite(u)}>招待コード</button>}
              <button className="btn" onClick={() => showDevices(u)}>端末</button>
              <button className="btn" onClick={() => setDialog(<MemberDialog member={u} onClose={() => setDialog(null)} onSubmit={f => save(u, f)} />)}>編集</button>
            </div>
          </div>
          {devices[u.id] && (
            <ul className="bz-list">
              {devices[u.id].length === 0 && <li className="bz-muted">登録された端末はありません</li>}
              {devices[u.id].map(d => (
                <li key={d.id}><span>{d.name || '端末'}</span><small>登録 {new Date(d.createdAt).toLocaleDateString('ja-JP')}{d.lastSeen ? ` ・ 最終 ${new Date(d.lastSeen).toLocaleDateString('ja-JP')}` : ''}</small>
                  {d.revoked ? <span className="bz-flag">取り消し済み</span> : <button className="linkish" onClick={() => revoke(u, d)}>取り消す</button>}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
      <div className="bz-muted">社員を追加したら「招待コード」を発行して渡してください。社員はアプリの「勤怠」画面でサーバーのURLとコードを入れると使えるようになります。</div>
    </div>
  );
}

// ---------- 会社設定 ----------
export function CompanyTab({ ctx, showToast, onSaved }) {
  const [s, setS] = useState(() => ({ ...ctx.settings }));
  const [hol, setHol] = useState({ date: '', name: '' });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setS(x => ({ ...x, [k]: v }));
  const save = async () => {
    setBusy(true);
    try { const r = await biz('PUT', '/api/admin/settings', s); onSaved(r.settings); setS(r.settings); showToast('会社設定を保存しました'); } catch (e) { showToast(e.message); } finally { setBusy(false); }
  };
  const year = new Date().getFullYear();
  const jp = Object.entries({ ...L.jpHolidays(year), ...L.jpHolidays(year + 1) }).filter(([d]) => d >= L.jstDate()).slice(0, 8);
  return (
    <div className="bz-col bz-company">
      <section className="card bz-panel">
        <div className="bz-panel-head"><h3>会社</h3></div>
        <div className="grid2">
          <div className="field"><label htmlFor="co-name">会社名</label><input id="co-name" value={s.companyName} onChange={e => set('companyName', e.target.value)} /></div>
          <div className="field"><label htmlFor="co-fy">決算期の始まり（案件の年度集計）</label>
            <select id="co-fy" value={s.fiscalStartMonth} onChange={e => set('fiscalStartMonth', Number(e.target.value))}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1}月</option>)}</select></div>
        </div>
      </section>
      <section className="card bz-panel">
        <div className="bz-panel-head"><h3>労働時間（フレックスタイム制・清算期間1か月）</h3></div>
        <div className="grid2">
          <div className="field"><label htmlFor="co-std">1日の標準労働時間</label><input id="co-std" type="number" min="1" max="12" step="0.5" value={s.stdHoursPerDay} onChange={e => set('stdHoursPerDay', e.target.value)} />
            <span className="hint">所定総労働時間（所定労働日数 × この時間）と、有給1日分の時間に使います。</span></div>
          <div className="field"><label htmlFor="co-lh">法定休日</label>
            <select id="co-lh" value={s.legalHolidayDow} onChange={e => set('legalHolidayDow', Number(e.target.value))}>{DOW.map((d, i) => <option key={i} value={i}>{d}曜日</option>)}</select>
            <span className="hint">この曜日の労働は「休日労働」として別に数えます。</span></div>
        </div>
        <div className="field"><label>所定労働日</label>
          <div className="chips">{DOW.map((d, i) => <button key={i} className={'chip' + (s.workDows.includes(i) ? ' on' : '')} onClick={() => set('workDows', s.workDows.includes(i) ? s.workDows.filter(x => x !== i) : [...s.workDows, i].sort())}>{d}</button>)}</div></div>
        <label className="bz-check"><input type="checkbox" checked={s.selfEdit} onChange={e => set('selfEdit', e.target.checked)} />社員が自分で出退勤・休憩の時刻を直せる<small>（直近35日まで。直した日は勤務表に「手動」と出て、変更の記録が残ります。オフにすると修正は申請→承認になります）</small></label>
        <label className="bz-check"><input type="checkbox" checked={s.useJpHolidays} onChange={e => set('useJpHolidays', e.target.checked)} />祝日を休みにする<small>（次の祝日：{jp.slice(0, 4).map(([d, n]) => `${+d.slice(5, 7)}/${+d.slice(8)} ${n}`).join('、')}）</small></label>
        <div className="field"><label>会社の休日（年末年始・夏季休業など）</label>
          <div className="chips">
            {s.holidays.map(h => <span key={h.date} className="chip">{h.date.replace(/-/g, '/')} {h.name}<button className="linkish" aria-label="消す" onClick={() => set('holidays', s.holidays.filter(x => x.date !== h.date))}>×</button></span>)}
          </div>
          <div className="bz-inline-form">
            <input type="date" aria-label="休日の日付" value={hol.date} onChange={e => setHol(h => ({ ...h, date: e.target.value }))} />
            <input aria-label="休日の名前" value={hol.name} onChange={e => setHol(h => ({ ...h, name: e.target.value }))} placeholder="例：年末年始休業" />
            <button className="btn" disabled={!hol.date} onClick={() => { set('holidays', [...s.holidays.filter(x => x.date !== hol.date), hol].sort((a, b) => a.date.localeCompare(b.date))); setHol({ date: '', name: '' }); }}>追加</button>
          </div>
        </div>
      </section>
      <section className="card bz-panel">
        <div className="bz-panel-head"><h3>有給休暇のルール</h3></div>
        <div className="chips">
          <button className={'chip' + (s.leaveMode !== 'fixed' ? ' on' : '')} onClick={() => set('leaveMode', 'law')}>法定どおり（入社日から）</button>
          <button className={'chip' + (s.leaveMode === 'fixed' ? ' on' : '')} onClick={() => set('leaveMode', 'fixed')}>毎年決まった日に全員へ付与</button>
        </div>
        {s.leaveMode === 'fixed' ? (
          <>
            <div className="grid2">
              <div className="field"><label>付与する日</label>
                <div className="bz-inline-form">
                  <select className="bz-select" aria-label="付与する月" value={s.leaveGrantMonth} onChange={e => set('leaveGrantMonth', Number(e.target.value))}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1}月</option>)}</select>
                  <select className="bz-select" aria-label="付与する日" value={s.leaveGrantDay} onChange={e => set('leaveGrantDay', Number(e.target.value))}>{Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>{i + 1}日</option>)}</select>
                </div></div>
              <div className="field"><label htmlFor="co-gd">付与する日数</label><input id="co-gd" type="number" min="10" max="40" value={s.leaveGrantDays} onChange={e => set('leaveGrantDays', e.target.value)} /></div>
            </div>
            <span className="bz-muted">勤続年数に関係なく、毎年この日に全員へ付与します。入社6か月までにこの日が来ない人には、法律の最低限として入社6か月の時点で法定の日数（通常10日）を先に付与します。</span>
          </>
        ) : <span className="bz-muted">入社6か月後から毎年、勤続年数に応じた法定の日数（10〜20日。パートは比例付与）を付与します。</span>}
        <div className="grid2">
          <div className="field"><label htmlFor="co-ex">使わなかった有給が消えるまで</label>
            <select id="co-ex" value={s.leaveExpireMonths} onChange={e => set('leaveExpireMonths', Number(e.target.value))}>{[24, 36, 48, 60].map(m => <option key={m} value={m}>{m}か月</option>)}</select></div>
          <div className="field"><label htmlFor="co-5d">年5日の取得のアラートを出し始める時期</label>
            <select id="co-5d" value={s.fiveDayWarnMonths} onChange={e => set('fiveDayWarnMonths', Number(e.target.value))}>{[1, 2, 3, 4, 5, 6].map(m => <option key={m} value={m}>期限の{m}か月前から</option>)}</select>
            <span className="hint">{s.leaveMode === 'fixed' ? `期限は ${s.leaveGrantMonth === 1 ? 12 : s.leaveGrantMonth - 1}月末。いまの設定だと ${((s.leaveGrantMonth - 1 - s.fiveDayWarnMonths + 24) % 12) + 1}月1日から、5日に足りない人に「あと何日」を出します。` : '期限は付与日から1年後です。'}</span></div>
        </div>
      </section>
      <section className="card bz-panel">
        <div className="bz-panel-head"><h3>36協定（アラートの基準）</h3></div>
        <label className="bz-check"><input type="checkbox" checked={s.specialClause} onChange={e => set('specialClause', e.target.checked)} />特別条項がある<small>（月45時間超を年6か月まで・年720時間まで）</small></label>
        <div className="grid2">
          <div className="field"><label htmlFor="co-ag">協定の起算月</label>
            <select id="co-ag" value={s.agreementStartMonth} onChange={e => set('agreementStartMonth', Number(e.target.value))}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1}月</option>)}</select></div>
          <div className="field"><label htmlFor="co-int">勤務間インターバルの目安（時間）</label><input id="co-int" type="number" min="0" max="24" value={s.intervalHours} onChange={e => set('intervalHours', e.target.value)} />
            <span className="hint">努力義務です。0 にするとお知らせしません。</span></div>
        </div>
      </section>
      <div className="dialog-foot"><button className="btn-sticker" disabled={busy} onClick={save}>{busy ? '保存しています…' : '保存'}</button></div>
      <GoogleShare showToast={showToast} />
    </div>
  );
}

// 社員が各自の Google カレンダーをつなげるように、この端末の Google 連携の設定（クライアントID・シークレット）を会社のサーバーに預ける
function GoogleShare({ showToast }) {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => biz('GET', '/api/google-client/status').then(setSt).catch(() => setSt({ shared: false }));
  useEffect(() => { load(); }, []);
  const share = async () => {
    setBusy(true);
    try { const r = await window.bsm.biz.shareGoogle(); setSt(r); showToast('Googleカレンダーの連携を社員に配りました'); } catch (e) { showToast(e.message); } finally { setBusy(false); }
  };
  const stop = async () => {
    setBusy(true);
    try { setSt(await biz('DELETE', '/api/admin/google-client')); showToast('配るのをやめました（つないだ社員はそのまま使えます）'); } catch (e) { showToast(e.message); } finally { setBusy(false); }
  };
  return (
    <section className="card bz-panel">
      <div className="bz-panel-head"><h3>Googleカレンダー（社員それぞれのアカウント）</h3></div>
      <div className="bz-muted">このPCのカレンダー連携の設定（Google Cloud のクライアントID・シークレット）を会社のサーバーに預けると、社員はカレンダー画面の「Googleでログイン」だけで自分の Google カレンダーをつなげます。社員の予定はそれぞれの端末にだけ表示され、ほかの人には見えません。</div>
      {st && (st.shared
        ? <div className="bz-ok">✓ 社員に配っています（{String(st.clientId || '').slice(0, 18)}…）。これで完了です。社員はカレンダー画面の「Googleでログイン」（すでに自分で設定した人は「会社の設定に切り替える」）からつなげます。</div>
        : <div className="bz-muted">まだ配っていません。</div>)}
      <div className="bz-muted">ログインで「アクセスをブロック」と出る場合は、Google Cloud の公開ステータスが「テスト中」です。社員の Google アカウントをテストユーザーに追加するか、アプリを公開（本番環境）にしてください。</div>
      <div className="bz-toolbar">
        <button className="btn-sticker" disabled={busy} onClick={share}>{st && st.shared ? 'このPCの設定で配り直す' : 'このPCの設定を社員に配る'}</button>
        {st && st.shared && <button className="btn" disabled={busy} onClick={stop}>配るのをやめる</button>}
        <button className="linkish" onClick={() => window.bsm.openExternal('https://console.cloud.google.com/auth/audience')}>Google Cloud（公開ステータス）を開く</button>
      </div>
    </section>
  );
}
