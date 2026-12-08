import React from 'react';
import * as L from './labor.js';
import { Dialog, dateLabel } from './BizDialogs.jsx';

// アラートの中身をくわしく見る（どの日・どの月が・どれだけ）
const LEAVE_CODES = new Set(['overdraw', 'paid5', 'expire', 'hourcap']);
const OT_CODES = new Set(['month100', 'month80', 'month45', 'month45near', 'month45pace', 'prev100', 'prev45', 'year', 'yearnear', 'over45count', 'avg80']);
const fmtD = d => d.replace(/-/g, '/');
const h1 = m => Math.round(m / 6) / 10;

export default function AlertDetail({ alert, p, settings, now, onClose, onOpenDay, onOpenSheet, onOpenLeave, canEdit }) {
  const s = L.withDefaults(settings);
  let body = null;
  if (LEAVE_CODES.has(alert.code)) body = <LeaveDetail alert={alert} p={p} s={s} now={now} />;
  else if (OT_CODES.has(alert.code)) body = <OvertimeDetail alert={alert} p={p} s={s} now={now} onOpenSheet={onOpenSheet} />;
  else if (alert.code === 'missing' || alert.code === 'break') body = <DayListDetail alert={alert} p={p} s={s} now={now} onOpenDay={onOpenDay} canEdit={canEdit} />;
  else if (alert.code === 'interval') body = <IntervalDetail alert={alert} p={p} s={s} />;
  return (
    <Dialog title={alert.title} sticker={{ danger: '要対応', warn: '注意', info: 'お知らせ' }[alert.level]} wide onClose={onClose}
      sub={`${p.user.name} さん`}
      foot={<>
        {LEAVE_CODES.has(alert.code) && onOpenLeave && <button className="btn" onClick={() => { onClose(); onOpenLeave(); }}>休暇の画面を開く</button>}
        <button className="btn-sticker" onClick={onClose}>閉じる</button>
      </>}>
      {body || <p className="sub">{alert.detail}</p>}
    </Dialog>
  );
}

