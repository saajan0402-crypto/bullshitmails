import React, { useLayoutEffect, useRef, useState } from 'react';
import { IconFilter, IconArchive, IconTrash, IconMail, IconFolder, IconStar } from './Icons.jsx';
import { mailboxLabel } from '../util.js';

export default function ContextMenu({ x, y, message, folders, onClose, onRule, onSeen, onStar, onArchive, onTrash, onMove }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const [showFolders, setShowFolders] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.min(x, window.innerWidth - r.width - 12), top: Math.min(y, window.innerHeight - r.height - 12) });
  }, [x, y, showFolders]);
  const run = fn => () => { onClose(); fn(); };
  return (
    <div className="ctx" ref={ref} style={pos} role="menu" onClick={e => e.stopPropagation()}>
      <button role="menuitem" onClick={run(onRule)}><IconFilter size={15} />このメールの振り分けルールを作る</button>
      <hr />
      <button role="menuitem" onClick={run(onSeen)}><IconMail size={15} />{message.seen ? '未読にする' : '既読にする'}</button>
      {onStar && <button role="menuitem" onClick={run(onStar)}><IconStar size={15} filled={message.flagged} />{message.flagged ? 'お気に入りから外す' : 'お気に入りに追加'}</button>}
      <button role="menuitem" onClick={run(onArchive)}><IconArchive size={15} />アーカイブ</button>
      <button role="menuitem" onClick={() => setShowFolders(s => !s)}><IconFolder size={15} />フォルダへ移動…</button>
      {showFolders && (
        <div style={{ maxHeight: 220, overflowY: 'auto', paddingLeft: 10 }}>
          {folders.map(f => <button key={f.path} role="menuitem" onClick={run(() => onMove(f.path))}>{mailboxLabel(f)}</button>)}
        </div>
      )}
      <hr />
      <button role="menuitem" onClick={run(onTrash)} style={{ color: 'var(--danger)' }}><IconTrash size={15} />削除（ゴミ箱へ）</button>
    </div>
  );
}
