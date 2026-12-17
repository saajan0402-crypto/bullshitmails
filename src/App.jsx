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
import TodoView from './todo/TodoView.jsx';
import './todo/todo.css';
import TimecardsView from './biz/Timecards.jsx';
import ProjectsView from './biz/Projects.jsx';
import { IconMail, IconTrash, IconArchive, IconFolderLight, IconFilter, IconPen, IconInbox, IconBox, IconStar } from './components/Icons.jsx';
import { modeInfo, msgKey, stripRe, fmtAddr, formatFull, folderDisplay, mailboxLabel, buildFolderTree, SPECIAL_ORDER } from './util.js';
import { MOBILE } from './platform.js';
import { useBack } from './back.js';
import { MailHome, MobileReader, FolderDrawer, BottomNav, Sheet, PromptDialog, MobileWelcome } from './mobile/Mobile.jsx';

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
  const [starOnly, setStarOnly] = useState(false); // お気に入りだけ
  const [starExtra, setStarExtra] = useState([]); // 一覧に読み込んでいない古いお気に入り（サーバーから）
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
  // スマホ版だけで使う状態
  const [drawer, setDrawer] = useState(false);
  const [sheet, setSheet] = useState(null);
  const [prompt, setPrompt] = useState(null);
  const [sysDark, setSysDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const f = () => setSysDark(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  const themeKey = modeInfo(mode).theme;
  const [todoScope, setTodoScopeRaw] = useState(() => { try { return localStorage.getItem('bsm.todoScope') || 'private'; } catch (e) { return 'private'; } });
  const [todoTab, setTodoTab] = useState('dashboard');
  const setTodoScope = v => { setTodoScopeRaw(v); try { localStorage.setItem('bsm.todoScope', v); } catch (e) { /* noop */ } };
  const theme = settings[themeKey] || settings.theme || 'system';
  const effectiveTheme = theme === 'system' ? (sysDark ? 'dark' : 'light') : theme;
  useEffect(() => { document.documentElement.dataset.theme = effectiveTheme; }, [effectiveTheme]);
  useEffect(() => { document.title = 'BullShitJobs — ' + modeInfo(mode).title; }, [mode]);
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
      // メールを使わない人（勤怠・案件だけの社員など）もいるので、アカウント追加は自動では開かない（ようこそ画面のボタンから）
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

  // お気に入りだけ：サーバーにある古いお気に入りも探して足す
  useEffect(() => {
    if (!starOnly || !boot || !api.flagged) { setStarExtra([]); return undefined; }
    let alive = true;
    const targets = view.tab === 'all'
      ? accounts.filter(a => view.mailbox === INBOX || (mailboxes[a.id] || []).some(mb => mb.path === view.mailbox)).map(a => a.id)
      : [view.tab];
    Promise.all(targets.map(id => api.flagged(id, view.mailbox).catch(() => [])))
      .then(lists => { if (alive) setStarExtra(lists.flat()); });
    return () => { alive = false; };
  }, [starOnly, view, boot, accounts.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    let base = search.results || messages;
    const keep = m => selected && msgKey(m) === msgKey(selected);
    if (starOnly) {
      const seenKeys = new Set(base.map(msgKey));
      base = base.concat(search.results ? [] : starExtra.filter(m => !seenKeys.has(msgKey(m)))).filter(m => m.flagged || keep(m)).sort(byDate);
    }
    return unreadOnly ? base.filter(m => !m.seen || keep(m)) : base;
  }, [messages, search.results, unreadOnly, starOnly, starExtra, selected]);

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
    async toggleFlag(m) {
      const flagged = !m.flagged;
      const upd = list => list.map(x => (msgKey(x) === msgKey(m) ? { ...x, flagged } : x));
      setMessages(upd); setStarExtra(upd);
      setSearch(s => (s.results ? { ...s, results: upd(s.results) } : s));
      setSelected(sel => (sel && msgKey(sel) === msgKey(m) ? { ...sel, flagged } : sel));
      try { await api.setFlagged(m.accountId, m.mailbox, m.uid, flagged); showToast(flagged ? 'お気に入りに追加しました' : 'お気に入りから外しました'); }
      catch (e) {
        const back = list => list.map(x => (msgKey(x) === msgKey(m) ? { ...x, flagged: !flagged } : x));
        setMessages(back); setStarExtra(back);
        showToast(`失敗：${e.message}`);
      }
    },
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
    async renameFolder(path, name) {
      const res = await api.renameFolder(viewRef.current.tab, path, name);
      setRules(res.rules);
      await Promise.all(accounts.map(a => api.mailboxes(a.id).then(mbs => setMailboxes(p => ({ ...p, [a.id]: mbs }))).catch(() => {})));
      if (res.from && viewRef.current.mailbox === res.from) setView(v => ({ ...v, mailbox: res.to }));
      showToast(`フォルダ名を「${name}」に変更しました`);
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

  // 一覧の各行に渡す関数は「ずっと同じもの」にする（行を描き直さずに済むように）。中身は最新の act を呼ぶ
  const msgLongRef = useRef(null);
  const rowCb = useMemo(() => ({
    copy: t => actRef.current.copy(t),
    archive: m => actRef.current.archive(m),
    star: m => actRef.current.toggleFlag(m),
    long: m => msgLongRef.current && msgLongRef.current(m),
    context: (e, m) => { e.preventDefault(); e.stopPropagation(); setMenu(null); setCtx({ x: e.clientX, y: e.clientY, m }); }
  }), []);
  const minute = Math.floor(Date.now() / 60000);
  const accountsById = useMemo(() => Object.fromEntries(accounts.map(a => [a.id, a])), [accounts]);

  // 設定ファイルを読み込んだら画面にも反映し、パスワードが必要なアカウントを順に聞く
  const onImported = useCallback(r => {
    setAccounts(r.accounts); setRules(r.rules); setSettings(r.settings);
    api.init().then(d => setStatuses(Object.fromEntries(d.statuses.map(x => [x.accountId, x])))).catch(() => {});
    const first = r.accounts.find(a => r.addedIds.includes(a.id));
    if (first) setAccountDialog({ account: first, needsPassword: true });
  }, []);

  // スマホの「戻る」：カレンダーならメールへ。それ以外はアプリを閉じる（裏で受信は続ける）
  useBack(() => { if (mode !== 'mail') { setMode('mail'); return true; } return false; }, MOBILE);

  // ---------- キーボード ----------
  useEffect(() => {
    const onKey = e => {
      if (MOBILE) return;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
      if (e.key === 'F5' || (e.ctrlKey && e.key.toLowerCase() === 'r')) { e.preventDefault(); act.refresh(); return; }
      if (mode === 'mail' && e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); act.compose(); return; }
      if (typing || ruleDialog || compose || settingsOpen || accountDialog || mode !== 'mail') return;
      const idx = selected ? shown.findIndex(m => msgKey(m) === msgKey(selected)) : -1;
      if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); const n = shown[idx + 1]; if (n) setSelected(n); }
      else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); const n = shown[idx - 1]; if (n) setSelected(n); }
      else if (selected && e.key === 'Delete') act.trash(selected);
      else if (selected && e.key === 'e') act.archive(selected);
      else if (selected && e.key === 's') act.toggleFlag(selected);
      else if (detail && e.key === 'r') act.reply(detail, false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [act, selected, shown, detail, ruleDialog, compose, settingsOpen, accountDialog, mode]);

  if (!boot) return <div className="app" />;


  const room = winW - 56 - 32; // 左右の余白と仕切り2本
  const sideMax = Math.max(160, Math.min(420, room - widths.list - READER_MIN));
  const sideW = Math.min(Math.max(160, widths.side), sideMax);
  const listMax = Math.max(280, Math.min(760, room - sideW - READER_MIN));
  const listW = Math.min(Math.max(280, widths.list), listMax);
  const unseenTotal = accounts.reduce((n, a) => n + ((statuses[a.id] && statuses[a.id].unseen) || 0), 0);
  const onTheme = async t => { setSettings(x => ({ ...x, [themeKey]: t })); setSettings(await api.setSettings({ [themeKey]: t })); };

  const dialogs = (
    <>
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
          defaultAccountId={view.tab !== 'all' ? view.tab : null}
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
          onEditAccount={a => setAccountDialog({ account: a, needsPassword: (statuses[a.id] || {}).state === 'needs-password' })}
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
          onImported={r => { setSettingsOpen(null); onImported(r); }}
        />
      )}

      {accountDialog && (
        <AccountDialog
          account={accountDialog.account} existing={accounts} needsPassword={accountDialog.needsPassword}
          onClose={() => setAccountDialog(null)}
          onSaved={next => {
            setAccounts(next); setAccountDialog(null); showToast('アカウントを保存しました');
            // 読み込んだアカウントが他にもパスワード待ちなら続けて聞く
            const nextPw = next.find(a => a.id !== (accountDialog.account || {}).id && (statuses[a.id] || {}).state === 'needs-password');
            if (accountDialog.needsPassword && nextPw) setTimeout(() => setAccountDialog({ account: nextPw, needsPassword: true }), 300);
          }}
        />
      )}

    </>
  );

  if (MOBILE) {
    // ---- スマホ版 ----
    const folderTargets = (accountId, exclude) => {
      const mbs = mailboxes[accountId] || [];
      const flat = [];
      const walk = (nodes, depth) => nodes.forEach(n => { if (n.path) flat.push({ path: n.path, label: n.name, depth, kids: n.children.length > 0 }); walk(n.children, depth + 1); });
      walk(buildFolderTree(mbs), 0);
      const specials = ['\\Archive', '\\Junk', '\\Trash'].map(u => mbs.find(m => m.specialUse === u)).filter(Boolean).map(m => ({ path: m.path, label: mailboxLabel(m), depth: 0, special: true }));
      return [{ path: 'INBOX', label: '受信トレイ', depth: 0, inbox: true }, ...flat, ...specials].filter(f => f.path !== exclude);
    };
    const moveSheet = (m, after) => setSheet({
      title: '移動先のフォルダ',
      items: folderTargets(m.accountId, m.mailbox).map(f => ({
        label: f.label, depth: f.depth,
        icon: f.inbox ? <IconInbox size={18} /> : f.kids ? <IconBox size={18} /> : <IconFolderLight size={18} />,
        onClick: () => { act.move(m, f.path); if (after) after(); }
      }))
    });
    const messageSheet = msgLongRef.current = m => setSheet({
      title: m.subject || '(件名なし)',
      items: [
        { label: m.seen ? '未読にする' : '既読にする', icon: <IconMail size={18} />, onClick: () => act.toggleSeen(m) },
        { label: m.flagged ? 'お気に入りから外す' : 'お気に入りに追加', icon: <IconStar size={18} filled={m.flagged} />, onClick: () => act.toggleFlag(m) },
        { label: 'アーカイブ', icon: <IconArchive size={18} />, onClick: () => act.archive(m) },
        { label: 'フォルダへ移動…', icon: <IconFolderLight size={18} />, keepOpen: true, onClick: () => moveSheet(m) },
        { label: '削除', icon: <IconTrash size={18} />, danger: true, onClick: () => act.trash(m) },
        'sep',
        { label: 'この送信者の振り分けを作る', icon: <IconFilter size={18} />, onClick: () => act.makeRule(m) }
      ]
    });
    const allMbs = view.tab === 'all' ? Object.values(mailboxes).flat() : (mailboxes[view.tab] || []);
    const folderSheet = f => {
      const items = [{ label: 'すべて既読にする', icon: <IconMail size={18} />, onClick: () => act.markAllRead(view.tab, f.path, f.label) }];
      if (!f.special && f.real) {
        items.push(
          { label: '名前を変更…', icon: <IconPen size={18} />, onClick: () => setPrompt({ title: 'フォルダ名を変更', label: '新しい名前', value: f.label, okLabel: '変更', hint: '振り分けルールの移動先も自動で書き換えます', onOk: name => act.renameFolder(f.path, name) }) },
          { label: '別のフォルダの中へ移動…', icon: <IconBox size={18} />, keepOpen: true, onClick: () => {
            const tree = buildFolderTree(allMbs);
            const parentKey = f.key.includes('/') ? f.key.slice(0, f.key.lastIndexOf('/')) : '';
            const targets = [];
            const walk = (nodes, depth) => nodes.forEach(n => {
              if (n.key === f.key || n.key.startsWith(f.key + '/')) return;
              if (n.path && allMbs.some(m => m.path === n.path) && n.key !== parentKey) targets.push({ n, depth });
              walk(n.children, depth + 1);
            });
            walk(tree, 0);
            setSheet({
              title: `「${f.label}」の移動先`,
              items: [
                ...(parentKey ? [{ label: '一番上の階層へ', icon: <IconInbox size={18} />, onClick: () => act.moveFolder(f.path, null, tree.some(n => n.name === f.label)) }] : []),
                ...targets.map(({ n, depth }) => ({ label: n.name, depth, icon: n.children.length ? <IconBox size={18} /> : <IconFolderLight size={18} />, onClick: () => act.moveFolder(f.path, n.path, n.children.some(ch => ch.name === f.label)) }))
              ]
            });
          } },
          'sep',
          { label: 'フォルダを削除…', icon: <IconTrash size={18} />, danger: true, onClick: () => setFolderDialog({ accountId: view.tab, folder: f.path }) }
        );
      }
      setSheet({ title: f.label, items });
    };
    const addFolder = () => {
      const ask = accountId => setPrompt({
        title: 'フォルダを追加', label: 'フォルダ名', okLabel: '追加',
        hint: '中に作るときは「取引先/A社」のようにスラッシュで区切ります',
        onOk: async name => {
          const mbs = await api.createFolder(accountId, name);
          setMailboxes(p => ({ ...p, [accountId]: mbs }));
          showToast(`「${name}」を作りました`);
        }
      });
      if (view.tab !== 'all') ask(view.tab);
      else if (accounts.length === 1) ask(accounts[0].id);
      else setSheet({ title: 'どのアカウントに作りますか？', items: accounts.map(a => ({ label: a.label || a.email, icon: <span className="dot" style={{ background: a.color, width: 10, height: 10 }} />, onClick: () => ask(a.id) })) });
    };
    const openImport = async () => {
      try { const r = await api.importConfig(); if (r) { onImported(r); showToast(`アカウント ${r.accountCount} 件・ルール ${r.ruleCount} 件を読み込みました`); } } catch (e) { showToast(`読み込めませんでした：${e.message}`); }
    };
    const reading = mode === 'mail' && selected;
    return (
      <div className={'m-app' + (reading ? ' reading' : '')}>
        {mode === 'calendar' ? (
          <CalendarView mobile theme={theme} onTheme={onTheme} settings={settings} status={gcalStatus} onStatus={setGcalStatus} showToast={showToast} />
        ) : mode === 'todo' ? (
          <TodoView mobile theme={theme} onTheme={onTheme} settings={settings} onSettings={setSettings} showToast={showToast}
            scope={todoScope} setScope={setTodoScope} tab={todoTab} setTab={setTodoTab} />
        ) : mode === 'timecards' ? (
          <TimecardsView mobile theme={theme} onTheme={onTheme} showToast={showToast} />
        ) : mode === 'projects' ? (
          <ProjectsView mobile theme={theme} onTheme={onTheme} showToast={showToast} />
        ) : accounts.length === 0 ? (
          <MobileWelcome onAdd={() => setAccountDialog({})} onImport={openImport} onMode={setMode} />
        ) : selected ? (
          <MobileReader
            message={selected} detail={detail} error={detailError} account={accountsById[selected.accountId]} settings={settings}
            act={{ ...act, archive: m => { act.archive(m); setSelected(null); }, trash: m => { act.trash(m); setSelected(null); } }}
            onBack={() => setSelected(null)}
            onMoveSheet={() => moveSheet(selected, () => setSelected(null))}
            onMore={() => setSheet({
              title: selected.subject || '(件名なし)',
              items: [
                { label: '全員に返信', icon: <IconMail size={18} />, disabled: !detail, onClick: () => act.reply(detail, true) },
                { label: '未読に戻す', icon: <IconMail size={18} />, onClick: () => { act.toggleSeen({ ...selected, seen: true }); setSelected(null); } },
                { label: 'この送信者の振り分けを作る', icon: <IconFilter size={18} />, onClick: () => act.makeRule(selected) }
              ]
            })}
            onSaveAttachment={i => api.saveAttachment(selected.accountId, selected.mailbox, selected.uid, i).catch(e => showToast(e.message))}
          />
        ) : (
          <MailHome
            accounts={accounts} statuses={statuses} view={view} messages={shown} loading={loading} search={search}
            settings={settings} unreadOnly={unreadOnly} refreshing={refreshing} act={act} theme={theme} onTheme={onTheme}
            update={update} onInstallUpdate={() => api.installUpdate()}
            onTab={tab => setView({ tab, mailbox: INBOX })}
            onOpen={setSelected} onMessageLong={rowCb.long} onCopy={rowCb.copy} onArchive={rowCb.archive} onStar={rowCb.star} minute={minute}
            onToggleUnread={() => setUnreadOnly(x => !x)} starOnly={starOnly} onToggleStar={() => setStarOnly(x => !x)}
            onClearSearch={() => setSearch({ q: '', results: null, busy: false })}
            onFixPassword={a => setAccountDialog({ account: a, needsPassword: true })}
            setSheet={setSheet} setDrawer={setDrawer}
          />
        )}
        {!reading && <BottomNav mode={mode} onMode={m => { setMode(m); setSelected(null); }} onSettings={() => setSettingsOpen('accounts')} unseen={unseenTotal} />}
        <FolderDrawer open={drawer && mode === 'mail'} onClose={() => setDrawer(false)}
          view={view} accounts={accounts} mailboxes={mailboxes} rules={rules} statuses={statuses}
          onSelect={mailbox => { setSelected(null); setView(v => ({ ...v, mailbox })); }}
          onFolderLong={folderSheet} onAddFolder={() => { setDrawer(false); addFolder(); }} onNewRule={() => { setDrawer(false); setRuleDialog({ seed: null }); }} />
        <Sheet sheet={sheet} onClose={() => setSheet(null)} />
        <PromptDialog prompt={prompt} onClose={() => setPrompt(null)} />
        {dialogs}
        {toast && <div className="toast m-toast" role="status">{toast}</div>}
      </div>
    );
  }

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
        onTheme={onTheme}
      />
      {update.state === 'ready' && (
        <div className="update-bar" role="status">
          <span className="sticker" style={{ transform: 'rotate(-3deg)' }}>NEW</span>
          <span>BullShitJobs <b>v{update.version}</b> の準備ができました</span>
          <button className="btn-sticker" style={{ height: 34, fontSize: 12 }} onClick={() => api.installUpdate()}>再起動して更新</button>
          <span className="update-note">あとで：次に終了したときに自動で更新されます</span>
        </div>
      )}
      {mode === 'calendar' ? (
        <CalendarView settings={settings} status={gcalStatus} onStatus={setGcalStatus} sideWidth={sideW} showToast={showToast} />
      ) : mode === 'todo' ? (
        <TodoView settings={settings} onSettings={setSettings} showToast={showToast}
          scope={todoScope} setScope={setTodoScope} tab={todoTab} setTab={setTodoTab} />
      ) : mode === 'timecards' ? (
        <TimecardsView showToast={showToast} />
      ) : mode === 'projects' ? (
        <ProjectsView showToast={showToast} />
      ) : accounts.length === 0 ? (
        <div className="welcome">
          <div className="big">Bull<span className="hl">Shit</span>Mails</div>
          <p>メールを使うときは、アカウントを追加しましょう。<br />Gmail はアプリパスワード、ドメインメールはいつものパスワードで登録できます。</p>
          <button className="btn-sticker" onClick={() => setAccountDialog({})}>＋ アカウントを追加</button>
          <p className="welcome-alt">勤怠・案件だけ使う場合は、メールの設定はいりません。<br />
            <button className="linkish" onClick={() => setMode('timecards')}>勤怠を開く</button>　<button className="linkish" onClick={() => setMode('projects')}>案件を開く</button></p>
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
            accountsById={accountsById} selected={selected} unreadOnly={unreadOnly} showPreview={!!settings.showPreview} minute={minute}
            onToggleUnread={() => setUnreadOnly(x => !x)} starOnly={starOnly} onToggleStar={() => setStarOnly(x => !x)} onStar={rowCb.star}
            onSelect={setSelected}
            onCopy={rowCb.copy}
            onContext={rowCb.context}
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
            onStar={() => act.toggleFlag(selected)}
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
          onStar={() => act.toggleFlag(ctx.m)}
          onArchive={() => act.archive(ctx.m)}
          onTrash={() => act.trash(ctx.m)}
          onMove={dest => act.move(ctx.m, dest)}
        />
      )}

      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}

      {dialogs}

      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
