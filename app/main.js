'use strict';
const { app, BrowserWindow, ipcMain, Notification, Tray, Menu, nativeImage, safeStorage, shell, dialog, clipboard, powerMonitor, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const { Store } = require('./core/store');
const { MailManager } = require('./core/manager');
const { GoogleCalendar } = require('./core/google');

// ---------- 自動更新（GitHub Releases） ----------
let updateState = { state: 'idle' };
function setupAutoUpdate() {
  if (!app.isPackaged) return;
  let autoUpdater;
  try { ({ autoUpdater } = require('electron-updater')); } catch (e) { return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  const set = s => { updateState = s; send('update', s); };
  autoUpdater.on('checking-for-update', () => set({ state: 'checking' }));
  autoUpdater.on('update-available', i => set({ state: 'downloading', version: i.version, percent: 0 }));
  autoUpdater.on('update-not-available', () => set({ state: 'latest', checkedAt: new Date().toISOString() }));
  autoUpdater.on('download-progress', p => set({ ...updateState, state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', i => {
    set({ state: 'ready', version: i.version });
    if (Notification.isSupported()) {
      const n = new Notification({ title: `BullShitMails v${i.version} の準備ができました`, body: 'アプリの「再起動して更新」を押すか、次に終了したときに更新されます' });
      n.on('click', showWindow);
      n.show();
    }
  });
  autoUpdater.on('error', e => set({ state: 'error', message: String(e && e.message || e).slice(0, 200) }));
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 15 * 1000);
  setInterval(check, 4 * 60 * 60 * 1000);
  ipcMain.handle('update:check', async () => { await check(); return updateState; });
  ipcMain.handle('update:install', () => { quitting = true; autoUpdater.quitAndInstall(false, true); return true; });
}

app.setAppUserModelId('com.pandy.bullshitmails');
app.commandLine.appendSwitch('lang', 'ja-JP'); // 日付・時刻の入力欄を日本語・24時間表記に
if (process.env.BSM_USERDATA) app.setPath('userData', process.env.BSM_USERDATA); // テスト用

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let win = null;
let tray = null;
let store = null;
let manager = null;
let gcal = null;
let quitting = false;
let trayHintShown = false;

const ASSETS = path.join(__dirname, 'assets');
const SMOKE = process.env.BSM_SMOKE === '1';

function cryptoAdapter() {
  return {
    encrypt: s => (safeStorage.isEncryptionAvailable() ? 'enc:' + safeStorage.encryptString(s).toString('base64') : 'plain:' + Buffer.from(s).toString('base64')),
    decrypt: s => {
      if (s.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(s.slice(4), 'base64'));
      return Buffer.from(s.replace(/^plain:/, ''), 'base64').toString();
    }
  };
}

function send(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
}

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111214' : '#F6F6F3',
    title: 'BullShitMails',
    icon: path.join(ASSETS, 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.once('ready-to-show', () => win.show());

  // メール内のリンクは既定のブラウザで開く
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) { e.preventDefault(); if (/^(https?|mailto):/i.test(url)) shell.openExternal(url); }
  });

  win.on('close', e => {
    if (!quitting && store.getSettings().minimizeToTray) {
      e.preventDefault();
      win.hide();
      if (!trayHintShown && Notification.isSupported()) {
        trayHintShown = true;
        new Notification({ title: 'BullShitMails はトレイで受信を続けています', body: '終了するときはトレイのアイコンを右クリック →「終了」', silent: true }).show();
      }
    }
  });
  win.on('closed', () => { win = null; });
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(ASSETS, 'tray.png'));
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
  tray.setToolTip('BullShitMails');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '開く', click: showWindow },
    { label: '受信を確認', click: () => manager.refreshAll() },
    { type: 'separator' },
    { label: '終了', click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on('click', showWindow);
}

