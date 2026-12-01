import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import TopBar from './components/TopBar.jsx';
import Sidebar from './components/Sidebar.jsx';
import MessageList from './components/MessageList.jsx';
import Reader from './components/Reader.jsx';
import RuleDialog from './components/RuleDialog.jsx';
import Compose from './components/Compose.jsx';
import Settings from './components/Settings.jsx';
import AccountDialog from './components/AccountDialog.jsx';
import ContextMenu from './components/ContextMenu.jsx';
import Splitter from './components/Splitter.jsx';
import Menu from './components/Menu.jsx';
import FolderDialog from './components/FolderDialog.jsx';
import CalendarView from './components/CalendarView.jsx';
import { IconMail, IconTrash } from './components/Icons.jsx';
import { msgKey, stripRe, fmtAddr, formatFull, folderDisplay } from './util.js';

const api = window.bsm;
const INBOX = 'INBOX';
const byDate = (a, b) => new Date(b.date) - new Date(a.date);
const DEFAULT_WIDTHS = { side: 230, list: 400 };
const READER_MIN = 380;

function loadWidths() {
  try { return { ...DEFAULT_WIDTHS, ...JSON.parse(localStorage.getItem('bsm.widths') || '{}') }; } catch (e) { return DEFAULT_WIDTHS; }
}

