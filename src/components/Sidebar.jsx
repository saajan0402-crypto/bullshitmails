import React, { useEffect, useState } from 'react';
import { mailboxLabel, folderColor, SPECIAL_ORDER, buildFolderTree } from '../util.js';
import { IconPen, IconBox, IconFolderLight, IconChevron, IconInbox, IconStar, IconSend, IconDraft, IconTrash, IconArchive, IconBan } from './Icons.jsx';

const SPECIAL_ICONS = { '\\Flagged': IconStar, '\\Sent': IconSend, '\\Drafts': IconDraft, '\\Archive': IconArchive, '\\Junk': IconBan, '\\Trash': IconTrash };

function loadCollapsed() {
  try { return new Set(JSON.parse(localStorage.getItem('bsm.collapsed') || '[]')); } catch (e) { return new Set(); }
}

export default function Sidebar({ width, view, accounts, mailboxes, rules, statuses, onSelect, onCompose, onNewRule, onFolderContext }) {
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  useEffect(() => { try { localStorage.setItem('bsm.collapsed', JSON.stringify([...collapsed])); } catch (e) { /* noop */ } }, [collapsed]);
  const toggle = key => setCollapsed(s => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n; });

  const isAll = view.tab === 'all';
  const mbs = isAll ? Object.values(mailboxes).flat() : (mailboxes[view.tab] || []);
  const ruleFolders = new Set(rules.filter(r => isAll || !r.accountIds || r.accountIds.length === 0 || r.accountIds.includes(view.tab)).map(r => r.folder));
  const tree = buildFolderTree(mbs, [...ruleFolders]);

  const specials = isAll ? [] : SPECIAL_ORDER.map(use => mbs.find(m => m.specialUse === use)).filter(Boolean);
  const inboxUnseen = isAll
    ? accounts.reduce((n, a) => n + ((statuses[a.id] && statuses[a.id].unseen) || 0), 0)
    : ((statuses[view.tab] && statuses[view.tab].unseen) || 0);

  const Row = ({ path, label, n, icon, depth = 0, caret, isOpen, onCaret, auto, deletable }) => {
    const active = path && view.mailbox === path;
    return (
      <div className={'tree-row' + (active ? ' active' : '') + (path ? '' : ' virtual')} style={{ paddingLeft: 6 + depth * 18 }}
        onContextMenu={path ? e => onFolderContext(e, { path, label, deletable: !!deletable }) : undefined}>
        {caret
          ? <button className="caret" aria-label={isOpen ? `${label} を閉じる` : `${label} を開く`} aria-expanded={isOpen} onClick={onCaret}><IconChevron open={isOpen} /></button>
          : <span className="caret-space" />}
        <button className="tree-item" onClick={() => (path ? onSelect(path) : onCaret && onCaret())} aria-current={active || undefined} title={label}>
          <span className="tree-icon">{icon}</span>
          <span className="tree-label">{label}</span>
          {auto && <span className="auto-tag" style={{ '--c': folderColor(path) }} title="振り分けルールの移動先">AUTO</span>}
          {n > 0 && <span className="n">{n}</span>}
        </button>
      </div>
    );
  };

  const renderNode = (node, depth) => {
    const hasKids = node.children.length > 0;
    const open = !collapsed.has(node.key);
    return (
      <React.Fragment key={node.key}>
        <Row
          path={node.path} label={node.name} depth={depth}
          icon={hasKids ? <IconBox /> : depth === 0 ? <IconFolderLight /> : <IconFolderLight size={16} />}
          caret={hasKids} isOpen={open} onCaret={() => toggle(node.key)}
          auto={node.path && ruleFolders.has(node.path)}
          deletable={!!node.path && !hasKids && mbs.some(m => m.path === node.path)}
        />
        {hasKids && open && node.children.map(c => renderNode(c, depth + 1))}
      </React.Fragment>
    );
  };

  return (
    <aside className="sidebar" aria-label="フォルダ" style={{ width }}>
      <button className="btn-primary" onClick={onCompose} style={{ alignSelf: 'stretch', justifyContent: 'center' }}><IconPen size={16} />新規メール</button>

      <nav className="tree" aria-label="基本フォルダ">
        <Row path="INBOX" label={isAll ? '受信トレイ（すべて）' : '受信トレイ'} n={inboxUnseen} icon={<IconInbox size={17} />} />
        {specials.map(m => {
          const I = SPECIAL_ICONS[m.specialUse] || IconInbox;
          return <Row key={m.path} path={m.path} label={mailboxLabel(m)} icon={<I size={17} />} />;
        })}
      </nav>

      <nav className="tree" aria-label="フォルダ">
        <div className="nav-label"><span className="tag-sticker">FOLDERS</span>フォルダ</div>
        {tree.length === 0 && <div className="tree-empty">まだフォルダはありません</div>}
        {tree.map(n => renderNode(n, 0))}
        <button className="nav-add" onClick={onNewRule}>＋ 振り分けルール</button>
      </nav>
    </aside>
  );
}