function notifyNew({ accountId, inbox, moved }) {
  const settings = store.getSettings();
  const acc = store.listAccounts().find(a => a.id === accountId);
  const label = acc ? (acc.label || acc.email) : '';
  const recent = m => Date.now() - new Date(m.date).getTime() < 15 * 60 * 1000;

  // 認証コードは振り分け先に関係なく最優先で知らせる
  const otpMail = [...inbox, ...moved].filter(m => m.otp && recent(m)).sort((a, b) => new Date(b.date) - new Date(a.date))[0];
  if (otpMail) {
    const digits = otpMail.otp.replace(/\s/g, '');
    if (settings.autoCopyOtp) { clipboard.writeText(digits); send('otp-copied', { code: otpMail.otp, uid: otpMail.uid, accountId }); }
    if (settings.notifications && Notification.isSupported()) {
      const n = new Notification({
        title: `認証コード ${otpMail.otp}${settings.autoCopyOtp ? '（コピー済み）' : ''}`,
        body: `${otpMail.from.name || otpMail.from.address}｜${otpMail.subject}`,
        urgency: 'critical'
      });
      n.on('click', () => { clipboard.writeText(digits); showWindow(); send('open-message', otpMail); });
      n.show();
    }
  }
  if (!settings.notifications || !Notification.isSupported()) return;
  const rest = inbox.filter(m => m !== otpMail && recent(m));
  if (rest.length === 0) return;
  if (rest.length > 3) {
    const n = new Notification({ title: `${label}：新着 ${rest.length} 件`, body: rest.slice(0, 3).map(m => m.subject).join(' / ') });
    n.on('click', showWindow);
    n.show();
    return;
  }
  for (const m of rest) {
    const n = new Notification({ title: m.from.name || m.from.address, body: m.subject, subtitle: label });
    n.on('click', () => { showWindow(); send('open-message', m); });
    n.show();
  }
}

