'use strict';
const { app, BrowserWindow, ipcMain, Notification, Tray, Menu, nativeImage, safeStorage, shell, dialog, clipboard, powerMonitor, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const { createService } = require('./service');

const APP_NAME = 'BullShitJobs';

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
      const n = new Notification({ title: `${APP_NAME} v${i.version} の準備ができました`, body: 'アプリの「再起動して更新」を押すか、次に終了したときに更新されます' });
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
// アプリ名を BullShitMails → BullShitJobs に変えても、アカウントや設定はこれまでのフォルダのまま使う
app.setName(APP_NAME);
app.setPath('userData', process.env.BSM_USERDATA || path.join(app.getPath('appData'), 'BullShitMails'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let win = null;
let tray = null;
let store = null;
let manager = null;
let gcal = null;
let service = null;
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

const MOBILE_TEST = process.env.BSM_MOBILE === '1'; // スマホ画面の確認用（Pixel 8 と同じ 412×915）

function createWindow() {
  win = new BrowserWindow({
    width: MOBILE_TEST ? 412 : 1360,
    height: MOBILE_TEST ? 915 : 860,
    minWidth: MOBILE_TEST ? 320 : 980,
    minHeight: MOBILE_TEST ? 560 : 640,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111214' : '#F6F6F3',
    title: APP_NAME,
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
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), MOBILE_TEST ? { query: { mobile: '1' } } : undefined);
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
        new Notification({ title: `${APP_NAME} はトレイで受信を続けています`, body: '終了するときはトレイのアイコンを右クリック →「終了」', silent: true }).show();
      }
    }
  });
  win.on('closed', () => { win = null; });
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(ASSETS, 'tray.png'));
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
  tray.setToolTip(APP_NAME);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '開く', click: showWindow },
    { label: '受信を確認', click: () => manager.refreshAll() },
    { type: 'separator' },
    { label: '終了', click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on('click', showWindow);
}

function notifyNew(d) {
  const plan = service.planNotifications(d);
  if (plan.copy) { clipboard.writeText(plan.copy); send('otp-copied', { code: plan.otp.otp, uid: plan.otp.uid, accountId: d.accountId }); }
  if (!Notification.isSupported()) return;
  for (const it of plan.items) {
    const n = new Notification({ title: it.title, body: it.body, subtitle: it.subtitle, urgency: it.otp ? 'critical' : undefined });
    n.on('click', () => {
      if (it.otp) clipboard.writeText(it.otp.replace(/\s/g, ''));
      showWindow();
      if (it.message) send('open-message', it.message);
    });
    n.show();
  }
}

function registerIpc() {
  const handle = (ch, fn) => ipcMain.handle(ch, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  // PC・スマホ共通の処理
  const PC_OVERRIDES = new Set(['settings:set']); // PC版で中身を足すもの（下で登録）
  for (const [ch, fn] of Object.entries(service.handlers)) if (!PC_OVERRIDES.has(ch)) handle(ch, fn);

  // ---- ここから PC 版だけの処理 ----
  handle('update:state', () => updateState);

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
  handle('file:saveText', async (name, text) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), String(name).replace(/[\\/:*?"<>|]/g, '_')) });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, String(text));
    shell.showItemInFolder(r.filePath);
    return r.filePath;
  });
  handle('config:exportFile', async () => {
    const data = service.handlers['config:export']();
    const stamp = new Date().toISOString().slice(0, 10);
    const r = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('documents'), `BullShitJobs-設定-${stamp}.json`),
      filters: [{ name: 'BullShitJobs 設定', extensions: ['json'] }]
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, JSON.stringify(data, null, 2));
    shell.showItemInFolder(r.filePath);
    return { path: r.filePath, accounts: data.accounts.length, rules: data.rules.length };
  });
  handle('config:importFile', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'BullShitJobs 設定', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    return service.handlers['config:import'](JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')));
  });
  handle('settings:set', patch => {
    const s = service.handlers['settings:set'](patch);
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
  service = createService({
    dataDir: app.getPath('userData'),
    crypto: cryptoAdapter(),
    version: app.getVersion(),
    packaged: app.isPackaged,
    platform: process.platform,
    emit: send,
    openExternal: url => shell.openExternal(url)
  });
  ({ store, manager, gcal } = service);
  nativeTheme.themeSource = 'system';
  manager.on('new', notifyNew);
  registerIpc();
  // 名前変更でアプリの場所が変わっても、ログイン時起動を引き継ぐ
  if (app.isPackaged && store.getSettings().launchAtLogin) app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] });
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
