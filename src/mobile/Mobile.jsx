// スマホ版の画面（メール一覧・メールを読む・フォルダ・下のナビ・長押しメニュー）
import React, { memo, useEffect, useRef, useState } from 'react';
import { useBack } from '../back.js';
import { formatTime, formatFull, msgKey, folderDisplay, mailboxLabel, SPECIAL_ORDER, buildFolderTree, initial, fmtAddr, fmtSize, sameMsg, modeInfo } from '../util.js';
import {
  IconRefresh, IconSearch, IconSettings, IconReply, IconForward, IconArchive, IconTrash, IconMail, IconPen, IconClip, IconX,
  IconFilter, IconBox, IconFolderLight, IconInbox, IconStar, IconSend, IconDraft, IconBan, IconSun, IconMoon, IconAuto, IconCalendar, IconPlus, IconTodo, IconClock, IconBriefcase
} from '../components/Icons.jsx';
import BulldogLoader, { useDelayed } from '../components/Loader.jsx';
import { HtmlBody, TextBody, REMOTE } from '../components/Reader.jsx';

const INBOX = 'INBOX';
const SPECIAL_ICONS = { '\\Flagged': IconStar, '\\Sent': IconSend, '\\Drafts': IconDraft, '\\Archive': IconArchive, '\\Junk': IconBan, '\\Trash': IconTrash };
const isRecent = (iso, min) => Date.now() - new Date(iso).getTime() < min * 60 * 1000;

// ---------- 長押し（スマホ）／右クリック（PCで確認するとき） ----------
export function useLongPress(onLong, onTap, ms = 450) {
  const st = useRef({});
  const clear = () => { clearTimeout(st.current.t); st.current.t = null; };
  return {
    onPointerDown: e => {
      if (e.button && e.button !== 0) return;
      st.current = { x: e.clientX, y: e.clientY, fired: false };
      st.current.t = setTimeout(() => { st.current.fired = true; if (navigator.vibrate) navigator.vibrate(12); onLong(e); }, ms);
    },
    onPointerMove: e => { if (st.current.t && (Math.abs(e.clientX - st.current.x) > 10 || Math.abs(e.clientY - st.current.y) > 10)) clear(); },
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    onClick: e => { if (st.current.fired) { e.preventDefault(); st.current.fired = false; return; } if (onTap) onTap(e); },
    onContextMenu: e => { e.preventDefault(); if (st.current.fired) return; clear(); onLong(e); st.current.fired = false; }
  };
}

// ---------- 下から出るメニュー ----------
export function Sheet({ sheet, onClose }) {
  useBack(() => { onClose(); return true; }, !!sheet);
  if (!sheet) return null;
  return (
    <div className="m-sheet-overlay" onClick={onClose}>
      <div className="m-sheet" role="menu" aria-label={sheet.title} onClick={e => e.stopPropagation()}>
        <div className="m-sheet-grip" />
        {sheet.title && <div className="m-sheet-title">{sheet.title}</div>}
        {sheet.note && <div className="m-sheet-note">{sheet.note}</div>}
        <div className="m-sheet-items">
          {sheet.items.map((it, i) => (it === 'sep'
            ? <div key={i} className="m-sheet-sep" />
            : (
              <button key={i} role="menuitem" className={'m-sheet-item' + (it.danger ? ' danger' : '') + (it.on ? ' on' : '')} disabled={it.disabled}
                style={it.depth ? { paddingLeft: 20 + it.depth * 18 } : undefined}
                onClick={() => { if (!it.keepOpen) onClose(); it.onClick(); }}>
                {it.icon && <span className="m-sheet-icon">{it.icon}</span>}
                <span className="m-sheet-label">{it.label}</span>
                {it.hint && <small>{it.hint}</small>}
              </button>
            )))}
        </div>
      </div>
    </div>
  );
}

