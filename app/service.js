'use strict';
// PC版（Electron）とスマホ版（組み込みNode.js）で共通の処理。
// 画面からの呼び出し（チャンネル名 → 関数）と、新着の知らせ方の判断をまとめる。
const { Store } = require('./core/store');
const { MailManager } = require('./core/manager');
const { GoogleCalendar } = require('./core/google');
const { TodoClient } = require('./core/todo');
const { BizClient } = require('./core/biz');
const { readKintaiFile } = require('./core/kintai-file');
const { Contacts } = require('./core/contacts');
const { latestRelease } = require('./core/update');

const EXPORT_KIND = 'bullshitjobs-settings';

/**
 * env = {
 *   dataDir, crypto, version, platform ('win32' | 'android' ...), packaged,
 *   emit(channel, data)      画面へのイベント
 *   openExternal(url)        ブラウザで開く
 * }
 */
function createService(env) {
  const store = new Store(env.dataDir, env.crypto);
  const manager = new MailManager(store);
  const gcal = new GoogleCalendar(store, url => env.openExternal(url));
  const biz = new BizClient(store, env.platform === 'android' ? 'スマホ（Android）' : 'PC');
  const todo = new TodoClient(store, biz);
  const contacts = new Contacts(store, gcal);
  const emit = (ch, data) => { try { env.emit(ch, data); } catch (e) { /* 画面がない */ } };

  gcal.on('status', s => emit('gcal-status', s));
  for (const ev of ['status', 'mailbox', 'mailboxes', 'new']) manager.on(ev, d => emit(ev, d));

  const handlers = {
    'app:init': () => ({
      version: env.version,
      packaged: !!env.packaged,
      platform: env.platform,
      accounts: store.listAccounts(),
      rules: store.listRules(),
      settings: store.getSettings(),
      statuses: manager.statuses()
    }),

    'app:latestRelease': () => latestRelease(),

    'account:detect': email => manager.detect(email),
    'account:save': async acc => { const a = await manager.saveAccount(acc); return { account: a, accounts: store.listAccounts() }; },
    'account:remove': async id => { await manager.removeAccount(id); return store.listAccounts(); },
    'account:reorder': ids => { store.reorderAccounts(ids); return store.listAccounts(); },

    'mail:list': (accountId, mailbox, opts) => manager.listMessages(accountId, mailbox, opts),
    'mail:unified': () => manager.unifiedInbox(),
    'mail:mailboxes': async accountId => {
      const c = manager.conn(accountId);
      return c.mailboxes.length ? c.mailboxes : c.refreshMailboxes();
    },
    'mail:get': async (accountId, mailbox, uid) => {
      if (process.env.BSM_SLOW) await new Promise(r => setTimeout(r, Number(process.env.BSM_SLOW))); // テスト用
      return manager.conn(accountId).getMessage(mailbox, uid);
    },
    'mail:setSeen': (accountId, mailbox, uid, seen) => manager.conn(accountId).setSeen(mailbox, uid, seen),
    'mail:setFlagged': (accountId, mailbox, uid, flagged) => manager.conn(accountId).setFlagged(mailbox, uid, flagged),
    'mail:flagged': (accountId, mailbox) => manager.conn(accountId).listFlagged(mailbox),
    'mail:move': (accountId, mailbox, uid, dest) => manager.conn(accountId).move(mailbox, uid, dest),
    'mail:archive': (accountId, mailbox, uid) => manager.conn(accountId).archive(mailbox, uid),
    'mail:trash': (accountId, mailbox, uid) => manager.conn(accountId).trash(mailbox, uid),
    'mail:search': (accountId, mailbox, q) => manager.conn(accountId).search(mailbox, q),
    'mail:refreshAll': () => manager.refreshAll(),
    'mail:send': (accountId, draft) => manager.send(accountId, draft),
    'mail:prefetch': (accountId, mailbox, uids) => { manager.prefetch(accountId, mailbox, uids); return true; },
    'mail:markAllRead': (accountId, mailbox) => manager.markAllRead(accountId, mailbox),
    'mail:createFolder': async (accountId, name) => { const c = manager.conn(accountId); await c.ensureFolder(name); return c.mailboxes; },
    'folder:delete': async (accountId, mailbox, mode) => {
      const n = await manager.deleteFolder(accountId, mailbox, mode);
      return { count: n, rules: store.listRules() };
    },
    'folder:move': async (accountId, path, parent) => {
      const r = await manager.moveFolder(accountId, path, parent);
      return { ...r, rules: store.listRules() };
    },
    'folder:rename': async (accountId, path, name) => {
      const r = await manager.renameFolder(accountId, path, name);
      return { ...r, rules: store.listRules() };
    },
    'attachment:get': async (accountId, mailbox, uid, index) => {
      const a = await manager.conn(accountId).getAttachment(mailbox, uid, index);
      return { filename: a.filename, contentType: a.contentType, base64: Buffer.from(a.content).toString('base64') };
    },

    // ---- Googleカレンダー ----
    'gcal:status': () => gcal.status(),
    'gcal:saveClient': (id, secret) => gcal.saveClient(id, secret),
    'gcal:signIn': () => gcal.signIn(),
    'gcal:cancelSignIn': () => { if (gcal.pendingAuth) gcal.pendingAuth.cancel(); return true; },
    'gcal:signOut': () => gcal.signOut(),
    'gcal:calendars': () => gcal.listCalendars(),
    'contacts:suggest': (q, exclude) => contacts.suggest(q, exclude),
    'contacts:warm': () => contacts.list().then(l => l.length),
    'gcal:events': async (ids, timeMin, timeMax) => {
      if (process.env.BSM_SLOW_CAL) await new Promise(r => setTimeout(r, Number(process.env.BSM_SLOW_CAL))); // テスト用
      return gcal.listEvents(ids, timeMin, timeMax);
    },
    'gcal:create': (ev, opts) => gcal.createEvent(ev, opts || {}),
    'gcal:update': (ev, opts) => gcal.updateEvent(ev, opts || {}),
    'gcal:move': (ev, opts) => gcal.moveEvent(ev, opts || {}),
    'gcal:delete': (ev, opts) => gcal.deleteEvent(ev, opts || {}),
    'gcal:color': ev => gcal.setEventColor(ev),
    'gcal:setHidden': ids => gcal.setConfig({ hidden: ids }).hidden,

    // ---- Todo&Memo（Webアプリ版と同じサーバー） ----
    'todo:request': (method, path, body) => todo.request(method, path, body),
    'todo:upload': (base64, type) => todo.uploadImage(base64, type),
    'todo:connect': url => todo.connect(url),
    'todo:disconnect': () => todo.disconnect(),
    'todo:useCompany': () => todo.useCompany(),
    'biz:shareGoogle': () => biz.shareGoogle(gcal),
    'biz:readKintai': file => readKintaiFile(file),
    'gcal:useCompany': () => biz.pullGoogle(gcal),
    'biz:status': () => biz.status(),
    'biz:check': url => biz.check(url),
    'biz:request': (method, path, body) => biz.request(method, path, body),
    'biz:setup': (url, info) => biz.setup(url, info || {}),
    'biz:join': (url, code) => biz.join(url, code),
    'biz:disconnect': () => biz.disconnect(),

    // ---- ルール ----
    'rule:save': async (rule, opts) => { const r = await manager.saveRule(rule, opts); return { ...r, rules: store.listRules() }; },
    'rule:remove': id => { store.removeRule(id); return store.listRules(); },
    'rule:count': rule => manager.countRuleMatches(rule),
    'rule:reorder': ids => { store.data.rules.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)); store.save(); return store.listRules(); },

    'settings:set': patch => store.setSettings(patch),

    // ---- 設定の書き出し・読み込み（パスワード・トークンは含めない） ----
    'config:export': () => exportConfig(store, env),
    'config:import': async data => {
      const r = importConfig(store, data);
      for (const id of r.addedIds) manager.startAccount(id);
      return { ...r, accounts: store.listAccounts(), rules: store.listRules(), settings: store.getSettings() };
    }
  };

  async function call(channel, args) {
    const fn = handlers[channel];
    if (!fn) throw new Error('未対応の操作です：' + channel);
    return fn(...(args || []));
  }

  return {
    store, manager, gcal, todo, biz, handlers, call,
    start() { manager.startAll(); },
    stop() { return manager.stopAll(); },
    planNotifications: d => planNotifications(store, d)
  };
}

