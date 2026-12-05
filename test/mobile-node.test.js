'use strict';
// スマホ版のNode側（dist-mobile/nodejs/main.js）を、偽の bridge と偽の常駐サービスで動かすテスト
//   先に node scripts/build-mobile.mjs を実行しておく
const fs = require('fs'); const os = require('os'); const path = require('path'); const net = require('net');
const Module = require('module');
const EventEmitter = require('events');
const { ImapFlow } = require('imapflow');
const { SMTPServer } = require('smtp-server');
const MailComposer = require('nodemailer/lib/mail-composer');
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exitCode = 1; } else console.log('✓ ' + m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 8000) => { for (let i = 0; i < ms / 100; i++) { if (await f()) return true; await sleep(100); } return false; };

// ---- 偽の bridge ----
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsj-android-'));
const channel = new EventEmitter();
const fromNode = [];
channel.post = (name, data) => fromNode.push({ name, data });
const appEv = new EventEmitter();
const bridge = { channel, app: Object.assign(appEv, { datadir: () => dataDir }) };
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, ...rest) { return req === 'bridge' ? 'bridge' : origResolve.call(this, req, ...rest); };
require.cache.bridge = { id: 'bridge', filename: 'bridge', loaded: true, exports: bridge };

let seq = 0;
function call(ch, ...args) {
  const id = ++seq;
  channel.emit('call', JSON.parse(JSON.stringify({ id, ch, args }))); // 本物の bridge と同じく JSON で受け渡す（undefined は null になる）
  return until(() => fromNode.some(m => m.name === 'reply' && m.data.id === id), 15000).then(() => {
    const r = fromNode.find(m => m.name === 'reply' && m.data.id === id).data;
    if (!r.ok) throw new Error(r.error);
    return r.data;
  });
}

