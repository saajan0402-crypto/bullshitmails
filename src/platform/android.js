// スマホ版：画面（WebView）と、アプリ内の Node.js・Android 本体をつなぐ。
// PC版の preload.js と同じ形の window.bsm を用意するので、画面のコードはPC版と共通で動く。
import { registerPlugin } from '@capacitor/core';
import { Nodejs } from '@capawesome/capacitor-nodejs';
import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

const Native = registerPlugin('BsjNative');
const REPO = 'saajan0402-crypto/bullshitmails';
const EVENTS = ['status', 'new', 'mailbox', 'mailboxes', 'otp-copied', 'open-message', 'update', 'gcal-status'];

const listeners = new Map(); // event -> Set(cb)
const pending = new Map();   // id -> { resolve, reject }
let seq = 0;

function emitLocal(name, data) {
  const set = listeners.get(name);
  if (set) for (const cb of [...set]) { try { cb(data); } catch (e) { console.error(e); } }
}

async function call(ch, ...args) {
  const id = ++seq;
  const p = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  await Nodejs.send({ eventName: 'call', args: [{ id, ch, args }] });
  return p;
}

function waitNodeReady() {
  return new Promise(resolve => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    Nodejs.addListener('ready', finish);
    Nodejs.isReady().then(r => { if (r.ready) finish(); }).catch(() => {});
    const poll = setInterval(() => Nodejs.isReady().then(r => { if (r.ready) { clearInterval(poll); finish(); } }).catch(() => {}), 300);
    setTimeout(() => clearInterval(poll), 60000);
  });
}

// ---- ファイルを選ぶ（添付・設定ファイル） ----
function pickFile({ multiple = false, accept = '' } = {}) {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = multiple;
    if (accept) input.accept = accept;
    input.style.display = 'none';
    document.body.appendChild(input);
    let settled = false;
    input.addEventListener('change', () => { settled = true; resolve([...(input.files || [])]); input.remove(); });
    // キャンセル時（change が来ない）：画面に戻ってきたら空で返す
    const onFocus = () => setTimeout(() => { if (!settled) { resolve([]); input.remove(); } window.removeEventListener('focus', onFocus); }, 1200);
    window.addEventListener('focus', onFocus);
    input.click();
  });
}
const readBase64 = file => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

async function shareFile(filename, base64, title) {
  const safe = String(filename || 'file').replace(/[\\/:*?"<>|]/g, '_');
  const w = await Filesystem.writeFile({ path: `share/${Date.now()}-${safe}`, data: base64, directory: Directory.Cache, recursive: true });
  await Share.share({ title: title || safe, files: [w.uri], dialogTitle: '保存・共有する' });
  return w.uri;
}

// ---- 新しいバージョンの確認（GitHub Releases の APK） ----
let updateState = { state: 'idle' };
const verNum = v => String(v || '0').replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0).reduce((a, n) => a * 1000 + n, 0);
async function checkUpdate(current) {
  updateState = { state: 'checking' }; emitLocal('update', updateState);
  try {
    // 画面からは外部へ直接通信できない（CSP）ので、アプリ内の Node.js に問い合わせてもらう
    const rel = await call('app:latestRelease');
    updateState = rel.apkUrl && verNum(rel.version) > verNum(current)
      ? { state: 'available', version: rel.version, url: rel.apkUrl, page: rel.page }
      : { state: 'latest', checkedAt: new Date().toISOString() };
  } catch (e) {
    updateState = { state: 'error', message: e.message };
  }
  emitLocal('update', updateState);
  return updateState;
}

// ---- テーマに合わせてステータスバーの色を変える ----
function watchTheme() {
  const apply = () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    Native.setTheme({ dark }).catch(() => {});
  };
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  apply();
}

