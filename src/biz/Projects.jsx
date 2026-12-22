import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChartLoader } from '../components/Loader.jsx';
import { biz, yen, man, pct, downloadCsv } from './api.js';
import { BizGate, BizShell } from './Timecards.jsx';
import { Dialog, ConfirmDialog } from './BizDialogs.jsx';
import { Stat } from './ui.jsx';
import ClaudeConnectDialog from './ClaudeConnect.jsx';
import { addYm, jstDate, pad } from './labor.js';
import './biz.css';

import { STATUS, CONFIRMED, CATEGORIES, projMonths, totals, fyOf, fyMonths, monthlyRows, normProb } from './projcalc.js';

export { STATUS, CATEGORIES, projMonths };
const STATUS_ORDER = { active: 0, won: 1, lead: 2, done: 3, lost: 4 };
const FILTERS = [['open', '進行中の案件'], ['lead', '見込み'], ['confirmed', '受注・進行中'], ['done', '完了'], ['lost', '失注'], ['all', 'すべて']];
const match = (f, s) => f === 'all' || (f === 'open' ? ['lead', 'won', 'active'].includes(s) : f === 'confirmed' ? ['won', 'active'].includes(s) : f === s);

export default function ProjectsView(props) {
  return <BizGate {...props} mode="projects" title="BullShitProjects">{me => <Projects {...props} me={me} />}</BizGate>;
}

const span = months => (months && months.length ? (months[0].ym === months[months.length - 1].ym ? fmtYm(months[0].ym) : `${fmtYm(months[0].ym)}〜${fmtYm(months[months.length - 1].ym)}`) : '—');
const fmtYm = ym => `${ym.slice(2, 4)}/${+ym.slice(5)}`;