(async () => {
  const bundle = path.join(__dirname, '..', 'dist-mobile', 'nodejs', 'main.js');
  if (!fs.existsSync(bundle)) throw new Error('先に node scripts/build-mobile.mjs を実行してください');
  fs.rmSync('/tmp/dv/mail/me@test.local', { recursive: true, force: true });

  // ---- 偽の常駐サービス（Android 側） ----
  const token = 'tok-' + Math.random().toString(16).slice(2);
  const linkMsgs = [];
  let javaSock = null;
  const javaServer = net.createServer(s => {
    javaSock = s; let buf = '';
    s.setEncoding('utf8');
    s.on('data', c => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { linkMsgs.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  });
  await new Promise(r => javaServer.listen(0, '127.0.0.1', r));
  const port = javaServer.address().port;

  const smtp = new SMTPServer({ authOptional: true, disabledCommands: ['STARTTLS'], allowInsecureAuth: true, onAuth(_a, _s, cb) { cb(null, { user: 1 }); }, onData(st, _x, cb) { st.resume(); st.on('end', cb); } });
  await new Promise(r => smtp.listen(0, '127.0.0.1', r));
  const smtpPort = smtp.server.address().port;

  require(bundle);
  const masterKey = require('crypto').randomBytes(32).toString('base64');
  let r;
  let early = null;
  try { await call('app:init'); } catch (e) { early = e.message; }
  ok(early && early.includes('準備中'), '起動前の呼び出しは「準備中」で断る');
  r = await call('_init', { masterKey, version: '0.7.0', link: { port, token } });
  ok(r.already === false, '初回の起動');
  ok(await until(() => linkMsgs.some(m => m.type === 'hello' && m.token === token)), '常駐サービスにつながる（合言葉つき）');
  ok(await until(() => linkMsgs.some(m => m.type === 'status' && m.text.includes('アカウントが未登録'))), '常駐の通知に状態を出す');
  const init = await call('app:init');
  ok(init.platform === 'android' && init.version === '0.7.0' && init.accounts.length === 0, 'app:init（android）');

  // PC版で書き出したファイルを読み込む
  const exp = {
    kind: 'bullshitjobs-settings', version: 1, accounts: [{ id: 'acc1', email: 'me@test.local', username: 'me@test.local', label: '仕事用', color: '#000', provider: 'generic', imap: { host: '127.0.0.1', port: 1143, secure: false }, smtp: { host: '127.0.0.1', port: smtpPort, secure: false, insecure: true } }],
    rules: [{ id: 'r1', enabled: true, match: 'all', accountIds: ['acc1'], markRead: false, conditions: [{ field: 'fromDomain', value: 'news.example' }], folder: 'ニュース' }],
    settings: { autoCopyOtp: true, notifications: true }, google: { clientId: '' }
  };
  r = await call('config:import', exp);
  ok(r.accountCount === 1 && r.needsPassword, '設定ファイルを読み込める');
  await call('account:save', { id: 'acc1', password: 'secret' });
  const online = await until(async () => (await call('app:init')).statuses.some(s => s.state === 'online'), 10000);
  ok(online, 'パスワードを入れると受信を始める');
  const cfg = fs.readFileSync(path.join(dataDir, 'bullshitjobs', 'config.json'), 'utf8');
  ok(cfg.includes('"secret": "gcm:') && !/c2VjcmV0/.test(cfg), 'パスワードは端末の鍵で暗号化して保存（平文・base64ではない）');

  // 認証コードのメールが届く → 常駐サービスに通知＋コピーを頼む
  const inj = new ImapFlow({ host: '127.0.0.1', port: 1143, secure: false, auth: { user: 'me@test.local', pass: 'secret' }, logger: false });
  await inj.connect();
  const t0 = Date.now();
  await inj.append('INBOX', await new MailComposer({ from: 'サンプル銀行 <noreply@bank.example>', to: 'me@test.local', subject: 'ワンタイムパスワード', text: 'ワンタイムパスワードは 482913 です。' }).compile().build());
  ok(await until(() => linkMsgs.some(m => m.type === 'notify')), '新着を常駐サービスに知らせる');
  const n = linkMsgs.find(m => m.type === 'notify');
  console.log(`  届いてから通知まで ${Date.now() - t0}ms`);
  ok(n.copy === '482913' && n.items[0].otp === '482913' && n.items[0].title.includes('482 913'), '認証コードはコピー＋通知（コード入り）');
  ok(fromNode.some(m => m.name === 'event' && m.data.name === 'otp-copied'), '画面にも「コピーしました」を知らせる');
  ok(fromNode.some(m => m.name === 'event' && m.data.name === 'new'), '画面に新着イベントが流れる');

  // 定期チェック・回線の切り替え
  const before = fromNode.length;
  javaSock.write(JSON.stringify({ type: 'tick' }) + '\n');
  javaSock.write(JSON.stringify({ type: 'network' }) + '\n');
  ok(await until(async () => (await call('app:init')).statuses.some(s => s.state === 'online') && fromNode.length > before, 10000), '定期チェック・回線の切り替え後もつながる');

  // 画面を開き直したとき
  r = await call('_init', { masterKey, version: '0.7.0', link: { port, token } });
  ok(r.already === true, '画面を開き直しても二重に起動しない');

  // 常駐が止まっていたら画面側に通知を頼む
  javaSock.destroy(); javaServer.close();
  await sleep(300);
  fromNode.length = 0;
  await inj.append('INBOX', await new MailComposer({ from: 'a@b.example', to: 'me@test.local', subject: '常駐なしのとき', text: 'x' }).compile().build());
  ok(await until(() => fromNode.some(m => m.name === 'event' && m.data.name === 'notify')), '常駐が止まっているときは画面側に通知を頼む');
  await inj.logout();

  // Todo&Memo：画面からの受け渡しと同じ形（JSON）で同期できる
  const fake = require('./fake-todo');
  const tsrv = await fake.start({ seed: true });
  await call('todo:connect', tsrv.base);
  const synced = await call('todo:request', 'GET', '/api/sync?since=0', undefined);
  ok(synced.status === 200 && synced.data.tasks.length === 12, 'スマホ版でも Todo&Memo の同期ができる');
  tsrv.close();

  const mbs = await call('mail:mailboxes', 'acc1');
  ok(mbs.some(m => m.path === 'INBOX'), 'フォルダ一覧も取れる');
  const bs = await call('biz:status');
  ok(bs && bs.connected === false, 'スマホ版でも会社サーバーの接続状態を返す（未接続）');
  let bizErr = null; try { await call('biz:request', 'GET', '/api/me', null); } catch (e) { bizErr = e.message; }
  ok(bizErr && bizErr.includes('接続していません'), '未接続で会社サーバーを呼ぶと分かりやすいエラー');
  let unk = null; try { await call('nope'); } catch (e) { unk = e.message; }
  ok(unk && unk.includes('未対応'), '知らない操作はエラーで返す');

  console.log(process.exitCode ? '\nFAILED' : '\nALL PASSED');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
