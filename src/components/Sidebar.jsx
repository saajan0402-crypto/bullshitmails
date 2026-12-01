import React from 'react';
import { mailboxLabel, folderColor, folderDisplay, SPECIAL_ORDER } from '../util.js';
import { IconPen } from './Icons.jsx';

export default function Sidebar({ view, accounts, mailboxes, rules, statuses, onSelect, onCompose, onNewRule }) {
  const isAll = view.tab === 'all';
  const mbs = isAll
    ? Object.values(mailboxes).flat()
    : (mailboxes[view.tab] || []);

  // 振り分け先として使っているフォルダ
  const ruleFolders = [...new Set(rules.filter(r => isAll || !r.accountIds || r.accountIds.length === 0 || r.accountIds.includes(view.tab)).map(r => r.folder))];
  const userFolders = [...new Set(mbs.filter(m => !m.specialUse && m.path !== 'INBOX' && !/^\[Gmail\]$/.test(m.path)).map(m => m.path))]
    .filter(p => !ruleFolders.includes(p))
    .sort((a, b) => a.localeCompare(b, 'ja'));

  const specials = isAll ? [] : SPECIAL_ORDER.map(use => mbs.find(m => m.specialUse === use)).filter(Boolean);
  const inboxUnseen = isAll
    ? accounts.reduce((n, a) => n + ((statuses[a.id] && statuses[a.id].unseen) || 0), 0)
    : ((statuses[view.tab] && statuses[view.tab].unseen) || 0);

  const Item = ({ path, label, n, color }) => (
    <button className={'nav-item' + (view.mailbox === path ? ' active' : '')} onClick={() => onSelect(path)} aria-current={view.mailbox === path}>
      {color && <span className="sq" style={{ background: color }} />}
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      {n > 0 && <span className="n">{n}</span>}
    </button>
  );

  return (
    <aside className="sidebar" aria-label="フォルダ">
      <button className="btn-primary" onClick={onCompose} style={{ alignSelf: 'stretch', justifyContent: 'center' }}><IconPen size={16} />新規メール</button>

      <div className="nav-group">
        <Item path="INBOX" label={isAll ? '受信トレイ（すべて）' : '受信トレイ'} n={inboxUnseen} />
        {specials.map(m => <Item key={m.path} path={m.path} label={mailboxLabel(m)} />)}
      </div>

      <div className="nav-group">
        <div className="nav-label"><span className="tag-sticker">AUTO SORT</span>自動振り分け</div>
        {ruleFolders.map(f => <Item key={f} path={f} label={folderDisplay(f)} color={folderColor(f)} />)}
        <button className="nav-add" onClick={onNewRule}>＋ 振り分けルール</button>
      </div>

      {userFolders.length > 0 && (
        <div className="nav-group">
          <div className="nav-label">フォルダ</div>
          {userFolders.map(f => <Item key={f} path={f} label={folderDisplay(f)} />)}
        </div>
      )}
    </aside>
  );
}