export async function installAndroidBridge() {
  // Node.js からの返事・イベント
  await Nodejs.addListener('message', ({ eventName, args }) => {
    const msg = args && args[0];
    if (eventName === 'reply') {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.data); else p.reject(new Error(msg.error));
    } else if (eventName === 'event') {
      const { name, data } = msg;
      if (name === 'open-url') Browser.open({ url: data }).catch(() => {});
      else if (name === 'gcal-status') { if (data && data.connected) Browser.close().catch(() => {}); emitLocal(name, data); }
      else if (name === 'notify') Native.notify(data).catch(() => {}); // 常駐していないとき
      else if (name === 'node-error') console.error('[node]', data);
      else emitLocal(name, data);
    }
  });

  await waitNodeReady();
  const info = await CapApp.getInfo().catch(() => ({ version: '0.0.0' }));
  const { key } = await Native.getMasterKey();
  let link = null;
  try { link = await Native.startService(); } catch (e) { console.warn('常駐サービスを開始できませんでした', e); }
  await call('_init', { masterKey: key, version: info.version, link });

  // 戻るボタン：開いている画面から順に閉じる。何もなければアプリを閉じる（受信は裏で続ける）
  CapApp.addListener('backButton', () => {
    if (!window.__bsjHandleBack || !window.__bsjHandleBack()) CapApp.minimizeApp();
  });
  CapApp.addListener('resume', () => { call('_resume').catch(() => {}); Native.startService().catch(() => {}); });

  window.bsm = {
    platform: 'android',
    init: () => call('app:init'),
    detect: email => call('account:detect', email),
    saveAccount: acc => call('account:save', acc),
    removeAccount: id => call('account:remove', id),
    reorderAccounts: ids => call('account:reorder', ids),
    list: (a, mb, opts) => call('mail:list', a, mb, opts),
    unified: () => call('mail:unified'),
    mailboxes: a => call('mail:mailboxes', a),
    get: (a, mb, uid) => call('mail:get', a, mb, uid),
    setSeen: (a, mb, uid, seen) => call('mail:setSeen', a, mb, uid, seen),
    setFlagged: (a, mb, uid, f) => call('mail:setFlagged', a, mb, uid, f),
    flagged: (a, mb) => call('mail:flagged', a, mb),
    move: (a, mb, uid, dest) => call('mail:move', a, mb, uid, dest),
    archive: (a, mb, uid) => call('mail:archive', a, mb, uid),
    trash: (a, mb, uid) => call('mail:trash', a, mb, uid),
    search: (a, mb, q) => call('mail:search', a, mb, q),
    refreshAll: () => call('mail:refreshAll'),
    send: (a, draft) => call('mail:send', a, draft),
    createFolder: (a, name) => call('mail:createFolder', a, name),
    prefetch: (a, mb, uids) => call('mail:prefetch', a, mb, uids),
    markAllRead: (a, mb) => call('mail:markAllRead', a, mb),
    deleteFolder: (a, mb, mode) => call('folder:delete', a, mb, mode),
    moveFolder: (a, p, parent) => call('folder:move', a, p, parent),
    renameFolder: (a, p, name) => call('folder:rename', a, p, name),
    pickFiles: async () => {
      const files = await pickFile({ multiple: true });
      return Promise.all(files.map(async f => ({ name: f.name, size: f.size, base64: await readBase64(f) })));
    },
    saveAttachment: async (a, mb, uid, index) => {
      const att = await call('attachment:get', a, mb, uid, index);
      return shareFile(att.filename, att.base64);
    },
    saveText: (name, text) => shareFile(name, btoa(unescape(encodeURIComponent(text)))),
    exportConfig: async () => {
      const data = await call('config:export');
      const stamp = new Date().toISOString().slice(0, 10);
      const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(data, null, 2))));
      await shareFile(`BullShitJobs-設定-${stamp}.json`, b64, 'BullShitJobs 設定');
      return { accounts: data.accounts.length, rules: data.rules.length };
    },
    importConfig: async () => {
      const [file] = await pickFile();
      if (!file) return null;
      let data;
      try { data = JSON.parse(await file.text()); } catch (e) { throw new Error('JSONファイルとして読めませんでした'); }
      return call('config:import', data);
    },
    saveRule: (rule, opts) => call('rule:save', rule, opts),
    removeRule: id => call('rule:remove', id),
    countRule: rule => call('rule:count', rule),
    reorderRules: ids => call('rule:reorder', ids),
    setSettings: patch => call('settings:set', patch),
    copy: text => Native.copyText({ text: String(text) }),
    openExternal: url => (/^https?:/i.test(url) ? Browser.open({ url }) : Promise.resolve(window.open(url, '_system'))),
    todo: {
      request: (method, path, body) => call('todo:request', method, path, body),
      upload: (base64, type) => call('todo:upload', base64, type),
      connect: url => call('todo:connect', url),
      disconnect: () => call('todo:disconnect'),
      useCompany: () => call('todo:useCompany')
    },
    biz: {
      status: () => call('biz:status'),
      check: url => call('biz:check', url),
      request: (method, path, body) => call('biz:request', method, path, body),
      setup: (url, info) => call('biz:setup', url, info),
      join: (url, code) => call('biz:join', url, code),
      disconnect: () => call('biz:disconnect'),
      shareGoogle: () => call('biz:shareGoogle'),
      readKintai: file => call('biz:readKintai', file)
    },
    gcal: {
      status: () => call('gcal:status'),
      saveClient: (id, secret) => call('gcal:saveClient', id, secret),
      signIn: () => call('gcal:signIn'),
      cancelSignIn: () => call('gcal:cancelSignIn'),
      signOut: () => call('gcal:signOut'),
      suggestGuests: (q, exclude) => call('contacts:suggest', q, exclude),
      warmGuests: () => call('contacts:warm'),
      useCompany: () => call('gcal:useCompany'),
      calendars: () => call('gcal:calendars'),
      events: (ids, a, b) => call('gcal:events', ids, a, b),
      create: (ev, o) => call('gcal:create', ev, o),
      update: (ev, o) => call('gcal:update', ev, o),
      move: (ev, o) => call('gcal:move', ev, o),
      remove: (ev, o) => call('gcal:delete', ev, o),
      color: ev => call('gcal:color', ev),
      setHidden: ids => call('gcal:setHidden', ids)
    },
    updateState: async () => updateState,
    checkUpdate: () => checkUpdate(info.version),
    // 更新のダウンロードはアプリ内ブラウザではなく普通の Chrome で（Custom Tabs だと止まることがあった）
    installUpdate: () => {
      const url = updateState.url || updateState.page || `https://github.com/${REPO}/releases/latest`;
      return Native.openInBrowser({ url }).catch(() => Browser.open({ url }));
    },
    native: {
      status: () => Native.status(),
      requestNotifications: () => Native.requestNotifications(),
      requestBatteryExemption: () => Native.requestBatteryExemption()
    },
    on: (event, cb) => {
      if (!EVENTS.includes(event)) return () => {};
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(cb);
      return () => listeners.get(event).delete(cb);
    }
  };

  watchTheme();
  // 初回は通知の許可を聞く（認証コードの通知のため）
  Native.requestNotifications().catch(() => {});
  setTimeout(() => checkUpdate(info.version), 8000);
}
