import React, { useEffect, useState } from 'react';
import { mailboxLabel, SPECIAL_ORDER, buildFolderTree } from '../util.js';
import { IconPen, IconBox, IconFolderLight, IconChevron, IconInbox, IconStar, IconSend, IconDraft, IconTrash, IconArchive, IconBan } from './Icons.jsx';

const SPECIAL_ICONS = { '\\Flagged': IconStar, '\\Sent': IconSend, '\\Drafts': IconDraft, '\\Archive': IconArchive, '\\Junk': IconBan, '\\Trash': IconTrash };

function loadCollapsed() {
  try { return new Set(JSON.parse(localStorage.getItem('bsm.collapsed') || '[]')); } catch (e) { return new Set(); }
}

function Row({ path, label, n, icon, depth = 0, caret, isOpen, onCaret, deletable, dnd, activePath, dragKey, overKey, onFolderContext, onSelect }) {
  const active = path && activePath === path;
  const cls = 'tree-row' + (active ? ' active' : '') + (path ? '' : ' virtual')
    + (dnd && dragKey === dnd.key ? ' dragging' : '') + (dnd && overKey === dnd.key ? ' drop-target' : '');
  return (
    <div className={cls} style={{ paddingLeft: 6 + depth * 18 }}
      onContextMenu={path ? e => onFolderContext(e, { path, label, deletable: !!deletable }) : undefined}
      {...(dnd ? dnd.handlers : {})}>
      {caret
        ? <button className="caret" aria-label={isOpen ? `${label} を閉じる` : `${label} を開く`} aria-expanded={isOpen} onClick={onCaret}><IconChevron open={isOpen} /></button>
        : <span className="caret-space" />}
      <button className="tree-item" onClick={() => (path ? onSelect(path) : onCaret && onCaret())} aria-current={active || undefined} title={label}>
        <span className="tree-icon">{icon}</span>
        <span className="tree-label">{label}</span>
        {n > 0 && <span className="n">{n}</span>}
      </button>
    </div>
  );
}

export default function Sidebar({ width, view, accounts, mailboxes, rules, statuses, onSelect, onCompose, onNewRule, onFolderContext, onMoveFolder }) {
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  useEffect(() => { try { localStorage.setItem('bsm.collapsed', JSON.stringify([...collapsed])); } catch (e) { /* noop */ } }, [collapsed]);
  const toggle = key => setCollapsed(s => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n; });
  const [drag, setDrag] = useState(null);   // { path, key }
  const [over, setOver] = useState(null);   // 'root' | key

  const isAll = view.tab === 'all';
  const mbs = isAll ? Object.values(mailboxes).flat() : (mailboxes[view.tab] || []);
  const ruleFolders = new Set(rules.filter(r => isAll || !r.accountIds || r.accountIds.length === 0 || r.accountIds.includes(view.tab)).map(r => r.folder));
  const tree = buildFolderTree(mbs, [...ruleFolders]);

  const specials = isAll ? [] : SPECIAL_ORDER.map(use => mbs.find(m => m.specialUse === use)).filter(Boolean);
  const inboxUnseen = isAll
    ? accounts.reduce((n, a) => n + ((statuses[a.id] && statuses[a.id].unseen) || 0), 0)
    : ((statuses[view.tab] && statuses[view.tab].unseen) || 0);

  const rowCtx = { activePath: view.mailbox, dragKey: drag && drag.key, overKey: over, onFolderContext, onSelect };

  const parentKey = key => (key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : '');
  const canDropOn = node => drag && node.path && mbs.some(m => m.path === node.path)
    && node.key !== drag.key && !node.key.startsWith(drag.key + '/') && parentKey(drag.key) !== node.key;
  const endDrag = () => { setDrag(null); setOver(null); };

  const dndFor = node => {
    const movable = !!node.path && mbs.some(m => m.path === node.path);
    return {
      key: node.key,
      handlers: {
        draggable: movable,
        onDragStart: movable ? e => {
          e.dataTransfer.setData('text/plain', node.path);
          e.dataTransfer.effectAllowed = 'move';
          setDrag({ path: node.path, key: node.key });
        } : undefined,
        onDragEnd: endDrag,
        onDragOver: e => { if (canDropOn(node)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== node.key) setOver(node.key); } },
        onDragLeave: e => { if (over === node.key && !e.currentTarget.contains(e.relatedTarget)) setOver(null); },
        onDrop: e => {
          if (!canDropOn(node)) return;
          e.preventDefault();
          const from = drag.path;
          endDrag();
          const leaf = drag.key.split('/').pop();
          setCollapsed(s => { const n = new Set(s); n.delete(node.key); return n; });
          onMoveFolder(from, node.path, node.children.some(ch => ch.name === leaf));
        }
      }
    };
  };

  const renderNode = (node, depth) => {
    const hasKids = node.children.length > 0;
    const open = !collapsed.has(node.key);
    return (
      <React.Fragment key={node.key}>
        <Row {...rowCtx}
          path={node.path} label={node.name} depth={depth}
          icon={hasKids ? <IconBox /> : depth === 0 ? <IconFolderLight /> : <IconFolderLight size={16} />}
          caret={hasKids} isOpen={open} onCaret={() => toggle(node.key)}
          deletable={!!node.path && !hasKids && mbs.some(m => m.path === node.path)}
          dnd={dndFor(node)}
        />
        {hasKids && open && node.children.map(c => renderNode(c, depth + 1))}
      </React.Fragment>
    );
  };

  return (
    <aside className="sidebar" aria-label="フォルダ" style={{ width }}>
      <button className="btn-primary" onClick={onCompose} style={{ alignSelf: 'stretch', justifyContent: 'center' }}><IconPen size={16} />新規メール</button>

      <nav className="tree" aria-label="基本フォルダ">
        <Row {...rowCtx} path="INBOX" label={isAll ? '受信トレイ（すべて）' : '受信トレイ'} n={inboxUnseen} icon={<IconInbox size={17} />} />
        {specials.map(m => {
          const I = SPECIAL_ICONS[m.specialUse] || IconInbox;
          return <Row {...rowCtx} key={m.path} path={m.path} label={mailboxLabel(m)} icon={<I size={17} />} />;
        })}
      </nav>

      <nav className="tree" aria-label="フォルダ">
        <div className="nav-label"><span className="tag-sticker">FOLDERS</span>フォルダ</div>
        {tree.length === 0 && <div className="tree-empty">まだフォルダはありません</div>}
        {tree.map(n => renderNode(n, 0))}
        {drag && parentKey(drag.key) !== '' && (
          <div className={'drop-root' + (over === 'root' ? ' drop-target' : '')}
            onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver('root'); }}
            onDragLeave={() => over === 'root' && setOver(null)}
            onDrop={e => { e.preventDefault(); const from = drag.path; const leaf = drag.key.split('/').pop(); endDrag(); onMoveFolder(from, null, tree.some(n => n.name === leaf)); }}>
            ここにドロップで一番上の階層へ
          </div>
        )}
        {!drag && tree.length > 1 && <div className="tree-hint">フォルダはドラッグで別のフォルダの中へ移動できます</div>}
        <button className="nav-add" onClick={onNewRule}>＋ 振り分けルール</button>
      </nav>
    </aside>
  );
}