function Projects({ me, mobile, theme, onTheme, showToast }) {
  const [list, setList] = useState(null);
  const [users, setUsers] = useState([]);
  const [fyStart, setFyStart] = useState(4);
  const [err, setErr] = useState('');
  const [tab, setTabRaw] = useState(() => { try { return localStorage.getItem('bsm.pjTab') || 'list'; } catch (e) { return 'list'; } });
  const setTab = t => { setTabRaw(t); try { localStorage.setItem('bsm.pjTab', t); } catch (e) { /* noop */ } };
  const [filter, setFilter] = useState('open');
  const [cat, setCat] = useState(() => { try { return localStorage.getItem('bsm.pjCat') || 'all'; } catch (e) { return 'all'; } });
  const pickCat = c => { setCat(c); try { localStorage.setItem('bsm.pjCat', c); } catch (e) { /* noop */ } };
  const [q, setQ] = useState('');
  const [dialog, setDialog] = useState(null);
  const [fy, setFy] = useState(null);

  const load = useCallback(async () => {
    try {
      const [p, u] = await Promise.all([biz('GET', '/api/projects'), biz('GET', '/api/users')]);
      setList(p.projects); setUsers(u.users); setFyStart(p.settings.fiscalStartMonth || 4); setErr('');
    } catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    window.addEventListener('focus', load);
    return () => { clearInterval(t); window.removeEventListener('focus', load); };
  }, [load]);
  const all = useMemo(() => (list || []).map(p => ({ ...p, mm: projMonths(p) })), [list]);
  const inCat = useMemo(() => all.filter(p => cat === 'all' || (p.category || '') === cat), [all, cat]);
  const curFy = fy ?? fyOf(jstDate().slice(0, 7), fyStart);
  const months = useMemo(() => fyMonths(curFy, fyStart), [curFy, fyStart]);
  const monthSet = useMemo(() => new Set(months), [months]);
  const userName = id => (users.find(u => u.id === id) || {}).name || '';

  if (!list) {
    return <BizShell mobile={mobile} mode="projects" theme={theme} onTheme={onTheme}>
      <div className="bz-center">{err ? <div className="card bz-setup"><h2>読み込めませんでした</h2><p className="sub">{err}</p><div className="dialog-foot"><button className="btn-sticker" onClick={load}>もう一度</button></div></div> : <ChartLoader />}</div>
    </BizShell>;
  }

  const upsert = saved => setList(l => [saved, ...l.filter(x => x.id !== saved.id)]);
  const setEntries = (id, fn) => setList(l => l.map(x => (x.id === id ? { ...x, entries: fn(x.entries || []) } : x)));
  const openEdit = p => setDialog(<ProjectDialog project={p ? list.find(x => x.id === p.id) : null} users={users} me={me} defaultCategory={cat !== 'all' ? cat : CATEGORIES[2]}
    onClose={() => setDialog(null)} showToast={showToast} setEntries={setEntries}
    onSaved={saved => { upsert(saved); showToast('案件を保存しました'); }}
    onDeleted={id => { setList(l => l.filter(x => x.id !== id)); showToast('案件を削除しました'); }} />);
  const openEntry = p => setDialog(<EntryDialog projects={list.filter(x => x.status !== 'lost')} initial={p ? p.id : null}
    onClose={() => setDialog(null)}
    onAdded={(pid, e) => { setEntries(pid, es => [...es, e]); showToast(`${e.kind === 'revenue' ? '売上' : '原価'}メモを入れました（${yen(e.amount)}）`); }} />);

  const ql = q.trim().toLowerCase();
  const shown = inCat
    .filter(p => match(filter, p.status))
    .filter(p => !ql || [p.name, p.client, p.category, userName(p.ownerId)].some(v => (v || '').toLowerCase().includes(ql)))
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (b.updatedAt || '').localeCompare(a.updatedAt || ''));

  // 年度の集計
  const fySum = { conf: totals([]), lead: { revenue: 0, profit: 0 }, count: 0 };
  for (const p of inCat) {
    if (p.status === 'lost') continue;
    const t = totals(p.mm, monthSet);
    fySum.conf.revenue += t.confRev; fySum.conf.cost += t.confCost; fySum.conf.profit += t.confProfit;
    fySum.lead.revenue += t.fcWRev; fySum.lead.profit += t.fcWProfit;
    if (t.revenue || t.cost) fySum.count++;
  }

  const fyPicker = (
    <div className="bz-month">
      <button className="m-icon-btn sm" aria-label="前の年度" onClick={() => setFy(curFy - 1)}>‹</button>
      <b>{curFy}年度<small>（{fmtYm(months[0])}〜{fmtYm(months[11])}）</small></b>
      <button className="m-icon-btn sm" aria-label="次の年度" onClick={() => setFy(curFy + 1)}>›</button>
    </div>
  );
  const tabs = [['list', '案件一覧'], ['monthly', '月別の売上・利益'], ['matrix', '案件×月']];
  const tabBar = (
    <div className={mobile ? 'bz-mtabs' : 'td-tabs bz-tabs'} role="tablist" aria-label="案件の画面">
      {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
    </div>
  );
  const newBtn = <><button className="btn" onClick={() => openEntry(null)}>＋ 原価・売上メモ</button><button className="btn-sticker" onClick={() => openEdit(null)}>＋ 案件</button></>;
  const catBar = (
    <div className="seg bz-cat" role="group" aria-label="区分">
      {[['all', 'すべての区分'], ...CATEGORIES.map(c => [c, c])].map(([k, l]) => <button key={k} className={cat === k ? 'on' : ''} onClick={() => pickCat(k)}>{l}</button>)}
    </div>
  );

  return (
    <BizShell mobile={mobile} mode="projects" theme={theme} onTheme={onTheme}>
      {mobile ? tabBar : <div className="td-bar bz-bar">{tabBar}<div className="spacer" />{newBtn}</div>}
      {err && <div className="bz-warn bz-inline">{err}<button className="linkish" onClick={load}>再読み込み</button></div>}
      <div className={mobile ? 'bz-m-main' : 'bz-main'}>
        <div className="bz-col">
          <div className="bz-toolbar">{catBar}<div className="spacer" />
            <button className="btn cc-btn" onClick={() => setDialog(<ClaudeConnectDialog onClose={() => setDialog(null)} showToast={showToast} />)} title="claude.ai のチャットから案件を見る・書き込む">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" /><path d="M9 10h6" /></svg>
              Claude とつなぐ
            </button>
          </div>
          <div className="bz-stats wide card bz-panel">
            <Stat k={`${cat === 'all' ? '' : cat + '・'}${curFy}年度 確定売上`} v={yen(fySum.conf.revenue)} />
            <Stat k="確定粗利" v={`${yen(fySum.conf.profit)}（${pct(fySum.conf.profit, fySum.conf.revenue)}）`} />
            <Stat k="見込み売上（確度で加重）" v={yen(fySum.lead.revenue)} />
            <Stat k="着地見込み（確定＋加重）" v={yen(fySum.conf.revenue + fySum.lead.revenue)} tone="plus" />
          </div>
          {tab === 'list' && (
            <>
              <div className="bz-toolbar">
                <div className="chips bz-filter">{FILTERS.map(([k, l]) => <button key={k} className={'chip' + (filter === k ? ' on' : '')} onClick={() => setFilter(k)}>{l}<small>{inCat.filter(p => match(k, p.status)).length}</small></button>)}</div>
                <div className="spacer" />
                <input className="bz-search" type="search" placeholder="案件名・取引先・担当で検索" value={q} onChange={e => setQ(e.target.value)} aria-label="案件を検索" />
              </div>
              <ProjectList list={shown} mobile={mobile} userName={userName} onOpen={openEdit} onEntry={openEntry} />
            </>
          )}
          {tab === 'monthly' && <Monthly list={inCat} months={months} fyPicker={fyPicker} mobile={mobile} />}
          {tab === 'matrix' && <Matrix list={inCat} months={months} fyPicker={fyPicker} onOpen={openEdit} userName={userName} />}
        </div>
      </div>
      {mobile && <div className="bz-fabs"><button className="m-fab bz-fab2" onClick={() => openEntry(null)}>＋ 原価メモ</button><button className="m-fab" onClick={() => openEdit(null)}>＋ 案件</button></div>}
      {dialog}
    </BizShell>
  );
}

function StatusChip({ s, prob }) {
  return <span className={'bz-pst s-' + s}>{STATUS[s]}{s === 'lead' && <small>{prob}%</small>}</span>;
}