// ---------- 有給：付与と取得の流れ ----------
function LeaveDetail({ alert, p, s, now }) {
  const today = L.jstDate(now);
  const daily = Number(p.user.dailyHours) || s.stdHoursPerDay;
  const ledger = L.leaveLedger({ grants: p.grants, leaves: p.leaves, dailyHours: daily, today, expireMonths: s.leaveExpireMonths });
  const firstGrant = ledger.grants[0];
  // 付与・取得・時効を日付順に並べて、使える残りを追う
  const ev = [];
  for (const g of ledger.grants) {
    ev.push({ date: g.date, kind: 'grant', label: `付与（${g.source === 'manual' ? '手動' : g.note && g.note.includes('会社') ? '会社の定め' : '法定'}）`, delta: g.days, g });
    if (g.expires <= today) {
      // 時効の時点で残っていた分（その後の取得はない）
      const lapsed = Math.max(0, g.days - g.used);
      if (lapsed > 0) ev.push({ date: g.expires, kind: 'expire', label: `時効（${fmtD(g.date)} 付与分）`, delta: -lapsed });
    }
  }
  for (const u of ledger.uses) ev.push({ date: u.date, kind: 'use', label: L.leaveLabel(u), delta: -(u.days - u.short), shown: -u.days, short: u.short, u });
  ev.sort((a, b) => a.date.localeCompare(b.date) || ({ grant: 0, expire: 1, use: 2 }[a.kind] - { grant: 0, expire: 1, use: 2 }[b.kind]));
  let bal = 0;
  for (const e of ev) { bal = Math.round((bal + e.delta) * 1000) / 1000; e.bal = bal; }

  const focus = alert.code === 'paid5' && alert.grantDate ? { from: alert.grantDate, to: L.addYears(alert.grantDate, 1) } : null;
  const shortList = ledger.uses.filter(u => u.short);
  const shortSum = Math.round(shortList.reduce((n, u) => n + u.short, 0) * 10) / 10;
  const byYear = {};
  for (const u of ledger.uses) { const y = u.date.slice(0, 4); byYear[y] = byYear[y] || { n: 0, days: 0 }; byYear[y].n++; byYear[y].days += u.days; }

  return (
    <div className="bz-col">
      {alert.code === 'overdraw' && (
        <div className="bz-warn">
          残日数を超えた取得が <b>{shortList.length}回・合計 {shortSum}日</b> あります。
          {shortList.some(u => !firstGrant || u.date < firstGrant.date) && <> {firstGrant ? `最初の付与（${fmtD(firstGrant.date)}）より前` : '付与がない時期'}の取得が含まれています。入社日が正しいか、入社時の前倒し付与があったかを確認してください（「休暇」の「付与を追加」で足せます）。特別休暇だった場合は取り消して特別休暇で入れ直してください。</>}
        </div>
      )}
      {focus && <div className="bz-note">対象の1年：{fmtD(focus.from)}〜{fmtD(L.addDays(focus.to, -1))}。この期間に全日・半日の有給を5日取る必要があります（時間単位は数えません）。</div>}
      <div className="bz-stats wide">
        <div className="bz-stat"><span className="bz-stat-k">いまの残り</span><span className="bz-stat-v">{ledger.balance}日</span></div>
        {Object.entries(byYear).sort().map(([y, v]) => <div key={y} className="bz-stat"><span className="bz-stat-k">{y}年の取得</span><span className="bz-stat-v">{v.n}回・{Math.round(v.days * 10) / 10}日</span></div>)}
      </div>
      <div className="bz-table-wrap">
        <table className="bz-table compact">
          <thead><tr><th>日付</th><th>内容</th><th className="num">増減</th><th className="num">使える残り</th><th>どの付与から</th></tr></thead>
          <tbody>
            {ev.map((e, i) => {
              const inFocus = focus && e.kind === 'use' && e.date >= focus.from && e.date < focus.to;
              return (
                <tr key={i} className={(e.short ? 'bz-row-bad ' : '') + (inFocus ? 'bz-row-focus ' : '') + (e.kind !== 'use' ? 'bz-row-sub' : '')}>
                  <td>{fmtD(e.date)}</td>
                  <td>{e.label}{e.short > 0 && <span className="bz-flag">不足 {e.short}日</span>}{e.u && e.u.unit === 'hour' && focus && <span className="bz-flag info">年5日に数えない</span>}</td>
                  <td className={'num' + ((e.shown ?? e.delta) < 0 ? ' minus' : '')}>{(e.shown ?? e.delta) > 0 ? '+' : ''}{Math.round((e.shown ?? e.delta) * 10) / 10}</td>
                  <td className="num"><b>{e.bal}</b></td>
                  <td className="bz-dim">{e.u ? (e.u.alloc.map(a => `${fmtD(a.grant)}分 ${Math.round(a.take * 10) / 10}日`).join('・') || '—') : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="bz-muted">有給は古い付与から順に使い、付与日から{s.leaveExpireMonths}か月で残りは消えます。赤い行が、使える残りがなかった取得です。</div>
    </div>
  );
}

// ---------- 時間外：月ごとの推移 ----------
function OvertimeDetail({ alert, p, s, now, onOpenSheet }) {
  const ym = L.jstDate(now).slice(0, 7);
  const months = Array.from({ length: 12 }, (_, i) => L.addYm(ym, i - 11));
  const sums = months.map(m => L.monthSummary({ user: p.user, days: p.days, leaves: p.leaves, holidays: p.holidays, settings: s, ym: m, now }));
  const ay = new Set(L.agreementMonths(ym, s.agreementStartMonth));
  const yearOt = sums.filter(x => ay.has(x.ym)).reduce((n, x) => n + x.overtimeMin, 0);
  const over45 = sums.filter(x => ay.has(x.ym) && x.overtimeMin > 45 * 60).length;
  const avgs = [2, 3, 4, 5, 6].map(k => { const ms = sums.slice(12 - k); return { k, from: ms[0].ym, avg: ms.reduce((n, x) => n + x.overtimeMin + x.holidayMin, 0) / k }; });
  const cur = sums[11];
  const yearLimit = s.specialClause ? 720 : 360;
  return (
    <div className="bz-col">
      <div className="bz-stats wide">
        <div className="bz-stat"><span className="bz-stat-k">協定年度の時間外</span><span className={'bz-stat-v' + (yearOt > yearLimit * 60 ? ' minus' : '')}>{h1(yearOt)}h / {yearLimit}h</span></div>
        <div className="bz-stat"><span className="bz-stat-k">45時間を超えた月</span><span className="bz-stat-v">{over45}か月{s.specialClause ? ' / 6' : ''}</span></div>
        {cur.projectedOvertimeMin > 0 && <div className="bz-stat"><span className="bz-stat-k">今月の見込み（いまのペース）</span><span className="bz-stat-v">{h1(cur.projectedOvertimeMin)}h</span></div>}
      </div>
      <div className="bz-table-wrap">
        <table className="bz-table compact">
          <thead><tr><th>月</th><th className="num">実労働</th><th className="num">法定の総枠</th><th className="num">時間外</th><th className="num">法定休日</th><th className="num">時間外＋休日</th><th /></tr></thead>
          <tbody>
            {[...sums].reverse().map(x => {
              const both = x.overtimeMin + x.holidayMin;
              return (
                <tr key={x.ym} className={'click' + (ay.has(x.ym) ? '' : ' bz-row-sub')} onClick={() => onOpenSheet && onOpenSheet(x.ym)}>
                  <td>{x.ym.slice(0, 4)}年{+x.ym.slice(5)}月{x.current && <span className="bz-flag info">今月</span>}</td>
                  <td className="num">{L.fmtHM(x.actualMin)}</td>
                  <td className="num bz-dim">{L.fmtHM(x.frameMin)}</td>
                  <td className={'num' + (x.overtimeMin > 45 * 60 ? ' bad' : x.overtimeMin >= 36 * 60 ? ' warn' : '')}><b>{L.fmtHM(x.overtimeMin)}</b></td>
                  <td className="num">{L.fmtHM(x.holidayMin)}</td>
                  <td className={'num' + (both >= 100 * 60 ? ' bad' : both >= 80 * 60 ? ' warn' : '')}>{L.fmtHM(both)}</td>
                  <td className="bz-dim">勤務表 ›</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="bz-muted">
        2〜6か月平均（時間外＋休日・上限80時間）：{avgs.map(a => <span key={a.k} className={a.avg > 80 * 60 ? 'minus' : ''}>{a.k}か月 {h1(a.avg)}h　</span>)}
      </div>
      <div className="bz-muted">時間外 ＝ 実労働 − 法定の総枠（40時間 × 暦日数 ÷ 7）。月45時間を超えると太字が赤になります。行を押すとその月の勤務表を開きます。灰色の月は協定年度の外です。</div>
    </div>
  );
}

// ---------- 打刻漏れ・休憩不足：日ごと ----------
function DayListDetail({ alert, p, s, now, onOpenDay, canEdit }) {
  const dates = alert.dates || [];
  const byDate = Object.fromEntries(p.days.map(d => [d.date, d]));
  return (
    <div className="bz-col">
      <div className="bz-table-wrap">
        <table className="bz-table compact">
          <thead><tr><th>日付</th><th>出勤</th><th>退勤</th><th className="num">労働</th><th className="num">休憩</th>{alert.code === 'break' && <th className="num">必要な休憩</th>}<th /></tr></thead>
          <tbody>
            {dates.map(date => {
              const d = byDate[date];
              const w = d ? L.dayWork(d, { now, legalHolidayDow: s.legalHolidayDow }) : null;
              return (
                <tr key={date} className="bz-row-bad">
                  <td>{dateLabel(date)} <small className="bz-dim">{date.slice(0, 4)}</small></td>
                  <td>{d && d.in ? L.jstHM(d.in) : ''}</td>
                  <td>{d && d.out ? L.jstHM(d.out) : <span className="bz-flag">なし</span>}</td>
                  <td className="num">{w && !w.stale ? L.fmtHM(w.workMin) : '—'}</td>
                  <td className="num">{w ? L.fmtHM(w.breakMin) : ''}</td>
                  {alert.code === 'break' && <td className="num minus">{w ? `${w.requiredBreak}分` : ''}</td>}
                  <td>{canEdit && <button className="btn bz-mini" onClick={() => onOpenDay(date)}>この日を直す</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="bz-muted">{alert.code === 'missing' ? '退勤の打刻がない日です。直すまでその日の労働時間は0として数えます。' : '労働が6時間を超える日は45分、8時間を超える日は60分の休憩が必要です（労働基準法34条）。'}</div>
    </div>
  );
}

// ---------- 勤務間インターバル ----------
function IntervalDetail({ alert, p, s }) {
  const sorted = p.days.filter(d => d.in && d.out).sort((a, b) => a.in.localeCompare(b.in));
  const rows = [];
  for (let i = 1; i < sorted.length; i++) {
    if (!(alert.dates || []).includes(sorted[i].date)) continue;
    const rest = (Date.parse(sorted[i].in) - Date.parse(sorted[i - 1].out)) / 60000;
    rows.push({ prev: sorted[i - 1], next: sorted[i], rest });
  }
  return (
    <div className="bz-col">
      <div className="bz-table-wrap">
        <table className="bz-table compact">
          <thead><tr><th>前の日の退勤</th><th>次の出勤</th><th className="num">あいだの時間</th></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.next.date}><td>{dateLabel(r.prev.date)} {L.jstHM(r.prev.out)}</td><td>{dateLabel(r.next.date)} {L.jstHM(r.next.in)}</td><td className="num minus">{L.fmtHM(r.rest)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="bz-muted">退勤から次の出勤まで{s.intervalHours}時間あけるのが目安です（努力義務）。</div>
    </div>
  );
}