// ---- 新着の知らせ方（PC・スマホ共通の判断。表示は各環境で） ----
// 返り値: { copy: '482913' | null, otp: {...} | null, items: [{ title, body, message, otp }] }
function planNotifications(store, { accountId, inbox, moved }) {
  const settings = store.getSettings();
  const acc = store.listAccounts().find(a => a.id === accountId);
  const label = acc ? (acc.label || acc.email) : '';
  const recent = m => Date.now() - new Date(m.date).getTime() < 15 * 60 * 1000;
  const plan = { copy: null, otp: null, items: [] };

  // 認証コードは振り分け先に関係なく最優先で知らせる
  const otpMail = [...inbox, ...moved].filter(m => m.otp && recent(m)).sort((a, b) => new Date(b.date) - new Date(a.date))[0];
  if (otpMail) {
    plan.otp = otpMail;
    if (settings.autoCopyOtp) plan.copy = otpMail.otp.replace(/\s/g, '');
    if (settings.notifications) {
      plan.items.push({
        otp: otpMail.otp,
        title: `認証コード ${otpMail.otp}${settings.autoCopyOtp ? '（コピー済み）' : ''}`,
        body: `${otpMail.from.name || otpMail.from.address}｜${otpMail.subject}`,
        message: otpMail
      });
    }
  }
  if (!settings.notifications) return plan;
  const rest = inbox.filter(m => m !== otpMail && recent(m));
  if (rest.length > 3) {
    plan.items.push({ title: `${label}：新着 ${rest.length} 件`, body: rest.slice(0, 3).map(m => m.subject).join(' / '), message: null });
  } else {
    for (const m of rest) plan.items.push({ title: m.from.name || m.from.address, body: m.subject, subtitle: label, message: m });
  }
  return plan;
}