// ---------- 名前の入力（フォルダ名など） ----------
export function PromptDialog({ prompt, onClose }) {
  const [v, setV] = useState(prompt ? prompt.value || '' : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useBack(() => { onClose(); return true; }, !!prompt);
  useEffect(() => { setV(prompt ? prompt.value || '' : ''); setErr(''); setBusy(false); }, [prompt]);
  if (!prompt) return null;
  async function ok() {
    if (!v.trim()) return;
    setBusy(true); setErr('');
    try { await prompt.onOk(v.trim()); onClose(); } catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="dialog m-prompt" role="dialog" aria-modal="true" aria-label={prompt.title}>
        <div className="dialog-title"><h2>{prompt.title}</h2></div>
        <div className="field">
          <label htmlFor="m-prompt-input">{prompt.label}</label>
          <input id="m-prompt-input" autoFocus value={v} onChange={e => setV(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') ok(); }} />
          {prompt.hint && <span className="hint">{prompt.hint}</span>}
        </div>
        <div className="dialog-foot">
          {err && <span className="err">{err}</span>}
          <button className="btn-ghost" onClick={onClose}>キャンセル</button>
          <button className="btn-primary" onClick={ok} disabled={busy || !v.trim()}>{busy ? '処理中…' : (prompt.okLabel || 'OK')}</button>
        </div>
      </div>
    </div>
  );
}

// ---------- ロゴ ----------
function Logo({ mode }) {
  return (
    <div className="m-logo" aria-label={`BullShitJobs — ${modeInfo(mode).title}`}>
      <span className="m-logo-app">BullShit<b>Jobs</b></span>
      <span className="m-logo-word">Bull<span className="hl">Shit</span>{modeInfo(mode).word}</span>
    </div>
  );
}

function ThemeButton({ theme, onTheme }) {
  const next = { system: 'light', light: 'dark', dark: 'system' }[theme] || 'light';
  const label = { system: '自動', light: 'ライト', dark: 'ナイト' }[theme] || '自動';
  const Icon = theme === 'dark' ? IconMoon : theme === 'light' ? IconSun : IconAuto;
  return <button className="m-icon-btn" aria-label={`表示：${label}（タップで切り替え）`} onClick={() => onTheme(next)}><Icon size={21} /></button>;
}

export function MobileHeader({ mode, theme, onTheme, children }) {
  return (
    <header className="m-header">
      <Logo mode={mode} />
      <div className="m-header-actions">
        <ThemeButton theme={theme} onTheme={onTheme} />
        {children}
      </div>
    </header>
  );
}

// ---------- 下のナビ ----------
export function BottomNav({ mode, onMode, onSettings, unseen }) {
  return (
    <nav className="m-nav" aria-label="切り替え">
      <button className={mode === 'mail' ? 'on' : ''} aria-current={mode === 'mail' || undefined} onClick={() => onMode('mail')}>
        <span className="m-nav-pill"><IconMail size={22} />{unseen > 0 && <span className="m-nav-badge">{unseen > 99 ? '99+' : unseen}</span>}</span>メール
      </button>
      <button className={mode === 'calendar' ? 'on' : ''} aria-current={mode === 'calendar' || undefined} onClick={() => onMode('calendar')}>
        <span className="m-nav-pill"><IconCalendar size={22} /></span>予定
      </button>
      <button className={mode === 'todo' ? 'on' : ''} aria-current={mode === 'todo' || undefined} onClick={() => onMode('todo')}>
        <span className="m-nav-pill"><IconTodo size={22} /></span>Todo
      </button>
      <button className={mode === 'timecards' ? 'on' : ''} aria-current={mode === 'timecards' || undefined} onClick={() => onMode('timecards')}>
        <span className="m-nav-pill"><IconClock size={22} /></span>勤怠
      </button>
      <button className={mode === 'projects' ? 'on' : ''} aria-current={mode === 'projects' || undefined} onClick={() => onMode('projects')}>
        <span className="m-nav-pill"><IconBriefcase size={22} /></span>案件
      </button>
      <button onClick={onSettings}><span className="m-nav-pill"><IconSettings size={22} /></span>設定</button>
    </nav>
  );
}

// ---------- 一覧の1行 ----------
// 横にスワイプしてアーカイブ（左右どちらでも）。縦のスクロール・長押し・タップとは指の動きで見分ける
const SWIPE_LOCK = 12;      // これだけ横に動いたらスワイプとみなす
const SWIPE_RATIO = 0.35;   // 行の幅のこの割合を超えて離したらアーカイブ
function useSwipe(onSwipe, lp) {
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState(0); // -1 / 1：画面の外へ流している途中
  const st = useRef(null);
  const swiped = useRef(false);
  const reset = () => { st.current = null; setDx(0); };
  const handlers = {
    onPointerDown: e => {
      lp.onPointerDown(e);
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      st.current = { x: e.clientX, y: e.clientY, active: false, w: e.currentTarget.offsetWidth || 360 };
      swiped.current = false;
    },
    onPointerMove: e => {
      lp.onPointerMove(e);
      const s = st.current;
      if (!s || leaving) return;
      const ddx = e.clientX - s.x;
      const ddy = e.clientY - s.y;
      if (!s.active) {
        if (Math.abs(ddx) > SWIPE_LOCK && Math.abs(ddx) > Math.abs(ddy) * 1.5) {
          s.active = true;
          lp.onPointerCancel();
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
        } else if (Math.abs(ddy) > SWIPE_LOCK) { st.current = null; return; }
      }
      if (s.active) setDx(ddx);
    },
    onPointerUp: e => {
      lp.onPointerUp(e);
      const s = st.current;
      if (!s || !s.active) { st.current = null; return; }
      swiped.current = true;
      const d = e.clientX - s.x;
      st.current = null;
      if (Math.abs(d) > s.w * SWIPE_RATIO) {
        if (navigator.vibrate) navigator.vibrate(15);
        setLeaving(d < 0 ? -1 : 1);
        setTimeout(onSwipe, 200);
      } else setDx(0);
    },
    onPointerCancel: e => { lp.onPointerCancel(e); reset(); },
    onClick: e => { if (swiped.current) { e.preventDefault(); swiped.current = false; return; } lp.onClick(e); }
  };
  return { dx, leaving, handlers };
}

const Row = memo(function Row({ m, acc, showAcc, showPreview, onOpen, onLong, onCopy, onArchive, onStar }) {
  const lp = useLongPress(() => onLong(m), () => onOpen(m));
  const { dx, leaving, handlers } = useSwipe(() => onArchive(m), lp);
  const [copied, setCopied] = useState(false);
  const showOtp = m.otp && isRecent(m.date, 60 * 24);
  const moving = dx !== 0 || leaving !== 0;
  const style = leaving
    ? { transform: `translateX(${leaving * 110}%)`, transition: 'transform 0.2s ease-in' }
    : { transform: dx ? `translateX(${dx}px)` : undefined, transition: dx ? 'none' : 'transform 0.18s ease-out' };
  return (
    <div className={'m-row-wrap' + (moving ? ' swiping' : '') + (leaving ? ' leaving' : '')}>
      {moving && (
        <div className={'m-swipe-bg ' + ((leaving || Math.sign(dx)) < 0 ? 'to-left' : 'to-right')} aria-hidden="true">
          <span className="m-swipe-label"><IconArchive size={20} />アーカイブ</span>
        </div>
      )}
    <div className={'m-row' + (m.seen ? '' : ' unread')} role="button" tabIndex={0} style={style} {...lp} {...handlers}>
      <span className="m-row-dot" aria-hidden="true" />
      <div className="m-row-main">
        <div className="m-row-top">
          <span className="m-row-from">{m.from.name || m.from.address || '(差出人なし)'}</span>
          <span className={'m-row-time' + (isRecent(m.date, 2) ? ' now' : '')}>{formatTime(m.date)}</span>
          {onStar && <button className={'m-row-star' + (m.flagged ? ' on' : '')} aria-pressed={!!m.flagged} aria-label={m.flagged ? 'お気に入りから外す' : 'お気に入りに追加'}
            onClick={e => { e.stopPropagation(); onStar(m); }} onPointerDown={e => e.stopPropagation()} onTouchStart={e => e.stopPropagation()}><IconStar size={17} filled={m.flagged} /></button>}
        </div>
        <div className="m-row-subj">
          {showAcc && acc && <span className="m-acc-tag" style={{ color: acc.color }}>{acc.label || acc.email}</span>}
          <span className="m-row-subj-text">{m.subject || '(件名なし)'}</span>
          {m.hasAttachments && <IconClip size={13} />}
        </div>
        {showOtp ? (
          <div className="m-otp" onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
            <button className="m-otp-chip" onClick={() => { onCopy(m.otp); setCopied(true); setTimeout(() => setCopied(false), 1600); }} aria-label={`認証コード ${m.otp} をコピー`}>
              {m.otp}<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>
            </button>
            {copied && <span className="m-otp-done">コピー済み</span>}
          </div>
        ) : showPreview && m.preview && <div className="m-row-prev">{m.preview}</div>}
      </div>
    </div>
    </div>
  );
}, (a, b) => sameMsg(a.m, b.m) && a.acc === b.acc && a.showAcc === b.showAcc && a.showPreview === b.showPreview && a.minute === b.minute
  && a.onOpen === b.onOpen && a.onLong === b.onLong && a.onCopy === b.onCopy && a.onArchive === b.onArchive && a.onStar === b.onStar);

// ---------- 引っぱって更新 ----------
function usePullToRefresh(ref, onRefresh) {
  const [pull, setPull] = useState(0);
  const st = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const start = e => { st.current = el.scrollTop <= 0 ? { y: e.touches[0].clientY } : null; };
    const move = e => { if (!st.current) return; const dy = e.touches[0].clientY - st.current.y; if (dy > 0) setPull(Math.min(dy * 0.5, 90)); };
    const end = () => { if (st.current && pullRef.current >= 64) onRefreshRef.current(); st.current = null; setPull(0); };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: true });
    el.addEventListener('touchend', end);
    return () => { el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move); el.removeEventListener('touchend', end); };
  }, [ref]);
  const pullRef = useRef(0); pullRef.current = pull;
  const onRefreshRef = useRef(onRefresh); onRefreshRef.current = onRefresh;
  return pull;
}

