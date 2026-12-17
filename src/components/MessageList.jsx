import React, { memo, useEffect, useRef, useState } from 'react';
import { formatTime, msgKey, folderDisplay, sameMsg } from '../util.js';
import { IconClip, IconStar } from './Icons.jsx';
import BulldogLoader, { useDelayed } from './Loader.jsx';

function OtpCopy({ code, onCopy }) {
  const [done, setDone] = useState(false);
  return (
    <div className="otp-row" onClick={e => e.stopPropagation()}>
      <span className="otp-chip">{code}</span>
      <button className={'btn-copy' + (done ? ' done' : '')} onClick={() => { onCopy(code); setDone(true); setTimeout(() => setDone(false), 1600); }}>
        {done ? 'コピー済み' : 'コピー'}
      </button>
    </div>
  );
}

const isRecent = (iso, min) => Date.now() - new Date(iso).getTime() < min * 60 * 1000;

// 1行ずつ「中身が変わったときだけ」描き直す（5秒ごとの時計や接続状態の更新で数百行を描き直さない）
// minute は「◯分前」などの表示を1分ごとに更新するためだけに渡す
const MessageItem = memo(function MessageItem({ k, m, acc, showAcc, isSel, showPreview, onSelect, onCopy, onContext, onStar }) {
  const showOtp = m.otp && isRecent(m.date, 60 * 24);
  return (
    <div
      data-key={k} role="option" aria-selected={isSel} tabIndex={-1}
      className={'item' + (m.seen ? '' : ' unread') + (isSel ? ' selected' : '')}
      onClick={() => onSelect(m)}
      onContextMenu={e => onContext(e, m)}
    >
      <div className="row">
        <span className="who">
          {!m.seen && <span className="unread-dot" />}
          <span className="name">{m.from.name || m.from.address || '(差出人なし)'}</span>
        </span>
        <span className={'time' + (isRecent(m.date, 2) ? ' now' : '')}>
          {showAcc && acc && <span className="acc-tag" style={{ color: acc.color }} title={acc.email}>{acc.label || acc.email}</span>}
          {formatTime(m.date)}
        </span>
      </div>
      <div className="row">
        <span className="subj">{m.subject}</span>
        {m.hasAttachments && <span className="clip" aria-label="添付あり"><IconClip size={14} /></span>}
        {onStar && <button className={'row-star' + (m.flagged ? ' on' : '')} aria-pressed={!!m.flagged} aria-label={m.flagged ? 'お気に入りから外す' : 'お気に入りに追加'}
          title={m.flagged ? 'お気に入りから外す' : 'お気に入りに追加'} onClick={e => { e.stopPropagation(); onStar(m); }}><IconStar size={15} filled={m.flagged} /></button>}
      </div>
      {showOtp
        ? <OtpCopy code={m.otp} onCopy={onCopy} />
        : showPreview && m.preview && <div className="prev">{m.preview}</div>}
    </div>
  );
}, (a, b) => sameMsg(a.m, b.m) && a.acc === b.acc && a.showAcc === b.showAcc && a.isSel === b.isSel && a.showPreview === b.showPreview
  && a.minute === b.minute && a.onSelect === b.onSelect && a.onCopy === b.onCopy && a.onContext === b.onContext && a.onStar === b.onStar);

export default function MessageList({ width, view, messages, loading, search, accountsById, selected, unreadOnly, starOnly, showPreview, minute, onToggleUnread, onToggleStar, onStar, onSelect, onCopy, onContext, onClearSearch }) {
  const ref = useRef(null);
  const selKey = selected && msgKey(selected);
  useEffect(() => {
    if (!selKey || !ref.current) return;
    const el = ref.current.querySelector(`[data-key="${CSS.escape(selKey)}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [selKey]);

  const unreadCount = messages.filter(m => !m.seen).length;
  const showLoader = useDelayed(loading, 300);
  const title = search.results ? `「${search.q}」の検索結果` : view.mailbox === 'INBOX' ? '受信トレイ' : folderDisplay(view.mailbox);
  const starBtn = onToggleStar && (
    <button className={'toggle-link star-toggle' + (starOnly ? ' on' : '')} onClick={onToggleStar} aria-pressed={!!starOnly} title="お気に入りだけ表示">
      <IconStar size={13} filled={starOnly} />お気に入り
    </button>
  );

  return (
    <section className="card list" aria-label="メール一覧" style={{ width }}>
      <div className="list-head">
        <h2>{title}{!search.results && unreadCount > 0 && <span className="unread-count">未読 {unreadCount}</span>}</h2>
        <span className="list-toggles">
          {starBtn}
          {search.results
            ? <button className="toggle-link" onClick={onClearSearch}>検索を閉じる</button>
            : <button className={'toggle-link' + (unreadOnly ? ' on' : '')} onClick={onToggleUnread} aria-pressed={unreadOnly}>未読のみ</button>}
        </span>
      </div>
      <div className="list-body" ref={ref} role="listbox" aria-label={title}>
        {showLoader && <div className="list-loading"><BulldogLoader label={search.busy ? '探してもぐもぐ中…' : 'メールをもぐもぐ中…'} /></div>}
        {messages.length === 0 && !loading && (
          <div className="empty">
            {search.results ? '見つかりませんでした' : starOnly ? (<><span className="big">No stars.</span>お気に入りのメールはまだありません<br /><small>☆ を押すとお気に入りに入ります（Gmail のスターと同じです）</small></>) : (<><span className="big">Zero BS.</span>ここにメールはありません</>)}
          </div>
        )}
        {messages.map(m => {
          const key = msgKey(m);
          return (
            <MessageItem key={key} k={key} m={m} acc={accountsById[m.accountId]} showAcc={view.tab === 'all'} isSel={key === selKey}
              showPreview={showPreview} minute={minute} onSelect={onSelect} onCopy={onCopy} onContext={onContext} onStar={onStar} />
          );
        })}
      </div>
    </section>
  );
}
