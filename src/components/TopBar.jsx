import React, { useEffect, useState } from 'react';
import { IconRefresh, IconSearch, IconSettings, IconX, IconSun, IconMoon, IconAuto, IconMail, IconCalendar, IconTodo, IconClock, IconBriefcase } from './Icons.jsx';
import { sinceText, modeInfo } from '../util.js';

function overallStatus(accounts, statuses) {
  const list = accounts.map(a => ({ a, s: statuses[a.id] || {} }));
  const pw = list.filter(x => x.s.state === 'needs-password');
  if (pw.length) return { tone: 'bad', text: `${pw.map(x => x.a.label || x.a.email).join('・')} はパスワードの入力が必要です` };
  const bad = list.filter(x => x.s.state === 'error' || x.s.state === 'offline');
  if (bad.length) return { tone: 'bad', text: `${bad.map(x => x.a.label || x.a.email).join('・')} に接続できません` };
  if (list.some(x => !x.s.state || x.s.state === 'connecting' || x.s.state === 'idle')) return { tone: 'wait', text: '接続中…' };
  const last = list.map(x => x.s.lastChecked).filter(Boolean).sort().pop();
  return { tone: 'ok', text: `リアルタイム受信中${last ? '・' + sinceText(last) : ''}` };
}

export default function TopBar({ accounts, statuses, view, unseenTotal, onTab, refreshing, onRefresh, search, onSearch, onSettings, onTabContext, theme, onTheme, mode, onMode }) {
  const [q, setQ] = useState(search.q);
  useEffect(() => { setQ(search.q); }, [search.q]);
  const st = overallStatus(accounts, statuses);
  const color = st.tone === 'ok' ? 'var(--ok)' : st.tone === 'bad' ? 'var(--danger)' : '#E67700';

  return (
    <header className="topbar">
      <div className="logo" aria-label={`BullShitJobs — ${modeInfo(mode).title}`}>
        <span className="logo-stack">
          <span className="logo-app">BullShit<b>Jobs</b></span>
          <span className="logo-word">Bull<span className="hl">Shit</span>{modeInfo(mode).word}</span>
        </span>
        <span className="sticker">NO BS.</span>
      </div>

      <div className="mode-switch" role="tablist" aria-label="画面">
        <button role="tab" aria-selected={mode === 'mail'} aria-label="メール" title="メール" className={mode === 'mail' ? 'on' : ''} onClick={() => onMode('mail')}><IconMail size={18} /></button>
        <button role="tab" aria-selected={mode === 'calendar'} aria-label="カレンダー" title="カレンダー" className={mode === 'calendar' ? 'on' : ''} onClick={() => onMode('calendar')}><IconCalendar size={18} /></button>
        <button role="tab" aria-selected={mode === 'todo'} aria-label="Todo＆メモ" title="Todo＆メモ" className={mode === 'todo' ? 'on' : ''} onClick={() => onMode('todo')}><IconTodo size={18} /></button>
        <button role="tab" aria-selected={mode === 'timecards'} aria-label="勤怠（BullShitTimecards）" title="勤怠" className={mode === 'timecards' ? 'on' : ''} onClick={() => onMode('timecards')}><IconClock size={18} /></button>
        <button role="tab" aria-selected={mode === 'projects'} aria-label="案件（BullShitProjects）" title="案件" className={mode === 'projects' ? 'on' : ''} onClick={() => onMode('projects')}><IconBriefcase size={18} /></button>
      </div>

      {mode === 'mail' && accounts.length > 0 && (
        <nav className="tabs" aria-label="アカウント">
          <button className={'tab' + (view.tab === 'all' ? ' active' : '')} aria-current={view.tab === 'all'} onClick={() => onTab('all')} onContextMenu={e => onTabContext(e, 'all')}>
            すべて{unseenTotal > 0 && <span className="count">{unseenTotal}</span>}
          </button>
          {accounts.map(a => {
            const s = statuses[a.id] || {};
            const err = s.state === 'error' || s.state === 'offline';
            return (
              <button key={a.id} className={'tab' + (view.tab === a.id ? ' active' : '')} aria-current={view.tab === a.id} onClick={() => onTab(a.id)} onContextMenu={e => onTabContext(e, a.id)} title={err ? s.lastError || '接続できません' : a.email}>
                <span className="dot" style={{ background: a.color }} />
                <span className="tab-label">{a.label || a.email}</span>
                {err ? <span className="warn" aria-label="接続エラー" /> : s.unseen > 0 && <span className="count">{s.unseen}</span>}
              </button>
            );
          })}
        </nav>
      )}

      <div className="spacer" />

      {mode === 'mail' && accounts.length > 0 && (
        <form className="search" role="search" onSubmit={e => { e.preventDefault(); onSearch(q); }}>
          <IconSearch size={16} />
          <input aria-label="メールを検索" placeholder="検索（Enter）" value={q} onChange={e => setQ(e.target.value)} />
          {q && <button type="button" className="clear" aria-label="検索をクリア" onClick={() => { setQ(''); onSearch(''); }}><IconX size={14} /></button>}
        </form>
      )}

      {accounts.length > 0 && (
        <span className="status-line" title={st.text}>
          <span className="dot" style={{ width: 7, height: 7, background: color }} /><span className="txt">{st.text}</span>
        </span>
      )}
      <button className={'btn-refresh' + (refreshing ? ' spinning' : '')} onClick={onRefresh} disabled={accounts.length === 0} title="今すぐサーバーに確認（F5）">
        <IconRefresh size={17} />受信を確認
      </button>
      <div className="theme-switch" role="radiogroup" aria-label="表示モード">
        {[['light', 'ライトモード', <IconSun size={17} />], ['dark', 'ナイトモード', <IconMoon size={17} />], ['system', '自動（Windowsの設定に合わせる）', <IconAuto size={17} />]].map(([k, l, icon]) => (
          <button key={k} role="radio" aria-checked={theme === k} aria-label={l} title={l} className={theme === k ? 'on' : ''} onClick={() => onTheme(k)}>{icon}</button>
        ))}
      </div>
      <button className="icon-btn" aria-label="設定" onClick={onSettings}><IconSettings size={20} /></button>
    </header>
  );
}