// ---------- メール一覧 ----------
export function MailHome(p) {
  const { accounts, statuses, view, messages, loading, search, settings, unreadOnly, refreshing, act } = p;
  const listRef = useRef(null);
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState('');
  const pull = usePullToRefresh(listRef, act.refresh);
  const showLoader = useDelayed(loading, 300);
  useBack(() => { if (search.results || searching) { setSearching(false); setQ(''); p.onClearSearch(); return true; } return false; }, searching || !!search.results);
  useEffect(() => { if (listRef.current) listRef.current.scrollTop = 0; }, [view.tab, view.mailbox]);

  const accountsById = Object.fromEntries(accounts.map(a => [a.id, a]));
  const unseenOf = id => (statuses[id] && statuses[id].unseen) || 0;
  const total = accounts.reduce((n, a) => n + unseenOf(a.id), 0);
  const title = search.results ? `「${search.q}」の検索結果` : view.mailbox === INBOX ? '受信トレイ' : folderDisplay(view.mailbox);
  const unread = messages.filter(m => !m.seen).length;
  const bad = accounts.filter(a => statuses[a.id] && ['error', 'offline'].includes(statuses[a.id].state));
  const needPw = accounts.filter(a => statuses[a.id] && statuses[a.id].state === 'needs-password');

  const tabLong = tab => {
    const a = accountsById[tab];
    const label = tab === 'all' ? 'すべての受信トレイ' : `${(a && (a.label || a.email)) || ''} の受信トレイ`;
    p.setSheet({ title: label, items: [{ label: 'すべて既読にする', icon: <IconMail size={18} />, onClick: () => act.markAllRead(tab, INBOX, label) }] });
  };

  return (
    <div className="m-screen">
      {searching ? (
        <header className="m-header m-search-head">
          <button className="m-icon-btn" aria-label="検索を閉じる" onClick={() => { setSearching(false); setQ(''); p.onClearSearch(); }}><IconX size={22} /></button>
          <input className="m-search-input" autoFocus type="search" enterKeyHint="search" placeholder={`${view.tab === 'all' ? 'すべて' : (accountsById[view.tab] || {}).label || ''}の「${view.mailbox === INBOX ? '受信トレイ' : folderDisplay(view.mailbox)}」を検索`}
            value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.target.blur(); act.runSearch(q); } }} />
          <button className="m-icon-btn" aria-label="検索" onClick={() => act.runSearch(q)}><IconSearch size={21} /></button>
        </header>
      ) : (
        <MobileHeader mode="mail" theme={p.theme} onTheme={p.onTheme}>
          <button className="m-icon-btn" aria-label="検索" onClick={() => setSearching(true)}><IconSearch size={21} /></button>
          <button className={'m-receive' + (refreshing ? ' spinning' : '')} onClick={act.refresh} aria-label="強制受信"><IconRefresh size={19} />受信</button>
        </MobileHeader>
      )}

      <nav className="m-tabs" aria-label="アカウント">
        {[{ id: 'all', label: 'すべて', n: total }, ...accounts.map(a => ({ id: a.id, label: a.label || a.email, n: unseenOf(a.id), color: a.color }))].map(t => (
          <TabChip key={t.id} t={t} on={view.tab === t.id} onTap={() => p.onTab(t.id)} onLong={() => tabLong(t.id)} />
        ))}
      </nav>

      {needPw.length > 0 && (
        <div className="m-banner">
          <span><b>{needPw.map(a => a.label || a.email).join('・')}</b> のパスワードを入れると受信を始めます</span>
          <button className="btn-sticker" onClick={() => p.onFixPassword(needPw[0])}>入力する</button>
        </div>
      )}
      {bad.length > 0 && <div className="m-banner bad">{bad.map(a => a.label || a.email).join('・')} に接続できません。電波の良い場所で「受信」を押してください</div>}
      {p.update && p.update.state === 'available' && (
        <div className="m-banner">
          <span className="sticker" style={{ transform: 'rotate(-3deg)' }}>NEW</span>
          <span>v{p.update.version} が出ています</span>
          <button className="btn-sticker" onClick={p.onInstallUpdate}>ダウンロード</button>
        </div>
      )}

      <div className="m-folder-row">
        <button className="m-folder-btn" onClick={() => p.setDrawer(true)} aria-label="フォルダを開く">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
          <span className="m-folder-name">{title}</span>
          {!search.results && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>}
        </button>
        <div className="spacer" />
        {search.results
          ? <button className="m-chip-btn" onClick={() => { setSearching(false); setQ(''); p.onClearSearch(); }}>検索を閉じる</button>
          : <>
            <button className={'m-chip-btn m-star-chip' + (p.starOnly ? ' on' : '')} aria-pressed={!!p.starOnly} onClick={p.onToggleStar}><IconStar size={14} filled={p.starOnly} />お気に入り</button>
            <button className={'m-chip-btn' + (unreadOnly ? ' on' : '')} aria-pressed={unreadOnly} onClick={p.onToggleUnread}>{unread > 0 ? `未読 ${unread}` : '未読のみ'}</button>
          </>}
      </div>

      <div className="m-list" ref={listRef}>
        <div className="m-pull" style={{ height: pull, opacity: pull / 64 }}>
          <IconRefresh size={20} /><span>{pull >= 64 ? '離すと受信' : '引っぱって受信'}</span>
        </div>
        {showLoader && <div className="m-loading"><BulldogLoader small label={search.busy ? '探してもぐもぐ中…' : 'メールをもぐもぐ中…'} /></div>}
        {messages.length === 0 && !loading && (
          <div className="m-empty">{search.results ? '見つかりませんでした' : p.starOnly ? (<><span className="big">No stars.</span>お気に入りのメールはまだありません。☆ を押すと入ります</>) : (<><span className="big">Zero BS.</span>ここにメールはありません</>)}</div>
        )}
        {messages.length > 0 && (
          <div className="m-card">
            {messages.map(m => (
              <Row key={msgKey(m)} m={m} acc={accountsById[m.accountId]} showAcc={view.tab === 'all' && accounts.length > 1}
                showPreview={!!settings.showPreview} minute={p.minute} onOpen={p.onOpen} onLong={p.onMessageLong} onCopy={p.onCopy} onArchive={p.onArchive} onStar={p.onStar} />
            ))}
          </div>
        )}
        {messages.length > 0 && <div className="m-list-hint">横にスワイプでアーカイブ・長押しでメニュー</div>}
        <div style={{ height: 120 }} />
      </div>

      <button className="m-fab" onClick={() => act.compose()}><IconPen size={20} />書く</button>
    </div>
  );
}