function useWindowWidth() {
  const [w, setW] = useState(window.innerWidth);
  useEffect(() => { const f = () => setW(window.innerWidth); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  return w;
}

export default function App() {
  const [boot, setBoot] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [rules, setRules] = useState([]);
  const [settings, setSettings] = useState({});
  const [statuses, setStatuses] = useState({});
  const [mailboxes, setMailboxes] = useState({});
  const [view, setView] = useState({ tab: 'all', mailbox: INBOX });
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [search, setSearch] = useState({ q: '', results: null, busy: false });
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [ruleDialog, setRuleDialog] = useState(null);
  const [compose, setCompose] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(null);
  const [accountDialog, setAccountDialog] = useState(null);
  const [ctx, setCtx] = useState(null);
  const [menu, setMenu] = useState(null);
  const [folderDialog, setFolderDialog] = useState(null);
  const [toast, setToast] = useState(null);
  const [, setTick] = useState(0);
  const [widths, setWidths] = useState(loadWidths);
  const [update, setUpdate] = useState({ state: 'idle' });
  const [mode, setMode] = useState(() => { try { return localStorage.getItem('bsm.mode') || 'mail'; } catch (e) { return 'mail'; } });
  useEffect(() => { try { localStorage.setItem('bsm.mode', mode); } catch (e) { /* noop */ } }, [mode]);
  const [gcalStatus, setGcalStatus] = useState({ configured: false, connected: false, hidden: [] });
  const [sysDark, setSysDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const f = () => setSysDark(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  const themeKey = mode === 'calendar' ? 'themeCalendar' : 'themeMail';
  const theme = settings[themeKey] || settings.theme || 'system';
  const effectiveTheme = theme === 'system' ? (sysDark ? 'dark' : 'light') : theme;
  useEffect(() => { document.documentElement.dataset.theme = effectiveTheme; }, [effectiveTheme]);
  useEffect(() => { document.title = mode === 'calendar' ? 'BullShitCalendars' : 'BullShitMails'; }, [mode]);
  const winW = useWindowWidth();
  useEffect(() => { try { localStorage.setItem('bsm.widths', JSON.stringify(widths)); } catch (e) { /* noop */ } }, [widths]);

  const viewRef = useRef(view);
  viewRef.current = view;
  const allLists = useRef({});
  const toastTimer = useRef(null);

  const showToast = useCallback((content, ms = 3200) => {
    clearTimeout(toastTimer.current);
    setToast(content);
    toastTimer.current = setTimeout(() => setToast(null), ms);
  }, []);

  // ---------- 起動 ----------
  useEffect(() => {
    api.init().then(d => {
      setBoot(d);
      setAccounts(d.accounts);
      setRules(d.rules);
      setSettings(d.settings);
      setStatuses(Object.fromEntries(d.statuses.map(s => [s.accountId, s])));
      if (d.accounts.length === 0) setAccountDialog({});
    });
    api.updateState().then(setUpdate).catch(() => {});
    api.gcal.status().then(setGcalStatus).catch(() => {});
    const t = setInterval(() => setTick(x => x + 1), 5000);
    return () => clearInterval(t);
  }, []);

  // ---------- メイン側からのイベント ----------
  useEffect(() => {
    const offs = [
      api.on('status', s => setStatuses(prev => ({ ...prev, [s.accountId]: s }))),
      api.on('mailboxes', ({ accountId, mailboxes: mbs }) => setMailboxes(prev => ({ ...prev, [accountId]: mbs }))),
      api.on('mailbox', ({ accountId, mailbox, messages: list }) => {
        const v = viewRef.current;
        if (v.mailbox !== mailbox) return;
        if (v.tab === accountId) setMessages(list);
        else if (v.tab === 'all') {
          allLists.current[accountId] = list;
          setMessages(Object.values(allLists.current).flat().sort(byDate));
        }
      }),
      api.on('update', setUpdate),
      api.on('gcal-status', setGcalStatus),
      api.on('otp-copied', ({ code }) => showToast(<span>認証コード <b>{code}</b> をコピーしました</span>)),
      api.on('open-message', m => {
        const mailbox = m.mailbox || INBOX;
        setView(v => (v.tab === 'all' && mailbox === INBOX ? v : { tab: m.accountId, mailbox }));
        setSelected(m);
      })
    ];
    return () => offs.forEach(f => f());
  }, [showToast]);

  // ---------- フォルダ一覧 ----------
  useEffect(() => {
    accounts.forEach(a => {
      if (mailboxes[a.id]) return;
      api.mailboxes(a.id).then(mbs => setMailboxes(prev => ({ ...prev, [a.id]: mbs }))).catch(() => {});
    });
  }, [accounts, statuses]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- 一覧の読み込み ----------
  const loadView = useCallback(async (v, opts = {}) => {
    setLoading(true);
    try {
      if (v.tab === 'all') {
        allLists.current = {};
        if (v.mailbox === INBOX && !opts.fresh) {
          const list = await api.unified();
          list.forEach(m => { (allLists.current[m.accountId] = allLists.current[m.accountId] || []).push(m); });
          if (viewRef.current === v) setMessages(list);
        }
        const targets = accounts.filter(a => v.mailbox === INBOX || (mailboxes[a.id] || []).some(mb => mb.path === v.mailbox));
        await Promise.all(targets.map(async a => {
          try {
            const list = await api.list(a.id, v.mailbox, opts);
            allLists.current[a.id] = list;
          } catch (e) { /* そのアカウントはスキップ */ }
        }));
        if (viewRef.current === v) setMessages(Object.values(allLists.current).flat().sort(byDate));
      } else {
        const list = await api.list(v.tab, v.mailbox, opts);
        if (viewRef.current === v) setMessages(list);
      }
    } catch (e) {
      if (viewRef.current === v) { setMessages([]); showToast(`読み込めませんでした：${e.message}`); }
    } finally {
      if (viewRef.current === v) setLoading(false);
    }
  }, [accounts, mailboxes, showToast]);

  useEffect(() => {
    if (!boot) return;
    setSearch({ q: '', results: null, busy: false });
    setMessages([]);
    loadView(view);
  }, [view, boot, accounts.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- 選択と本文 ----------
  useEffect(() => {
    if (!selected) { setDetail(null); return; }
    let alive = true;
    setDetail(null);
    setDetailError(null);
    api.get(selected.accountId, selected.mailbox, selected.uid)
      .then(d => { if (alive) setDetail(d); })
      .catch(e => { if (alive) setDetailError(e.message); });
    if (!selected.seen) {
      setMessages(list => list.map(m => (msgKey(m) === msgKey(selected) ? { ...m, seen: true } : m)));
    }
    // 次・前のメールも先読み
    const idx = shown.findIndex(m => msgKey(m) === msgKey(selected));
    [shown[idx + 1], shown[idx + 2], shown[idx - 1]].filter(Boolean).forEach(m => api.prefetch(m.accountId, m.mailbox, [m.uid]).catch(() => {}));
    return () => { alive = false; };
  }, [selected && msgKey(selected)]); // eslint-disable-line react-hooks/exhaustive-deps

  // 一覧の上のほうのメールを裏で先読み（クリックしたら即表示）
  useEffect(() => {
    if (search.results || messages.length === 0) return;
    const t = setTimeout(() => {
      const per = {};
      for (const m of messages.slice(0, 40)) {
        const k = m.accountId + '|' + m.mailbox;
        (per[k] = per[k] || []).length < 12 && per[k].push(m.uid);
      }
      Object.entries(per).forEach(([k, uids]) => { const [a, mb] = k.split('|'); api.prefetch(a, mb, uids).catch(() => {}); });
    }, 600);
    return () => clearTimeout(t);
  }, [messages, search.results]);

  const shown = useMemo(() => {
    const base = search.results || messages;
    return unreadOnly ? base.filter(m => !m.seen || (selected && msgKey(m) === msgKey(selected))) : base;
  }, [messages, search.results, unreadOnly, selected]);

  const removeFromList = useCallback(m => {
    const key = msgKey(m);
    const idx = shown.findIndex(x => msgKey(x) === key);
    const next = shown[idx + 1] || shown[idx - 1] || null;
    setMessages(list => list.filter(x => msgKey(x) !== key));
    setSearch(s => (s.results ? { ...s, results: s.results.filter(x => msgKey(x) !== key) } : s));
    if (selected && msgKey(selected) === key) setSelected(next);
  }, [shown, selected]);

  // ---------- 操作 ----------
  const actRef = useRef(null);
  const act = actRef.current = useMemo(() => ({
    async refresh() {
      setRefreshing(true);
      try {
        await api.refreshAll();
        if (viewRef.current.mailbox !== INBOX) await loadView(viewRef.current, { fresh: true });
      } finally { setRefreshing(false); }
    },
    async archive(m) { removeFromList(m); try { await api.archive(m.accountId, m.mailbox, m.uid); showToast('アーカイブしました'); } catch (e) { showToast(`失敗：${e.message}`); loadView(viewRef.current); } },
    async trash(m) { removeFromList(m); try { await api.trash(m.accountId, m.mailbox, m.uid); showToast('ゴミ箱に移動しました'); } catch (e) { showToast(`失敗：${e.message}`); loadView(viewRef.current); } },
    async move(m, dest) { removeFromList(m); try { await api.move(m.accountId, m.mailbox, m.uid, dest); showToast(`「${folderDisplay(dest)}」に移動しました`); } catch (e) { showToast(`失敗：${e.message}`); loadView(viewRef.current); } },
    async toggleSeen(m) {
      const seen = !m.seen;
      setMessages(list => list.map(x => (msgKey(x) === msgKey(m) ? { ...x, seen } : x)));
      try { await api.setSeen(m.accountId, m.mailbox, m.uid, seen); } catch (e) { showToast(`失敗：${e.message}`); }
    },
    async markAllRead(accountId, mailbox, label) {
      setMessages(list => list.map(m => ((accountId === 'all' || m.accountId === accountId) && m.mailbox === mailbox ? { ...m, seen: true } : m)));
      try {
        const n = await api.markAllRead(accountId, mailbox);
        showToast(n ? `${label} の ${n} 件を既読にしました` : `${label} に未読はありません`);
      } catch (e) { showToast(`失敗：${e.message}`); loadView(viewRef.current); }
    },
    folderMenu(e, { accountId, path, label, deletable }) {
      e.preventDefault(); e.stopPropagation();
      const items = [{ label: 'すべて既読にする', icon: <IconMail size={15} />, onClick: () => actRef.current.markAllRead(accountId, path, label) }];
      if (deletable) items.push('sep', { label: 'フォルダを削除…', icon: <IconTrash size={15} />, danger: true, onClick: () => setFolderDialog({ accountId, folder: path }) });
      setMenu({ x: e.clientX, y: e.clientY, title: label, items });
    },
    tabMenu(e, tab) {
      e.preventDefault(); e.stopPropagation(); setCtx(null);
      const a = accounts.find(x => x.id === tab);
      const label = tab === 'all' ? 'すべての受信トレイ' : `${(a && (a.label || a.email)) || ''} の受信トレイ`;
      setMenu({ x: e.clientX, y: e.clientY, title: label, items: [{ label: 'すべて既読にする', icon: <IconMail size={15} />, onClick: () => actRef.current.markAllRead(tab, INBOX, label) }] });
    },
    async moveFolder(path, parent, clash) {
      if (clash) {
        const leaf = folderDisplay(path).split(/[/.]/).pop();
        const where = parent ? `「${folderDisplay(parent)}」の中` : '一番上の階層';
        if (!window.confirm(`${where}にはすでに「${leaf}」があります。\n\n2つのフォルダを統合しますか？\n・メールと中のフォルダは、すでにある「${leaf}」にまとめます\n・振り分けルールの移動先もまとめます\n・ドラッグした方のフォルダは削除されます（メールは消えません）`)) return;
      }
      try {
        const res = await api.moveFolder(view.tab, path, parent);
        setRules(res.rules);
        await Promise.all(accounts.map(a => api.mailboxes(a.id).then(mbs => setMailboxes(p => ({ ...p, [a.id]: mbs }))).catch(() => {})));
        if (res.from && viewRef.current.mailbox === res.from) setView(v => ({ ...v, mailbox: res.to }));
        const leaf = folderDisplay(path).split(/[/.]/).pop();
        const where = parent ? `「${folderDisplay(parent)}」の中` : '一番上の階層';
        showToast(res.merged
          ? `${where}の「${leaf}」に統合しました（メール ${res.count} 件・ルールもまとめました）`
          : `「${leaf}」を${where}へ移動しました`);
      } catch (e) { showToast(`移動できませんでした：${e.message}`); }
    },
    async copy(text) { await api.copy(String(text).replace(/\s/g, '')); showToast(<span>認証コード <b>{text}</b> をコピーしました</span>); },
    makeRule(m) { setRuleDialog({ seed: m }); },
    editRule(rule) { setRuleDialog({ rule }); },
    compose(accountId) { setCompose({ accountId: accountId || (view.tab !== 'all' ? view.tab : accounts[0] && accounts[0].id), to: '', cc: '', subject: '', text: '' }); },
    reply(d, all) {
      const me = (accounts.find(a => a.id === d.accountId) || {}).email;
      const to = (d.replyTo.length ? d.replyTo : [d.from]).map(fmtAddr);
      const cc = all ? [...d.to, ...d.cc].filter(a => a.address && a.address !== me && !to.includes(fmtAddr(a))).map(fmtAddr) : [];
      setCompose({
        accountId: d.accountId,
        to: to.join(', '), cc: cc.join(', '),
        subject: 'Re: ' + stripRe(d.subject),
        text: `\n\n${formatFull(d.date)} ${fmtAddr(d.from)}:\n` + String(d.text || '').split('\n').map(l => '> ' + l).join('\n'),
        inReplyTo: d.messageId, references: [...(d.references || []), d.messageId].filter(Boolean),
        inReplyToUid: d.uid, inReplyToMailbox: d.mailbox
      });
    },
    forward(d) {
      setCompose({
        accountId: d.accountId, to: '', cc: '',
        subject: 'Fwd: ' + stripRe(d.subject),
        text: `\n\n---------- 転送メッセージ ----------\n差出人: ${fmtAddr(d.from)}\n日時: ${formatFull(d.date)}\n件名: ${d.subject}\n宛先: ${d.to.map(fmtAddr).join(', ')}\n\n${d.text || ''}`,
        note: d.attachments.length ? '元のメールの添付ファイルは転送されません（必要なら保存して添付してください）' : ''
      });
    },
    async runSearch(q) {
      if (!q.trim()) { setSearch({ q: '', results: null, busy: false }); return; }
      setSearch({ q, results: null, busy: true });
      const v = viewRef.current;
      const targets = v.tab === 'all' ? accounts.map(a => a.id) : [v.tab];
      const lists = await Promise.all(targets.map(id => api.search(id, v.mailbox, q).catch(() => [])));
      setSearch({ q, results: lists.flat().sort(byDate), busy: false });
    }
  }), [accounts, view, loadView, removeFromList, showToast]);

  // ---------- キーボード ----------
  useEffect(() => {
    const onKey = e => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
      if (e.key === 'F5' || (e.ctrlKey && e.key.toLowerCase() === 'r')) { e.preventDefault(); act.refresh(); return; }
      if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); act.compose(); return; }
      if (typing || ruleDialog || compose || settingsOpen || accountDialog || mode === 'calendar') return;
      const idx = selected ? shown.findIndex(m => msgKey(m) === msgKey(selected)) : -1;
      if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); const n = shown[idx + 1]; if (n) setSelected(n); }
      else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); const n = shown[idx - 1]; if (n) setSelected(n); }
      else if (selected && e.key === 'Delete') act.trash(selected);
      else if (selected && e.key === 'e') act.archive(selected);
      else if (detail && e.key === 'r') act.reply(detail, false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [act, selected, shown, detail, ruleDialog, compose, settingsOpen, accountDialog, mode]);

  if (!boot) return <div className="app" />;

  const accountsById = Object.fromEntries(accounts.map(a => [a.id, a]));
  const room = winW - 56 - 32; // 左右の余白と仕切り2本
  const sideMax = Math.max(160, Math.min(420, room - widths.list - READER_MIN));
  const sideW = Math.min(Math.max(160, widths.side), sideMax);
  const listMax = Math.max(280, Math.min(760, room - sideW - READER_MIN));
  const listW = Math.min(Math.max(280, widths.list), listMax);
  const unseenTotal = accounts.reduce((n, a) => n + ((statuses[a.id] && statuses[a.id].unseen) || 0), 0);

  return (
    <div className="app" onClick={() => { if (ctx) setCtx(null); if (menu) setMenu(null); }} onContextMenu={() => { if (menu) setMenu(null); if (ctx) setCtx(null); }}>
      <TopBar
        accounts={accounts} statuses={statuses} view={view} unseenTotal={unseenTotal}
        onTab={tab => { setSelected(null); setView({ tab, mailbox: INBOX }); }}
        refreshing={refreshing} onRefresh={act.refresh}
        search={search} onSearch={act.runSearch}
        onSettings={() => setSettingsOpen('accounts')}
        onTabContext={act.tabMenu}
        theme={theme}
        mode={mode} onMode={setMode}
        onTheme={async t => { setSettings(x => ({ ...x, [themeKey]: t })); setSettings(await api.setSettings({ [themeKey]: t })); }}
      />
      {update.state === 'ready' && (
        <div className="update-bar" role="status">
          <span className="sticker" style={{ transform: 'rotate(-3deg)' }}>NEW</span>
          <span>BullShitMails <b>v{update.version}</b> の準備ができました</span>
          <button className="btn-sticker" style={{ height: 34, fontSize: 12 }} onClick={() => api.installUpdate()}>再起動して更新</button>
          <span className="update-note">あとで：次に終了したときに自動で更新されます</span>
        </div>
      )}
      {mode === 'calendar' ? (
        <CalendarView settings={settings} status={gcalStatus} onStatus={setGcalStatus} sideWidth={sideW} showToast={showToast} />
      ) : accounts.length === 0 ? (
        <div className="welcome">
          <div className="big">Bull<span className="hl">Shit</span>Mails</div>
          <p>まずはメールアカウントを追加しましょう。<br />Gmail はアプリパスワード、ドメインメールはいつものパスワードで登録できます。</p>
          <button className="btn-sticker" onClick={() => setAccountDialog({})}>＋ アカウントを追加</button>
        </div>
      ) : (
        <div className="main">
          <Sidebar
            view={view} accounts={accounts} mailboxes={mailboxes} rules={rules} statuses={statuses}
            onSelect={mailbox => { setSelected(null); setView(v => ({ ...v, mailbox })); }}
            onCompose={() => act.compose()}
            onNewRule={() => setRuleDialog({ seed: null })}
            onFolderContext={(e, info) => { setCtx(null); act.folderMenu(e, { accountId: view.tab, ...info }); }}
            onMoveFolder={act.moveFolder}
            width={sideW}
          />
          <Splitter label="フォルダ列の幅" value={sideW} min={160} max={sideMax}
            onChange={v => setWidths(w => ({ ...w, side: v }))} onReset={() => setWidths(w => ({ ...w, side: DEFAULT_WIDTHS.side }))} />
          <MessageList
            width={listW}
            view={view} messages={shown} loading={loading || search.busy} search={search}
            accountsById={accountsById} selected={selected} unreadOnly={unreadOnly} showPreview={!!settings.showPreview}
            onToggleUnread={() => setUnreadOnly(x => !x)}
            onSelect={setSelected}
            onCopy={act.copy}
            onContext={(e, m) => { e.preventDefault(); e.stopPropagation(); setMenu(null); setCtx({ x: e.clientX, y: e.clientY, m }); }}
            onClearSearch={() => setSearch({ q: '', results: null, busy: false })}
          />
          <Splitter label="メール一覧の幅" value={listW} min={280} max={listMax}
            onChange={v => setWidths(w => ({ ...w, list: v }))} onReset={() => setWidths(w => ({ ...w, list: DEFAULT_WIDTHS.list }))} />
          <Reader
            message={selected} detail={detail} error={detailError} account={selected && accountsById[selected.accountId]}
            settings={settings}
            onReply={d => act.reply(d, false)} onReplyAll={d => act.reply(d, true)} onForward={act.forward}
            onArchive={() => act.archive(selected)} onTrash={() => act.trash(selected)}
            onUnread={() => { act.toggleSeen({ ...selected, seen: true }); setSelected(null); }}
            onMakeRule={() => act.makeRule(selected)}
            onCopy={act.copy}
            onSaveAttachment={i => api.saveAttachment(selected.accountId, selected.mailbox, selected.uid, i).catch(e => showToast(e.message))}
          />
        </div>
      )}

      {ctx && (
        <ContextMenu
          x={ctx.x} y={ctx.y} message={ctx.m}
          folders={(mailboxes[ctx.m.accountId] || []).filter(mb => mb.path !== ctx.m.mailbox && !['\\All', '\\Drafts', '\\Important'].includes(mb.specialUse))}
          onClose={() => setCtx(null)}
          onRule={() => act.makeRule(ctx.m)}
          onSeen={() => act.toggleSeen(ctx.m)}
          onArchive={() => act.archive(ctx.m)}
          onTrash={() => act.trash(ctx.m)}
          onMove={dest => act.move(ctx.m, dest)}
        />
      )}

      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}

      {folderDialog && (
        <FolderDialog
          folder={folderDialog.folder}
          scopeLabel={folderDialog.accountId === 'all' ? 'このフォルダがあるすべてのアカウントが対象です。' : `対象：${(accountsById[folderDialog.accountId] || {}).label || ''}`}
          ruleCount={rules.filter(r => r.folder === folderDialog.folder).length}
          onClose={() => setFolderDialog(null)}
          onConfirm={async mode => {
            const res = await api.deleteFolder(folderDialog.accountId, folderDialog.folder, mode);
            setRules(res.rules);
            setFolderDialog(null);
            showToast(mode === 'mails' ? `${res.count} 件をゴミ箱に移しました` : `フォルダを削除しました${res.count ? `（${res.count} 件は受信トレイへ）` : ''}`);
            accounts.forEach(a => api.mailboxes(a.id).then(mbs => setMailboxes(p => ({ ...p, [a.id]: mbs }))).catch(() => {}));
            if (mode === 'folder' && viewRef.current.mailbox === folderDialog.folder) setView(v => ({ ...v, mailbox: INBOX }));
            else loadView(viewRef.current);
          }}
        />
      )}

      {ruleDialog && (
        <RuleDialog
          seed={ruleDialog.seed} rule={ruleDialog.rule} accounts={accounts} mailboxes={mailboxes} rules={rules}
          onClose={() => setRuleDialog(null)}
          onSaved={({ rules: next, moved }) => {
            setRules(next);
            setRuleDialog(null);
            showToast(moved ? `ルールを保存して、${moved} 件を振り分けました` : 'ルールを保存しました');
            accounts.forEach(a => api.mailboxes(a.id).then(mbs => setMailboxes(p => ({ ...p, [a.id]: mbs }))).catch(() => {}));
            loadView(viewRef.current);
          }}
        />
      )}

      {compose && (
        <Compose
          draft={compose} accounts={accounts}
          onClose={() => setCompose(null)}
          onSent={() => { setCompose(null); showToast('送信しました'); }}
        />
      )}

      {settingsOpen && (
        <Settings
          tab={settingsOpen} onTab={setSettingsOpen} version={boot.version} packaged={boot.packaged}
          update={update} onCheckUpdate={async () => { setUpdate({ state: 'checking' }); const s = await api.checkUpdate(); if (s) setUpdate(s); }}
          onInstallUpdate={() => api.installUpdate()}
          accounts={accounts} statuses={statuses} rules={rules} settings={settings}
          onClose={() => setSettingsOpen(null)}
          onAddAccount={() => setAccountDialog({})}
          onEditAccount={a => setAccountDialog({ account: a })}
          onRemoveAccount={async a => {
            if (!window.confirm(`「${a.label || a.email}」をこのアプリから外しますか？\n（サーバー上のメールは消えません）`)) return;
            const next = await api.removeAccount(a.id);
            setAccounts(next);
            setView({ tab: 'all', mailbox: INBOX });
          }}
          onMoveAccount={async (a, dir) => {
            const ids = accounts.map(x => x.id);
            const i = ids.indexOf(a.id), j = i + dir;
            if (j < 0 || j >= ids.length) return;
            [ids[i], ids[j]] = [ids[j], ids[i]];
            setAccounts(await api.reorderAccounts(ids));
          }}
          onEditRule={act.editRule}
          onToggleRule={async r => { const res = await api.saveRule({ ...r, enabled: !r.enabled }); setRules(res.rules); }}
          onRemoveRule={async r => { if (window.confirm('このルールを削除しますか？（振り分け済みのメールはそのまま残ります）')) setRules(await api.removeRule(r.id)); }}
          onMoveRule={async (r, dir) => {
            const ids = rules.map(x => x.id);
            const i = ids.indexOf(r.id), j = i + dir;
            if (j < 0 || j >= ids.length) return;
            [ids[i], ids[j]] = [ids[j], ids[i]];
            setRules(await api.reorderRules(ids));
          }}
          onSettings={async patch => setSettings(await api.setSettings(patch))}
          gcalStatus={gcalStatus} onGcalStatus={setGcalStatus}
        />
      )}

      {accountDialog && (
        <AccountDialog
          account={accountDialog.account} existing={accounts}
          onClose={() => setAccountDialog(null)}
          onSaved={next => { setAccounts(next); setAccountDialog(null); showToast('アカウントを保存しました'); }}
        />
      )}

      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