// ---- 書き出し ----
const PORTABLE_SETTINGS = ['notifications', 'showPreview', 'theme', 'themeMail', 'themeCalendar', 'themeTodo', 'themeTimecards', 'themeProjects', 'weekStart', 'autoCopyOtp', 'loadRemoteImages', 'todo', 'biz'];

function exportConfig(store, env) {
  const s = store.getSettings();
  const google = s.google || {};
  return {
    kind: EXPORT_KIND,
    version: 1,
    exportedAt: new Date().toISOString(),
    from: { platform: env.platform, app: env.version },
    accounts: store.listAccounts().map(a => ({
      id: a.id, email: a.email, username: a.username, label: a.label, displayName: a.displayName,
      color: a.color, provider: a.provider, imap: a.imap, smtp: a.smtp
    })),
    rules: store.listRules(),
    // 会社サーバーはURLだけ（端末の合言葉は持ち出さない。新しい端末は招待コードで登録する）
    settings: Object.fromEntries(PORTABLE_SETTINGS.filter(k => k in s).map(k => [k, k === 'biz' ? { baseUrl: (s.biz || {}).baseUrl || '' } : s[k]])),
    google: { clientId: google.clientId || '', hidden: google.hidden || [] }
  };
}

// ---- 読み込み（同じIDのアカウントは上書きせず、パスワードはそのまま） ----
function importConfig(store, data) {
  if (!data || data.kind !== EXPORT_KIND || !Array.isArray(data.accounts) || !Array.isArray(data.rules)) {
    throw new Error('BullShitJobs の設定ファイルではありません');
  }
  const have = new Set(store.listAccounts().map(a => a.id));
  const haveEmail = new Set(store.listAccounts().map(a => String(a.email).toLowerCase()));
  const addedIds = [];
  const idMap = {};
  for (const a of data.accounts) {
    if (!a || !a.email || !a.imap || !a.smtp) continue;
    const existing = store.listAccounts().find(x => String(x.email).toLowerCase() === String(a.email).toLowerCase());
    if (existing) { idMap[a.id] = existing.id; continue; }
    if (have.has(a.id) || haveEmail.has(String(a.email).toLowerCase())) continue;
    store.upsertAccount({ ...a, password: undefined });
    addedIds.push(a.id);
    idMap[a.id] = a.id;
  }
  // ルール：同じIDは置き換え、アカウントIDはこちらのIDに読み替える
  let ruleCount = 0;
  for (const r of data.rules) {
    if (!r || !r.id || !r.folder) continue;
    const rule = { ...r, accountIds: Array.isArray(r.accountIds) ? r.accountIds.map(id => idMap[id] || id) : r.accountIds };
    const i = store.data.rules.findIndex(x => x.id === r.id);
    if (i >= 0) store.data.rules[i] = rule; else store.data.rules.push(rule);
    ruleCount++;
  }
  store.save();
  const patch = {};
  for (const k of PORTABLE_SETTINGS) if (data.settings && k in data.settings) patch[k] = data.settings[k];
  if (patch.biz && store.getSecret('bizToken')) delete patch.biz; // この端末がすでに会社サーバーにつながっていれば触らない
  if (patch.biz) patch.biz = { baseUrl: String(patch.biz.baseUrl || ''), user: null };
  const cur = store.getSettings().google || {};
  if (data.google && data.google.clientId && !cur.clientId) patch.google = { ...cur, clientId: data.google.clientId, hidden: data.google.hidden || cur.hidden || [] };
  store.setSettings(patch);
  return { addedIds, accountCount: addedIds.length, ruleCount, needsPassword: addedIds.length > 0 };
}

module.exports = { createService, planNotifications, exportConfig, importConfig, EXPORT_KIND };