function registerIpc() {
  const handle = (ch, fn) => ipcMain.handle(ch, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  handle('update:state', () => updateState);
  handle('app:init', () => ({
    version: app.getVersion(),
    packaged: app.isPackaged,
    accounts: store.listAccounts(),
    rules: store.listRules(),
    settings: store.getSettings(),
    statuses: manager.statuses()
  }));

  handle('account:detect', email => manager.detect(email));
  handle('account:save', async acc => { const a = await manager.saveAccount(acc); return { account: a, accounts: store.listAccounts() }; });
  handle('account:remove', async id => { await manager.removeAccount(id); return store.listAccounts(); });
  handle('account:reorder', ids => { store.reorderAccounts(ids); return store.listAccounts(); });

  handle('mail:list', (accountId, mailbox, opts) => manager.listMessages(accountId, mailbox, opts));
  handle('mail:unified', () => manager.unifiedInbox());
  handle('mail:mailboxes', async accountId => {
    const c = manager.conn(accountId);
    return c.mailboxes.length ? c.mailboxes : c.refreshMailboxes();
  });
  handle('mail:get', async (accountId, mailbox, uid) => {
    if (process.env.BSM_SLOW) await new Promise(r => setTimeout(r, Number(process.env.BSM_SLOW))); // テスト用
    return manager.conn(accountId).getMessage(mailbox, uid);
  });
  handle('mail:setSeen', (accountId, mailbox, uid, seen) => manager.conn(accountId).setSeen(mailbox, uid, seen));
  handle('mail:move', (accountId, mailbox, uid, dest) => manager.conn(accountId).move(mailbox, uid, dest));
  handle('mail:archive', (accountId, mailbox, uid) => manager.conn(accountId).archive(mailbox, uid));
  handle('mail:trash', (accountId, mailbox, uid) => manager.conn(accountId).trash(mailbox, uid));
  handle('mail:search', (accountId, mailbox, q) => manager.conn(accountId).search(mailbox, q));
  handle('mail:refreshAll', () => manager.refreshAll());
  handle('mail:send', (accountId, draft) => manager.send(accountId, draft));
  handle('mail:prefetch', (accountId, mailbox, uids) => { manager.prefetch(accountId, mailbox, uids); return true; });
  handle('mail:markAllRead', (accountId, mailbox) => manager.markAllRead(accountId, mailbox));
  handle('folder:delete', async (accountId, mailbox, mode) => {
    const n = await manager.deleteFolder(accountId, mailbox, mode);
    return { count: n, rules: store.listRules() };
  });
  handle('folder:move', async (accountId, path, parent) => {
    const r = await manager.moveFolder(accountId, path, parent);
    return { ...r, rules: store.listRules() };
  });
  // ---- Googleカレンダー ----
  handle('gcal:status', () => gcal.status());
  handle('gcal:saveClient', (id, secret) => gcal.saveClient(id, secret));
  handle('gcal:signIn', () => gcal.signIn());
  handle('gcal:cancelSignIn', () => { if (gcal.pendingAuth) gcal.pendingAuth.cancel(); return true; });
  handle('gcal:signOut', () => gcal.signOut());
  handle('gcal:calendars', () => gcal.listCalendars());
  handle('gcal:events', async (ids, timeMin, timeMax) => {
    if (process.env.BSM_SLOW_CAL) await new Promise(r => setTimeout(r, Number(process.env.BSM_SLOW_CAL))); // テスト用
    return gcal.listEvents(ids, timeMin, timeMax);
  });
  handle('gcal:create', (ev, opts) => gcal.createEvent(ev, opts || {}));
  handle('gcal:update', (ev, opts) => gcal.updateEvent(ev, opts || {}));
  handle('gcal:move', (ev, opts) => gcal.moveEvent(ev, opts || {}));
  handle('gcal:delete', (ev, opts) => gcal.deleteEvent(ev, opts || {}));
  handle('gcal:color', ev => gcal.setEventColor(ev));
  handle('gcal:setHidden', ids => gcal.setConfig({ hidden: ids }).hidden);
  handle('mail:createFolder', async (accountId, name) => { const c = manager.conn(accountId); await c.ensureFolder(name); return c.mailboxes; });

  handle('dialog:pickFiles', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
    return r.canceled ? [] : r.filePaths.map(p => ({ path: p, name: path.basename(p), size: fs.statSync(p).size }));
  });
  handle('attachment:save', async (accountId, mailbox, uid, index) => {
    const a = await manager.conn(accountId).getAttachment(mailbox, uid, index);
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), a.filename.replace(/[\\/:*?"<>|]/g, '_')) });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, a.content);
    shell.showItemInFolder(r.filePath);
    return r.filePath;
  });

  handle('rule:save', async (rule, opts) => { const r = await manager.saveRule(rule, opts); return { ...r, rules: store.listRules() }; });
  handle('rule:remove', id => { store.removeRule(id); return store.listRules(); });
  handle('rule:count', rule => manager.countRuleMatches(rule));
  handle('rule:reorder', ids => { store.data.rules.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)); store.save(); return store.listRules(); });

  handle('settings:set', patch => {
    const s = store.setSettings(patch);
    // 画面ごとにテーマを持つので、OS側の判定（自動）は常にWindowsの設定に従わせ、明示指定は画面側で切り替える
    if ('theme' in patch || 'themeMail' in patch || 'themeCalendar' in patch) nativeTheme.themeSource = 'system';
    if ('launchAtLogin' in patch) app.setLoginItemSettings({ openAtLogin: !!patch.launchAtLogin, args: ['--hidden'] });
    return s;
  });
  handle('clipboard:write', text => { clipboard.writeText(String(text)); return true; });
  handle('shell:open', url => { if (/^(https?|mailto):/i.test(url)) shell.openExternal(url); return true; });
}

app.on('second-instance', showWindow);

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'), cryptoAdapter());
  manager = new MailManager(store);
  gcal = new GoogleCalendar(store, url => shell.openExternal(url));
  gcal.on('status', s => send('gcal-status', s));
  nativeTheme.themeSource = 'system';
  manager.on('status', s => send('status', s));
  manager.on('mailbox', d => send('mailbox', d));
  manager.on('mailboxes', d => send('mailboxes', d));
  manager.on('new', d => { send('new', d); notifyNew(d); });
  registerIpc();
  setupAutoUpdate();
  createTray();
  if (!process.argv.includes('--hidden')) createWindow();
  manager.startAll();

  // スリープ復帰・ネットワーク復帰で即再接続
  powerMonitor.on('resume', () => setTimeout(() => manager.reconnectAll(), 3000));
  powerMonitor.on('unlock-screen', () => manager.refreshAll());

  if (SMOKE) require(process.env.BSM_SMOKE_SCRIPT || '../test/smoke')(win, app);
});

app.on('window-all-closed', () => { /* トレイに常駐 */ });
app.on('before-quit', () => { quitting = true; manager && manager.stopAll(); });