function ProjectList({ list, mobile, userName, onOpen, onEntry }) {
  if (list.length === 0) return <div className="card bz-empty">案件がありません。「＋ 案件」から登録できます。</div>;
  const sum = list.reduce((a, p) => { const t = totals(p.mm); a.revenue += t.revenue; a.cost += t.cost; return a; }, { revenue: 0, cost: 0 });
  if (mobile) {
    return (
      <div className="bz-col">
        {list.map(p => { const t = totals(p.mm); return (
          <div key={p.id} className="card bz-panel bz-pcard" role="button" tabIndex={0} onClick={() => onOpen(p)}>
            <div className="bz-panel-head"><h3>{p.name}</h3><StatusChip s={p.status} prob={p.probability} /></div>
            <div className="bz-muted">{[p.category, p.client, userName(p.ownerId), span(p.mm)].filter(Boolean).join(' ・ ')}</div>
            <div className="bz-stats"><Stat k="売上" v={man(t.revenue)} /><Stat k="粗利" v={man(t.profit)} tone={t.profit < 0 ? 'minus' : ''} /><Stat k="粗利率" v={pct(t.profit, t.revenue)} /></div>
            {p.category === '自社事業' && <button className="btn bz-pcard-entry" onClick={e => { e.stopPropagation(); onEntry(p); }}>＋ 原価・売上メモ（{(p.entries || []).length}件）</button>}
          </div>
        ); })}
      </div>
    );
  }
  return (
    <div className="card bz-table-wrap">
      <table className="bz-table">
        <thead><tr><th>案件</th><th>担当</th><th>状態</th><th>期間</th><th className="num">売上</th><th className="num">原価</th><th className="num">粗利</th><th className="num">粗利率</th></tr></thead>
        <tbody>
          {list.map(p => { const t = totals(p.mm); return (
            <tr key={p.id} className={'click' + (p.status === 'lost' ? ' off' : '')} onClick={() => onOpen(p)}>
              <td><b>{p.name}</b>{p.category && <span className={'bz-cat-chip c' + CATEGORIES.indexOf(p.category)}>{p.category}</span>}{p.client && <small className="bz-sub">{p.client}</small>}</td>
              <td>{userName(p.ownerId)}</td>
              <td><StatusChip s={p.status} prob={p.probability} /></td>
              <td>{span(p.mm)}{(p.entries || []).length > 0 && <button className="linkish bz-ent-link" onClick={e => { e.stopPropagation(); onEntry(p); }}>メモ{p.entries.length}件 ＋</button>}</td>
              <td className="num">{yen(t.revenue)}</td><td className="num">{yen(t.cost)}</td>
              <td className={'num' + (t.profit < 0 ? ' minus' : '')}>{yen(t.profit)}</td><td className="num">{pct(t.profit, t.revenue)}</td>
            </tr>
          ); })}
        </tbody>
        <tfoot><tr><td colSpan={4}>合計（{list.length}件・表示中の案件）</td><td className="num">{yen(sum.revenue)}</td><td className="num">{yen(sum.cost)}</td><td className="num">{yen(sum.revenue - sum.cost)}</td><td className="num">{pct(sum.revenue - sum.cost, sum.revenue)}</td></tr></tfoot>
      </table>
    </div>
  );
}

function Monthly({ list, months, fyPicker, mobile }) {
  const rows = monthlyRows(list, months);
  const tot = rows.reduce((a, r) => { for (const k of Object.keys(r)) if (k !== 'ym') a[k] = (a[k] || 0) + r[k]; return a; }, {});
  const csv = () => downloadCsv(`月別売上_${months[0]}_${months[11]}.csv`, [
    ['月', '確定売上', '確定原価', '確定粗利', '粗利率', '見込み売上（そのまま）', '見込み売上（確度で加重）', '見込み粗利（加重）', '着地見込み売上'],
    ...rows.map(r => [r.ym, r.confRev, r.confCost, r.confProfit, pct(r.confProfit, r.confRev), r.leadRev, Math.round(r.wRev), Math.round(r.wProfit), Math.round(r.confRev + r.wRev)]),
    ['合計', tot.confRev, tot.confCost, tot.confProfit, pct(tot.confProfit, tot.confRev), tot.leadRev, Math.round(tot.wRev), Math.round(tot.wProfit), Math.round(tot.confRev + tot.wRev)]
  ]);
  return (
    <>
      <div className="bz-toolbar">{fyPicker}<div className="spacer" /><button className="btn" onClick={csv}>CSVで保存</button></div>
      <section className="card bz-panel"><Chart rows={rows} /></section>
      {mobile ? (
        <div className="m-card bz-mlist">
          {rows.map(r => (
            <div key={r.ym} className="bz-mrow static">
              <span className="bz-mrow-d">{+r.ym.slice(5)}月</span>
              <span className="bz-mrow-t">確定 {man(r.confRev)}（粗利 {man(r.confProfit)}）{r.wRev > 0 && <small> ＋見込み {man(r.wRev)}</small>}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="card bz-table-wrap">
          <table className="bz-table">
            <thead><tr><th>月</th><th className="num">確定売上</th><th className="num">確定原価</th><th className="num">確定粗利</th><th className="num">粗利率</th><th className="num">見込み売上</th><th className="num">見込み（加重）</th><th className="num">着地見込み</th></tr></thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.ym}>
                  <td>{r.ym.slice(0, 4)}年{+r.ym.slice(5)}月</td>
                  <td className="num">{yen(r.confRev)}</td><td className="num">{yen(r.confCost)}</td>
                  <td className={'num' + (r.confProfit < 0 ? ' minus' : '')}><b>{yen(r.confProfit)}</b></td><td className="num">{pct(r.confProfit, r.confRev)}</td>
                  <td className="num bz-dim">{yen(r.leadRev)}</td><td className="num">{yen(r.wRev)}</td><td className="num"><b>{yen(r.confRev + r.wRev)}</b></td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td>年度合計</td><td className="num">{yen(tot.confRev)}</td><td className="num">{yen(tot.confCost)}</td><td className="num">{yen(tot.confProfit)}</td><td className="num">{pct(tot.confProfit, tot.confRev)}</td><td className="num">{yen(tot.leadRev)}</td><td className="num">{yen(tot.wRev)}</td><td className="num">{yen(tot.confRev + tot.wRev)}</td></tr></tfoot>
          </table>
        </div>
      )}
      <div className="bz-muted">確定 ＝ 受注・進行中・完了の案件のうち「確定」の月。見込み ＝ 見込みの案件と、確定の案件で「見込み」にした月で、「売上 × 確度」で加重して足しています。失注は数えません。</div>
    </>
  );
}

function Chart({ rows }) {
  const W = 760, H = 240, P = { l: 56, r: 12, t: 14, b: 28 };
  const max = Math.max(1, ...rows.map(r => r.confRev + r.wRev), ...rows.map(r => Math.abs(r.confProfit)));
  const step = 10 ** Math.floor(Math.log10(max)); const top = Math.ceil(max / step) * step;
  const minP = Math.min(0, ...rows.map(r => r.confProfit));
  const bottom = minP < 0 ? -Math.ceil(-minP / step) * step : 0;
  const y = v => P.t + (H - P.t - P.b) * (1 - (v - bottom) / (top - bottom));
  const bw = (W - P.l - P.r) / rows.length;
  const ticks = [bottom, ...[0.25, 0.5, 0.75, 1].map(f => bottom + (top - bottom) * f)];
  const pts = rows.map((r, i) => [P.l + bw * i + bw / 2, y(r.confProfit)]);
  return (
    <figure className="bz-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="月別の確定売上・見込み売上・確定粗利">
        {ticks.map((v, i) => <g key={i}><line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} className="bz-grid" /><text x={P.l - 6} y={y(v) + 4} textAnchor="end" className="bz-axis">{man(v)}</text></g>)}
        {rows.map((r, i) => {
          const x = P.l + bw * i + bw * 0.18, w = bw * 0.64;
          return (
            <g key={r.ym}>
              <rect x={x} y={y(r.confRev)} width={w} height={Math.max(0, y(bottom > 0 ? bottom : 0) - y(r.confRev))} className="bz-bar-conf" rx="3"><title>{`${+r.ym.slice(5)}月 確定 ${yen(r.confRev)}`}</title></rect>
              {r.wRev > 0 && <rect x={x} y={y(r.confRev + r.wRev)} width={w} height={Math.max(0, y(r.confRev) - y(r.confRev + r.wRev))} className="bz-bar-lead" rx="3"><title>{`${+r.ym.slice(5)}月 見込み（加重） ${yen(r.wRev)}`}</title></rect>}
              <text x={P.l + bw * i + bw / 2} y={H - 8} textAnchor="middle" className="bz-axis">{+r.ym.slice(5)}月</text>
            </g>
          );
        })}
        <polyline points={pts.map(p => p.join(',')).join(' ')} className="bz-line" />
        {pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="4" className="bz-dot"><title>{`${+rows[i].ym.slice(5)}月 確定粗利 ${yen(rows[i].confProfit)}`}</title></circle>)}
      </svg>
      <figcaption className="bz-legend"><span><i className="sw conf" />確定売上</span><span><i className="sw lead" />見込み売上（確度で加重）</span><span><i className="sw line" />確定粗利</span></figcaption>
    </figure>
  );
}