function TabChip({ t, on, onTap, onLong }) {
  const lp = useLongPress(onLong, onTap);
  return (
    <button className={'m-tab' + (on ? ' on' : '')} aria-pressed={on} {...lp}>
      {t.color && <span className="m-tab-dot" style={{ background: t.color }} />}
      <span className="m-tab-label">{t.label}</span>
      {t.n > 0 && <span className="m-tab-n">{t.n > 99 ? '99+' : t.n}</span>}
    </button>
  );
}

// ---------- メールを読む ----------
export function MobileReader({ message, detail, error, account, settings, act, onBack, onMore, onMoveSheet, onSaveAttachment }) {
  const [allowImages, setAllowImages] = useState(false);
  const [copied, setCopied] = useState(false);
  const showLoader = useDelayed(!detail && !error, 300);
  useBack(() => { onBack(); return true; });
  useEffect(() => { setAllowImages(!!settings.loadRemoteImages); setCopied(false); }, [message.uid, settings.loadRemoteImages]);
  const d = detail;
  const hasRemote = d && d.html && REMOTE.test(d.html);
  const crumb = `${message.mailbox === INBOX ? '受信トレイ' : folderDisplay(message.mailbox)}${account ? ' · ' + (account.label || account.email) : ''}`;
  return (
    <div className="m-screen m-reader">
      <header className="m-reader-head">
        <button className="m-icon-btn" aria-label="戻る" onClick={onBack}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <span className="m-crumb">{crumb}</span>
        <button className={'m-icon-btn' + (message.flagged ? ' m-star-on' : '')} aria-pressed={!!message.flagged} aria-label={message.flagged ? 'お気に入りから外す' : 'お気に入りに追加'} onClick={() => act.toggleFlag(message)}><IconStar size={21} filled={message.flagged} /></button>
        <button className="m-icon-btn" aria-label="未読にする" onClick={() => { act.toggleSeen({ ...message, seen: true }); onBack(); }}><IconMail size={21} /></button>
        <button className="m-icon-btn" aria-label="その他の操作" onClick={onMore}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="12" cy="19" r="1.8" /></svg>
        </button>
      </header>

      <div className="m-reader-scroll">
        <div className="m-reader-top">
          <h1>{(d && d.subject) || message.subject || '(件名なし)'}</h1>
          <div className="m-sender">
            <span className="m-avatar">{initial(message.from)}</span>
            <div className="m-sender-meta">
              <b>{message.from.name || message.from.address}</b>
              <small>{message.from.name ? message.from.address : ''}{d ? ` → ${d.to.map(a => a.name || a.address).join(', ') || '(なし)'}` : ''}</small>
            </div>
            <span className="m-date">{formatFull(message.date).replace(/^\d{4}\//, '')}</span>
          </div>
        </div>

        {d && d.otp && (
          <div className="m-otp-banner">
            <span className="lbl">認証コード</span>
            <button className="m-otp-chip big" onClick={() => { act.copy(d.otp); setCopied(true); }}>{d.otp}</button>
            <span className="m-otp-done">{copied ? 'コピー済み' : 'タップでコピー'}</span>
          </div>
        )}

        {d && d.attachments.length > 0 && (
          <div className="m-atts">
            {d.attachments.map(a => (
              <button key={a.index} className="m-att" onClick={() => onSaveAttachment(a.index)}>
                <IconClip size={15} /><span>{a.filename}</span><small>{fmtSize(a.size)}</small>
              </button>
            ))}
          </div>
        )}

        {error && <div className="m-banner bad">{error}</div>}
        {!d && !error && showLoader && <div className="m-loading"><BulldogLoader small /></div>}
        {d && hasRemote && !allowImages && (
          <div className="img-banner m-img-banner">外部の画像は止めています（追跡防止）。<button onClick={() => setAllowImages(true)}>画像を表示</button></div>
        )}
        {d && <div className="mail-paper m-paper">{d.html ? <HtmlBody html={d.html} allowImages={allowImages} /> : <TextBody text={d.text} />}</div>}

        <button className="m-rule-btn" onClick={() => act.makeRule(message)}><IconFilter size={17} />この送信者の振り分けを作る</button>
        <div style={{ height: 24 }} />
      </div>

      <nav className="m-actions" aria-label="操作">
        <button onClick={() => act.archive(message)}><IconArchive size={22} />アーカイブ</button>
        <button onClick={() => act.trash(message)}><IconTrash size={22} />削除</button>
        <button onClick={onMoveSheet}><IconFolderLight size={22} />移動</button>
        <button onClick={() => d && act.reply(d, false)} disabled={!d}><IconReply size={22} />返信</button>
        <button onClick={() => d && act.forward(d)} disabled={!d}><IconForward size={22} />転送</button>
      </nav>
    </div>
  );
}

// ---------- フォルダ（左から出る） ----------
function flatten(nodes, depth = 0, out = []) {
  for (const n of nodes) { out.push({ ...n, depth }); flatten(n.children, depth + 1, out); }
  return out;
}

function DrawerRow({ icon, label, n, active, depth = 0, virtual, onTap, onLong }) {
  const lp = useLongPress(onLong || (() => {}), onTap);
  return (
    <button className={'m-drawer-row' + (active ? ' active' : '') + (virtual ? ' virtual' : '')} style={{ paddingLeft: 12 + depth * 22 }} {...(onLong ? lp : { onClick: onTap })}>
      <span className="m-drawer-icon">{icon}</span>
      <span className="m-drawer-label">{label}</span>
      {n > 0 && <span className="m-drawer-n">{n}</span>}
    </button>
  );
}

export function FolderDrawer({ open, onClose, view, accounts, mailboxes, rules, statuses, onSelect, onFolderLong, onAddFolder, onNewRule }) {
  useBack(() => { onClose(); return true; }, open);
  const isAll = view.tab === 'all';
  const mbs = isAll ? Object.values(mailboxes).flat() : (mailboxes[view.tab] || []);
  const ruleFolders = rules.filter(r => isAll || !r.accountIds || r.accountIds.length === 0 || r.accountIds.includes(view.tab)).map(r => r.folder);
  const tree = flatten(buildFolderTree(mbs, ruleFolders));
  const specials = isAll ? [] : SPECIAL_ORDER.map(use => mbs.find(m => m.specialUse === use)).filter(Boolean);
  const inboxUnseen = isAll ? accounts.reduce((n, a) => n + ((statuses[a.id] && statuses[a.id].unseen) || 0), 0) : ((statuses[view.tab] && statuses[view.tab].unseen) || 0);
  const acc = accounts.find(a => a.id === view.tab);
  const pick = path => { onSelect(path); onClose(); };
  const real = path => mbs.some(m => m.path === path);
  return (
    <div className={'m-drawer-overlay' + (open ? ' open' : '')} onClick={onClose} aria-hidden={!open}>
      <aside className="m-drawer" aria-label="フォルダ" onClick={e => e.stopPropagation()}>
        <div className="m-drawer-head">
          <span className="m-folders-sticker">FOLDERS</span>
          <span className="m-drawer-acc">{isAll ? 'すべてのアカウント' : (acc && (acc.label || acc.email))}</span>
        </div>
        <div className="m-drawer-body">
          <DrawerRow icon={<IconInbox size={21} />} label="受信トレイ" n={inboxUnseen} active={view.mailbox === INBOX} onTap={() => pick(INBOX)}
            onLong={() => onFolderLong({ path: INBOX, label: '受信トレイ', special: true })} />
          {specials.map(mb => {
            const Icon = SPECIAL_ICONS[mb.specialUse] || IconFolderLight;
            return <DrawerRow key={mb.path} icon={<Icon size={21} />} label={mailboxLabel(mb)} active={view.mailbox === mb.path} onTap={() => pick(mb.path)}
              onLong={() => onFolderLong({ path: mb.path, label: mailboxLabel(mb), special: true })} />;
          })}
          {tree.length > 0 && <div className="m-drawer-sep" />}
          {tree.map(n => (
            <DrawerRow key={n.key} depth={n.depth} virtual={!n.path}
              icon={n.children.length ? <IconBox size={21} /> : <IconFolderLight size={20} />}
              label={n.name} active={!!n.path && view.mailbox === n.path}
              onTap={() => n.path && pick(n.path)}
              onLong={n.path ? () => onFolderLong({ path: n.path, label: n.name, special: false, real: real(n.path), key: n.key }) : null} />
          ))}
          {tree.length > 0 && <div className="m-drawer-hint">長押しでメニュー</div>}
        </div>
        <div className="m-drawer-foot">
          <button className="m-drawer-add" onClick={onAddFolder}><IconPlus size={18} />フォルダを追加</button>
          <button className="m-drawer-add rule" onClick={onNewRule}><IconFilter size={17} />振り分けルールを作る</button>
        </div>
      </aside>
    </div>
  );
}

// ---------- アカウントがまだない ----------
export function MobileWelcome({ onAdd, onImport, onMode }) {
  return (
    <div className="m-screen m-welcome">
      <div className="m-logo big"><span className="m-logo-app">BullShit<b>Jobs</b></span><span className="m-logo-word">Bull<span className="hl">Shit</span>Mails</span></div>
      <p>PC版で書き出した設定ファイルを読み込むと、アカウントと振り分けルールをそのまま引き継げます。</p>
      <button className="btn-sticker m-big-btn" onClick={onImport}>PC版の設定ファイルを読み込む</button>
      <button className="btn m-big-btn" onClick={onAdd}>＋ アカウントを追加</button>
      <p className="m-welcome-alt">勤怠・案件だけ使う場合は、メールの設定はいりません。下の「勤怠」「案件」から始めてください。</p>
      <div className="m-welcome-links"><button className="linkish" onClick={() => onMode('timecards')}>勤怠を開く</button><button className="linkish" onClick={() => onMode('projects')}>案件を開く</button></div>
    </div>
  );
}

export { formatFull, fmtAddr };