function Matrix({ list, months, fyPicker, onOpen, userName }) {
  const set = new Set(months);
  const rows = list.filter(p => p.status !== 'lost' && p.mm.some(m => set.has(m.ym)))
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name, 'ja'));
  const csv = () => downloadCsv(`案件別月別売上_${months[0]}_${months[11]}.csv`, [
    ['案件', '区分', '取引先', '担当', '状態', '確度', ...months, '合計売上', '合計粗利'],
    ...rows.map(p => { const by = Object.fromEntries(p.mm.map(m => [m.ym, m])); const t = totals(p.mm, set); return [p.name, p.category || '', p.client, userName(p.ownerId), STATUS[p.status], p.status === 'lead' ? p.probability : '', ...months.map(ym => (by[ym] ? by[ym].revenue : '')), t.revenue, t.profit]; })
  ]);
  return (
    <>
      <div className="bz-toolbar">{fyPicker}<div className="spacer" /><button className="btn" onClick={csv}>CSVで保存</button></div>
      {rows.length === 0 ? <div className="card bz-empty">この年度に売上・原価が入っている案件はありません</div> : (
        <div className="card bz-table-wrap">
          <table className="bz-table bz-matrix">
            <thead><tr><th>案件</th><th className="bz-mx-cat">区分</th>{months.map(m => <th key={m} className="num">{+m.slice(5)}月</th>)}<th className="num">合計</th></tr></thead>
            <tbody>
              {rows.map(p => {
                const by = Object.fromEntries(p.mm.map(m => [m.ym, m]));
                const t = totals(p.mm, set);
                return (
                  <tr key={p.id} className="click" onClick={() => onOpen(p)}>
                    <td><b>{p.name}</b><StatusChip s={p.status} prob={p.probability} /></td>
                    <td className="bz-mx-cat">{p.category ? <span className={'bz-cat-chip c' + CATEGORIES.indexOf(p.category)}>{p.category}</span> : <span className="bz-muted">—</span>}</td>
                    {months.map(ym => { const c = by[ym]; if (!c) return <td key={ym} className="num" />;
                      const kind = c.fcRev || c.fcCost ? (c.confRev || c.confCost ? 'mix' : 'fc') : 'conf';
                      return (
                        <td key={ym} className={'num bz-cell-' + kind} title={kind === 'conf' ? '確定' : kind === 'fc' ? `見込み ${yen(c.fcRev)}` : `確定 ${yen(c.confRev)}＋見込み ${yen(c.fcRev)}`}>
                          {man(c.revenue)}{kind !== 'conf' && <i className="bz-fc-mark">{kind === 'fc' ? '見込' : '一部見込'}</i>}
                          <small className={'bz-sub' + (c.revenue - c.cost < 0 ? ' minus' : '')}>{man(c.revenue - c.cost)}</small>
                        </td>
                      ); })}
                    <td className="num"><b>{man(t.revenue)}</b><small className="bz-sub">{man(t.profit)}</small></td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              {[['確定', 'confRev', 'confCost'], ['見込み', 'fcRev', 'fcCost']].map(([label, kr, kc]) => {
                const cell = ym => rows.reduce((a, p) => { const m = p.mm.find(x => x.ym === ym); return m ? { r: a.r + m[kr], c: a.c + m[kc] } : a; }, { r: 0, c: 0 });
                const all = months.reduce((a, ym) => { const c = cell(ym); return { r: a.r + c.r, c: a.c + c.c }; }, { r: 0, c: 0 });
                return (
                  <tr key={label}><td>{label}の合計</td><td className="bz-mx-cat" />
                    {months.map(ym => { const c = cell(ym); return <td key={ym} className="num">{c.r || c.c ? <>{man(c.r)}<small className="bz-sub">{man(c.r - c.c)}</small></> : ''}</td>; })}
                    <td className="num">{man(all.r)}<small className="bz-sub">{man(all.r - all.c)}</small></td></tr>
                );
              })}
            </tfoot>
          </table>
        </div>
      )}
      <div className="bz-muted">上段が売上、下段が粗利（万円）。「見込」は見込みの金額（確度をかけずにそのまま）。進行中の案件でも、先の月を「見込み」にしておくと見込みの合計に入ります。</div>
    </>
  );
}

// ---------- 案件の編集 ----------
const parseAmt = v => { const n = Number(String(v).replace(/[^\d-]/g, '')); return Number.isFinite(n) ? n : 0; };
const fmtAmt = n => (n ? Math.round(n).toLocaleString('ja-JP') : '');

function ProjectDialog({ project, users, me, defaultCategory, onClose, onSaved, onDeleted, setEntries, showToast }) {
  const isNew = !project;
  const [entries, setLocalEntries] = useState(() => (project && project.entries) || []);
  const [f, setF] = useState(() => ({
    id: project ? project.id : (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
    name: '', client: '', ownerId: me.user.id, category: defaultCategory || '', status: 'lead', probability: 50, note: '', months: [], rev: 0,
    ...(project || {}),
    monthsText: (project ? project.months : []).map(m => ({ ...m, revenue: fmtAmt(m.revenue), cost: fmtAmt(m.cost) }))
  }));
  const [bulk, setBulk] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [conflict, setConflict] = useState(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const setMonth = (i, k, v) => setF(x => ({ ...x, monthsText: x.monthsText.map((m, j) => (j === i ? { ...m, [k]: v } : m)) }));
  const confirmed = CONFIRMED.has(f.status); // 確定の案件だけ、月ごとに「確定／見込み」を選べる
  const nums = f.monthsText.map(m => ({ ym: m.ym, note: (m.note || '').trim(), revenue: parseAmt(m.revenue), cost: parseAmt(m.cost), ...(confirmed && m.fc ? { fc: true, prob: m.prob ?? 100 } : {}) }));
  const fcCount = confirmed ? nums.filter(m => m.fc).length : 0;
  const tc = nums.reduce((a, m) => (m.fc ? { ...a, fr: a.fr + m.revenue, fc: a.fc + m.cost } : { ...a, cr: a.cr + m.revenue, cc: a.cc + m.cost }), { cr: 0, cc: 0, fr: 0, fc: 0 });
  const thisYm = jstDate().slice(0, 7);
  const futureToFc = () => set('monthsText', f.monthsText.map(m => (m.ym > thisYm ? { ...m, fc: true, prob: m.prob ?? 100 } : { ...m, fc: false })));
  const t = nums.reduce((a, m) => ({ revenue: a.revenue + m.revenue, cost: a.cost + m.cost }), { revenue: 0, cost: 0 });
  const addMonth = () => {
    const last = f.monthsText.map(m => m.ym).sort().pop();
    const ym = last ? addYm(last, 1) : jstDate().slice(0, 7);
    set('monthsText', [...f.monthsText, { ym, note: '', revenue: '', cost: '', ...(confirmed && ym > thisYm ? { fc: true, prob: 100 } : {}) }]);
  };
  const applyBulk = () => {
    if (!bulk.from || !bulk.to || bulk.to < bulk.from) return;
    const add = [];
    const fc = confirmed && bulk.kind === 'fc';
    const note = (bulk.note || '').trim();
    for (let ym = bulk.from; ym <= bulk.to; ym = addYm(ym, 1)) add.push({ ym, note, revenue: fmtAmt(parseAmt(bulk.revenue)), cost: fmtAmt(parseAmt(bulk.cost)), ...(fc ? { fc: true, prob: bulk.prob ?? 100 } : {}) });
    // 同じ月・同じ種類・同じ項目の行だけ置き換える（ほかの項目の行は残す）
    const same = (a, m) => a.ym === m.ym && !!a.fc === !!(confirmed && m.fc) && a.note === (m.note || '').trim();
    const keep = f.monthsText.filter(m => !add.some(a => same(a, m)));
    set('monthsText', [...keep, ...add].sort((a, b) => a.ym.localeCompare(b.ym)));
    setBulk(null);
  };
  const save = async () => {
    setErr(''); setConflict(null);
    if (!f.name.trim()) { setErr('案件名を入れてください'); return; }
    setBusy(true);
    const body = { name: f.name, client: f.client, ownerId: f.ownerId || null, category: f.category, status: f.status, probability: normProb(f.status, f.probability), note: f.note, months: nums.filter(m => m.ym), rev: f.rev };
    try {
      const r = await biz('PUT', `/api/projects/${f.id}`, body);
      onSaved(r.project); onClose();
    } catch (e) {
      if (e.status === 409 && e.data && e.data.project) setConflict(e.data.project);
      setErr(e.message); setBusy(false);
    }
  };
  const reloadLatest = () => {
    const p = conflict;
    setF(x => ({ ...x, ...p, monthsText: p.months.map(m => ({ ...m, revenue: fmtAmt(m.revenue), cost: fmtAmt(m.cost) })) }));
    if (p.entries) setLocalEntries(p.entries);
    setConflict(null); setErr('最新の内容を読み込みました。もう一度直して保存してください');
  };
  const canDelete = !isNew && (project.createdBy === me.user.id || me.isAdmin);
  const updatedBy = !isNew && (users.find(u => u.id === project.updatedBy) || {}).name;

  if (confirmDel) {
    return <ConfirmDialog title={`「${project.name}」を削除しますか？`} body="削除した案件は一覧と集計から消えます。" okLabel="削除する" danger
      onClose={() => setConfirmDel(false)} onOk={async () => { await biz('DELETE', `/api/projects/${project.id}`); onDeleted(project.id); onClose(); }} />;
  }
  return (
    <Dialog title={isNew ? '案件を登録' : f.name || '案件'} sticker="案件" wide onClose={onClose}
      sub={!isNew && project.updatedAt ? `最終更新：${updatedBy || '—'}（${new Date(project.updatedAt).toLocaleString('ja-JP')}）` : '月ごとの売上と原価を入れると、粗利と月別の集計が自動で出ます。'}
      foot={<>
        {err && <span className="err">{err}{conflict && <button className="linkish" onClick={reloadLatest}>最新を読み込む</button>}</span>}
        {canDelete && <button className="btn danger" onClick={() => setConfirmDel(true)}>削除</button>}
        <button className="btn-ghost" onClick={onClose}>やめる</button>
        <button className="btn-sticker" disabled={busy} onClick={save}>{busy ? '保存しています…' : '保存'}</button>
      </>}>
      <div className="grid2">
        <div className="field"><label htmlFor="pj-name">案件名</label><input id="pj-name" value={f.name} onChange={e => set('name', e.target.value)} placeholder="例：A社 コーポレートサイト制作" /></div>
        <div className="field"><label htmlFor="pj-client">取引先</label><input id="pj-client" value={f.client} onChange={e => set('client', e.target.value)} placeholder="例：株式会社A" /></div>
        <div className="field"><label htmlFor="pj-owner">担当</label>
          <select id="pj-owner" value={f.ownerId || ''} onChange={e => set('ownerId', e.target.value)}><option value="">（なし）</option>{users.filter(u => u.active || u.id === f.ownerId).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
        <div className="field"><label>区分</label>
          <div className="chips">
            {CATEGORIES.map(c => <button key={c} className={'chip' + (f.category === c ? ' on' : '')} onClick={() => set('category', c)}>{c}</button>)}
            {f.category && !CATEGORIES.includes(f.category) && <button className="chip on" onClick={() => set('category', CATEGORIES[2])}>{f.category}</button>}
          </div></div>
      </div>
      <div className="field"><label>状態</label>
        <div className="chips">{Object.entries(STATUS).map(([k, l]) => <button key={k} className={'chip' + (f.status === k ? ' on' : '')} onClick={() => setF(x => ({ ...x, status: k, probability: k === 'lead' ? (CONFIRMED.has(x.status) || x.status === 'lost' ? 50 : x.probability) : normProb(k, x.probability) }))}>{l}</button>)}</div>
      </div>
      {f.status === 'lead' && (
        <div className="field"><label htmlFor="pj-prob">確度（受注できそうな見込み）</label>
          <div className="bz-inline-form">
            <input id="pj-prob" type="range" min="0" max="100" step="10" value={f.probability} onChange={e => set('probability', Number(e.target.value))} />
            <b className="bz-prob">{f.probability}%</b>
          </div>
          <span className="hint">月別の集計では「売上 × 確度」で見込みを足します。</span></div>
      )}
      <div className="section">
        <div className="section-label">月ごとの売上・原価（契約額・請求額など。同じ月に項目ごとに何行でも）
          <span>{confirmed && f.monthsText.some(m => m.ym > thisYm) && <><button className="linkish" onClick={futureToFc} title={`${fmtYmJa(addYm(thisYm, 1))}以降を見込み、今月までを確定にします`}>来月以降を見込みに</button>　</>}<button className="linkish" onClick={() => setBulk({ from: jstDate().slice(0, 7), to: addYm(jstDate().slice(0, 7), 2), note: '', revenue: '', cost: '', kind: 'conf', prob: 100 })}>期間でまとめて入れる</button>　<button className="linkish" onClick={addMonth}>＋ 行を足す</button></span>
        </div>
        {bulk && (
          <div className="bz-bulk">
            <input type="month" aria-label="開始月" value={bulk.from} onChange={e => setBulk(b => ({ ...b, from: e.target.value }))} /><span>〜</span>
            <input type="month" aria-label="終了月" value={bulk.to} onChange={e => setBulk(b => ({ ...b, to: e.target.value }))} />
            <input aria-label="項目" placeholder="項目（例：稼働費）" maxLength={40} value={bulk.note} onChange={e => setBulk(b => ({ ...b, note: e.target.value }))} />
            <input inputMode="numeric" aria-label="毎月の売上" placeholder="毎月の売上" value={bulk.revenue} onChange={e => setBulk(b => ({ ...b, revenue: e.target.value }))} />
            <input inputMode="numeric" aria-label="毎月の原価" placeholder="毎月の原価" value={bulk.cost} onChange={e => setBulk(b => ({ ...b, cost: e.target.value }))} />
            {confirmed && <KindSelect value={bulk.kind === 'fc' ? { fc: true, prob: bulk.prob } : {}} onChange={v => setBulk(b => ({ ...b, kind: v.fc ? 'fc' : 'conf', prob: v.prob }))} />}
            <button className="btn" onClick={applyBulk}>入れる</button><button className="linkish" onClick={() => setBulk(null)}>やめる</button>
          </div>
        )}
        {f.monthsText.length === 0 && <div className="bz-muted">まだ月の行がありません。「＋ 行を足す」から入れてください。同じ月に、稼働費・広告費など項目ごとに何行でも入れられます。</div>}
        {f.monthsText.length > 0 && (
          <div className="bz-months v2">
            <div className="bz-months-head"><span>月</span><span>確定／見込み</span><span>項目</span><span>売上（円）</span><span>原価（円）</span><span>粗利</span><span /></div>
            {f.monthsText.map((m, i) => {
              const p = parseAmt(m.revenue) - parseAmt(m.cost);
              return (
                <div className={'bz-months-row' + (confirmed && m.fc ? ' fc' : '')} key={i}>
                  <input type="month" aria-label="月" value={m.ym} onChange={e => setMonth(i, 'ym', e.target.value)} />
                  {confirmed
                    ? <KindSelect value={m} onChange={v => setF(x => ({ ...x, monthsText: x.monthsText.map((r, j) => (j === i ? { ...r, fc: !!v.fc, prob: v.prob } : r)) }))} />
                    : <span className="bz-kind-static" title="見込みの案件は、全部の月が案件の確度で見込みになります">{f.status === 'lost' ? '失注' : `見込み ${f.probability}%`}</span>}
                  <input aria-label="項目" className="bz-item" maxLength={40} value={m.note || ''} onChange={e => setMonth(i, 'note', e.target.value)} placeholder="項目（任意）" />
                  <input inputMode="numeric" aria-label="売上" value={m.revenue} onChange={e => setMonth(i, 'revenue', e.target.value)} onBlur={e => setMonth(i, 'revenue', fmtAmt(parseAmt(e.target.value)))} placeholder="売上 0" />
                  <input inputMode="numeric" aria-label="原価" value={m.cost} onChange={e => setMonth(i, 'cost', e.target.value)} onBlur={e => setMonth(i, 'cost', fmtAmt(parseAmt(e.target.value)))} placeholder="原価 0" />
                  <span className={'num' + (p < 0 ? ' minus' : '')}>{yen(p)}</span>
                  <span className="bz-row-btns">
                    <button className="m-icon-btn sm" aria-label="同じ月に行を足す" title="同じ月に別の項目の行を足す" onClick={() => set('monthsText', [...f.monthsText.slice(0, i + 1), { ym: m.ym, note: '', revenue: '', cost: '', ...(m.fc ? { fc: true, prob: m.prob ?? 100 } : {}) }, ...f.monthsText.slice(i + 1)])}>＋</button>
                    <button className="m-icon-btn sm" aria-label="この行を消す" title="この行を消す" onClick={() => set('monthsText', f.monthsText.filter((_, j) => j !== i))}>×</button>
                  </span>
                </div>
              );
            })}
            {fcCount > 0 && (
              <div className="bz-months-row sub"><span>うち確定</span><span /><span /><span className="num">{yen(tc.cr)}</span><span className="num">{yen(tc.cc)}</span><span className="num">{yen(tc.cr - tc.cc)}</span><span /></div>
            )}
            {fcCount > 0 && (
              <div className="bz-months-row sub fc"><span>うち見込み</span><span /><span /><span className="num">{yen(tc.fr)}</span><span className="num">{yen(tc.fc)}</span><span className="num">{yen(tc.fr - tc.fc)}</span><span /></div>
            )}
            <div className="bz-months-row total"><span>合計</span><span /><span /><span className="num">{yen(t.revenue)}</span><span className="num">{yen(t.cost)}</span><span className={'num' + (t.revenue - t.cost < 0 ? ' minus' : '')}><b>{yen(t.revenue - t.cost)}</b><small> {pct(t.revenue - t.cost, t.revenue)}</small></span><span /></div>
          </div>
        )}
      </div>
      <EntriesSection project={isNew ? null : project} entries={entries} me={me} users={users} showToast={showToast}
        onChange={fn => { setLocalEntries(fn); if (!isNew) setEntries(project.id, fn); }} />
      <div className="field"><label htmlFor="pj-note">メモ</label><textarea id="pj-note" rows={3} value={f.note} onChange={e => set('note', e.target.value)} placeholder="契約条件・次のアクションなど" /></div>
    </Dialog>
  );
}

// 月の行の「確定／見込み（確度）」：1つの選択欄で選ぶ
const PROBS = [100, 90, 80, 70, 60, 50, 40, 30, 20, 10];
function KindSelect({ value, onChange }) {
  const v = value && value.fc ? `fc:${value.prob ?? 100}` : 'conf';
  return (
    <select className={'bz-kind' + (v === 'conf' ? '' : ' fc')} aria-label="確定か見込みか" value={v}
      onChange={e => { const x = e.target.value; onChange(x === 'conf' ? { fc: false } : { fc: true, prob: Number(x.slice(3)) }); }}>
      <option value="conf">確定</option>
      {PROBS.map(p => <option key={p} value={`fc:${p}`}>見込み {p}%</option>)}
    </select>
  );
}
const fmtYmJa = ym => `${ym.slice(0, 4)}年${+ym.slice(5)}月`;

// ---------- 細かな原価・売上のメモ ----------
const todayStr = () => jstDate();

function EntryForm({ onAdd, compact }) {
  const [e, setE] = useState({ date: todayStr(), kind: 'cost', item: '', amount: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k, v) => setE(x => ({ ...x, [k]: v }));
  const add = async () => {
    setErr('');
    if (!e.item.trim()) { setErr('品目を入れてください'); return; }
    if (!parseAmt(e.amount)) { setErr('金額を入れてください'); return; }
    setBusy(true);
    try { await onAdd({ ...e, amount: parseAmt(e.amount) }); setE(x => ({ ...x, item: '', amount: '' })); } catch (er) { setErr(er.message); } finally { setBusy(false); }
  };
  return (
    <div className={'bz-entry-form' + (compact ? ' compact' : '')}>
      <div className="seg" role="group" aria-label="種類">
        <button className={e.kind === 'cost' ? 'on' : ''} onClick={() => set('kind', 'cost')}>原価</button>
        <button className={e.kind === 'revenue' ? 'on' : ''} onClick={() => set('kind', 'revenue')}>売上</button>
      </div>
      <input type="date" aria-label="日付" value={e.date} onChange={ev => set('date', ev.target.value)} />
      <input aria-label="品目" className="bz-ef-item" placeholder={e.kind === 'cost' ? '例：撮影用の食材・スパイス発注' : '例：スパイス販売'} value={e.item} onChange={ev => set('item', ev.target.value)} onKeyDown={ev => { if (ev.key === 'Enter') add(); }} />
      <input aria-label="金額" className="bz-ef-amt" inputMode="numeric" placeholder="金額（円）" value={e.amount} onChange={ev => set('amount', ev.target.value)} onBlur={ev => set('amount', fmtAmt(parseAmt(ev.target.value)))} onKeyDown={ev => { if (ev.key === 'Enter') add(); }} />
      <button className="btn-sticker" disabled={busy} onClick={add}>{busy ? '…' : '追加'}</button>
      {err && <span className="bz-ef-err">{err}</span>}
    </div>
  );
}

function EntriesSection({ project, entries, me, users, onChange, showToast }) {
  const [open, setOpen] = useState(() => entries.length > 0);
  if (!project) return <div className="bz-muted">細かな原価・売上のメモは、案件を保存したあとで入れられます。</div>;
  const add = async e => {
    const r = await biz('POST', `/api/projects/${project.id}/entries`, e);
    onChange(es => [...es, r.entry]);
  };
  const del = async e => {
    try { await biz('DELETE', `/api/projects/${project.id}/entries/${e.id}`); onChange(es => es.filter(x => x.id !== e.id)); } catch (er) { showToast(er.message); }
  };
  const byMonth = {};
  for (const e of [...entries].sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''))) (byMonth[e.date.slice(0, 7)] = byMonth[e.date.slice(0, 7)] || []).push(e);
  const name = id => (users.find(u => u.id === id) || {}).name || '';
  return (
    <div className="section">
      <div className="section-label"><span>細かな原価・売上のメモ（{entries.length}件）</span>{!open && <button className="linkish" onClick={() => setOpen(true)}>＋ メモを入れる</button>}</div>
      {open && <>
        <EntryForm onAdd={add} />
        <div className="hint bz-muted">食材やスパイスの仕入れなど、その都度の金額を入れると月ごとの原価・売上に自動で足されます。</div>
        {Object.entries(byMonth).map(([ym, list]) => {
          const cost = list.filter(e => e.kind !== 'revenue').reduce((n, e) => n + e.amount, 0);
          const rev = list.filter(e => e.kind === 'revenue').reduce((n, e) => n + e.amount, 0);
          return (
            <div key={ym} className="bz-ent-month">
              <div className="bz-ent-head"><b>{ym.slice(0, 4)}年{+ym.slice(5)}月</b><span>原価 {yen(cost)}{rev ? ` ・ 売上 ${yen(rev)}` : ''}</span></div>
              <ul className="bz-ent-list">
                {list.map(e => (
                  <li key={e.id} className={e.kind === 'revenue' ? 'rev' : ''}>
                    <span className="bz-ent-d">{+e.date.slice(5, 7)}/{+e.date.slice(8)}</span>
                    <span className="bz-ent-i">{e.kind === 'revenue' && <span className="bz-flag info">売上</span>}{e.item}<small>{name(e.createdBy)}</small></span>
                    <span className="bz-ent-a">{yen(e.amount)}</span>
                    {(e.createdBy === me.user.id || me.isAdmin) ? <button className="m-icon-btn sm" aria-label="このメモを消す" onClick={() => del(e)}>×</button> : <span />}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </>}
    </div>
  );
}

/** すばやく原価・売上を入れる（レシートを見ながら続けて入力できる） */
function EntryDialog({ projects, initial, onClose, onAdded }) {
  const sorted = [...projects].sort((a, b) => (a.category === '自社事業' ? 0 : 1) - (b.category === '自社事業' ? 0 : 1) || a.name.localeCompare(b.name, 'ja'));
  const [pid, setPid] = useState(() => {
    let last = null; try { last = localStorage.getItem('bsm.pjEntryLast'); } catch (e) { /* noop */ }
    return initial || (sorted.find(p => p.id === last) || sorted[0] || {}).id || '';
  });
  const [added, setAdded] = useState([]);
  const p = projects.find(x => x.id === pid);
  const add = async e => {
    const r = await biz('POST', `/api/projects/${pid}/entries`, e);
    try { localStorage.setItem('bsm.pjEntryLast', pid); } catch (er) { /* noop */ }
    setAdded(a => [{ ...r.entry, pname: p.name }, ...a]);
    onAdded(pid, r.entry);
  };
  return (
    <Dialog title="原価・売上のメモ" sticker="すばやく入力" onClose={onClose}
      sub="続けて何件でも入れられます。入れた金額は、その月の原価・売上に足されます。"
      foot={<button className="btn-sticker" onClick={onClose}>{added.length ? '終わる' : '閉じる'}</button>}>
      {projects.length === 0 ? <div className="bz-muted">先に案件を作ってください。</div> : <>
        <div className="field"><label htmlFor="en-p">案件</label>
          <select id="en-p" value={pid} onChange={e => setPid(e.target.value)}>
            {CATEGORIES.concat(['']).map(c => {
              const ps = sorted.filter(x => (CATEGORIES.includes(x.category) ? x.category : '') === c);
              return ps.length ? <optgroup key={c || 'other'} label={c || 'その他'}>{ps.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup> : null;
            })}
          </select></div>
        {pid && <EntryForm onAdd={add} compact />}
        {added.length > 0 && (
          <ul className="bz-ent-list">
            {added.map(e => <li key={e.id} className={e.kind === 'revenue' ? 'rev' : ''}><span className="bz-ent-d">{+e.date.slice(5, 7)}/{+e.date.slice(8)}</span><span className="bz-ent-i">{e.item}<small>{e.pname}</small></span><span className="bz-ent-a">{e.kind === 'revenue' ? '売上 ' : ''}{yen(e.amount)}</span><span /></li>)}
          </ul>
        )}
      </>}
    </Dialog>
  );
}
