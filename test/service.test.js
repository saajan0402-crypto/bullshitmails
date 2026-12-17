'use strict';
// 共通処理（PC・スマホ共用）のテスト：設定の書き出し/読み込み、パスワード未入力、フォルダ名変更、base64添付
const fs = require('fs'); const os = require('os'); const path = require('path');
const { ImapFlow } = require('imapflow');
const { SMTPServer } = require('smtp-server');
const { simpleParser } = require('mailparser');
const { createService } = require('../app/service');
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exitCode = 1; } else console.log('✓ ' + m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 6000) => { for (let i = 0; i < ms / 100; i++) { if (await f()) return true; await sleep(100); } return false; };

(async () => {
  fs.rmSync('/tmp/dv/mail/me@test.local', { recursive: true, force: true });
  const inj = new ImapFlow({ host: '127.0.0.1', port: 1143, secure: false, auth: { user: 'me@test.local', pass: 'secret' }, logger: false });
  await inj.connect();
  await inj.mailboxCreate('取引先').catch(() => {});
  await inj.mailboxCreate('取引先/A社').catch(() => {});
  await inj.logout();

  let received = null;
  const smtp = new SMTPServer({ authOptional: true, disabledCommands: ['STARTTLS'], allowInsecureAuth: true, onAuth(_a, _s, cb) { cb(null, { user: 1 }); }, onData(stream, _s, cb) { const ch = []; stream.on('data', c => ch.push(c)); stream.on('end', () => { received = Buffer.concat(ch); cb(); }); } });
  await new Promise(r => smtp.listen(2526, '127.0.0.1', r));

  const events = [];
  const mk = dir => createService({ dataDir: dir, version: '9.9.9', platform: 'test', emit: (ch, d) => events.push([ch, d]), openExternal: () => {} });
  const pcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsj-pc-'));
  const pc = mk(pcDir);
  const imap = { host: '127.0.0.1', port: 1143, secure: false };
  const { account } = await pc.call('account:save', [{ email: 'me@test.local', username: 'me@test.local', password: 'secret', label: '仕事用', color: '#000', imap, smtp: { host: '127.0.0.1', port: 2526, secure: false, insecure: true } }]);
  ok(await until(() => pc.manager.statuses()[0].state === 'online'), 'PC側：接続できる');
  await pc.call('rule:save', [{ folder: '取引先/A社', conditions: [{ field: 'fromDomain', value: 'a-sha.example' }], accountIds: [account.id] }]);
  pc.store.setSecret('google.clientSecret', 'SECRET-XYZ');
  pc.store.setSettings({ google: { clientId: '123-abc.apps.googleusercontent.com', hidden: ['holiday'] }, showPreview: true, themeCalendar: 'dark' });

  // ---- 書き出し ----
  const exp = await pc.call('config:export');
  const text = JSON.stringify(exp);
  ok(exp.kind === 'bullshitjobs-settings' && exp.accounts.length === 1 && exp.rules.length === 1, '書き出し：アカウントとルールが入る');
  ok(!text.includes('secret') && !text.includes('SECRET-XYZ') && !('secret' in exp.accounts[0]), '書き出し：パスワード・シークレットは含まない');
  ok(exp.google.clientId === '123-abc.apps.googleusercontent.com', '書き出し：GoogleのクライアントIDは入る（シークレットは入らない）');

  // ---- スマホ側で読み込み ----
  const phDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsj-phone-'));
  const phone = mk(phDir);
  phone.start();
  let bad = null;
  try { await phone.call('config:import', [{ foo: 1 }]); } catch (e) { bad = e.message; }
  ok(bad && bad.includes('設定ファイルではありません'), '読み込み：違うファイルは断る');
  const imp = await phone.call('config:import', [JSON.parse(text)]);
  ok(imp.accountCount === 1 && imp.ruleCount === 1 && imp.needsPassword, '読み込み：アカウント1件・ルール1件');
  ok(imp.rules[0].accountIds[0] === account.id && imp.settings.showPreview === true && imp.settings.themeCalendar === 'dark', '読み込み：ルールと表示設定も引き継ぐ');
  ok(imp.settings.google.clientId === '123-abc.apps.googleusercontent.com' && !phone.store.getSecret('google.clientSecret'), '読み込み：クライアントIDだけ入り、シークレットは空');
  const st = phone.manager.statuses().find(s => s.accountId === account.id);
  ok(st && st.state === 'needs-password', '読み込み直後は「パスワード未入力」で接続しない');

  // 同じファイルをもう一度読んでも重複しない
  const imp2 = await phone.call('config:import', [JSON.parse(text)]);
  ok(imp2.accountCount === 0 && imp2.accounts.length === 1 && imp2.rules.length === 1, 'もう一度読み込んでも重複しない');

  // パスワードを入れたら接続
  await phone.call('account:save', [{ id: account.id, password: 'secret' }]);
  ok(await until(() => phone.manager.statuses().find(s => s.accountId === account.id).state === 'online'), 'パスワードを入れると接続する');

  // ---- フォルダ名の変更（ルールの移動先も追従） ----
  await phone.call('mail:mailboxes', [account.id]);
  const r = await phone.call('folder:rename', [account.id, '取引先', '取引先さま']);
  const mbs = (await phone.call('mail:mailboxes', [account.id])).map(m => m.path);
  ok(mbs.includes('取引先さま') && mbs.includes('取引先さま/A社') && !mbs.includes('取引先'), 'フォルダ名を変更できる（子フォルダも一緒に）');
  ok(r.rules[0].folder === '取引先さま/A社', 'ルールの移動先も新しい名前に');
  let clash = null;
  await phone.call('mail:createFolder', [account.id, 'ニュース']);
  try { await phone.call('folder:rename', [account.id, 'ニュース', '取引先さま']); } catch (e) { clash = e.message; }
  ok(clash && clash.includes('すでにあります'), '同じ階層に同名があれば断る');
  await phone.call('folder:rename', [account.id, '取引先さま', '取引先']);

  // ---- スマホ版の添付（base64） ----
  await phone.call('mail:send', [account.id, { to: 'x@example.com', subject: '添付テスト', text: 'hi', attachments: [{ name: 'メモ.txt', base64: Buffer.from('こんにちは').toString('base64') }] }]);
  const parsed = await simpleParser(received);
  ok(parsed.attachments.length === 1 && parsed.attachments[0].filename === 'メモ.txt' && parsed.attachments[0].content.toString() === 'こんにちは', 'スマホ版の添付（中身を直接渡す）を送れる');

  // ---- 添付の取得（スマホ版は base64 で受け取る） ----
  const inj2 = new ImapFlow({ host: '127.0.0.1', port: 1143, secure: false, auth: { user: 'me@test.local', pass: 'secret' }, logger: false });
  await inj2.connect();
  await inj2.append('INBOX', received);
  await inj2.logout();
  await phone.call('mail:refreshAll');
  await sleep(500);
  const list = await phone.call('mail:list', [account.id, 'INBOX', { fresh: true }]);
  const m = list.find(x => x.subject === '添付テスト');
  const d = await phone.call('mail:get', [account.id, 'INBOX', m.uid]);
  const a = await phone.call('attachment:get', [account.id, 'INBOX', m.uid, d.attachments[0].index]);
  ok(a.filename === 'メモ.txt' && Buffer.from(a.base64, 'base64').toString() === 'こんにちは', '添付を base64 で取り出せる');

  // ---- お気に入り（\\Flagged） ----
  ok(m.flagged === false, 'お気に入り：最初は付いていない');
  await phone.call('mail:setFlagged', [account.id, 'INBOX', m.uid, true]);
  const fl = await phone.call('mail:flagged', [account.id, 'INBOX']);
  const cached = (await phone.call('mail:list', [account.id, 'INBOX'])).find(x => x.uid === m.uid);
  ok(fl.length === 1 && fl[0].uid === m.uid && fl[0].flagged && cached.flagged, 'お気に入り：サーバーに付き、お気に入り一覧と手元の一覧に出る');
  const fresh2 = (await phone.call('mail:list', [account.id, 'INBOX', { fresh: true }])).find(x => x.uid === m.uid);
  ok(fresh2.flagged, 'お気に入り：受信し直しても残る（サーバーの印）');
  await phone.call('mail:setFlagged', [account.id, 'INBOX', m.uid, false]);
  ok((await phone.call('mail:flagged', [account.id, 'INBOX'])).length === 0, 'お気に入り：外せる');

  // ---- 通知の判断 ----
  const now = new Date().toISOString();
  const otpMsg = { uid: 9, date: now, otp: '482 913', subject: 'ログイン確認コード', from: { name: '認証センター', address: 'no-reply@x' } };
  const plan = phone.planNotifications({ accountId: account.id, inbox: [otpMsg, { uid: 10, date: now, subject: '普通', from: { address: 'a@b' } }], moved: [] });
  ok(plan.copy === '482913' && plan.items[0].title.startsWith('認証コード 482 913') && plan.items.length === 2, '通知：認証コードは最優先でコピー＋通知');

  ok(events.some(([ch]) => ch === 'status'), '画面へのイベントも流れる');
  ok(typeof (await phone.call('app:init')).platform === 'string', 'app:init に platform が入る');
  let unk = null;
  try { await phone.call('nope:x'); } catch (e) { unk = e.message; }
  ok(unk && unk.includes('未対応'), '知らない操作はエラーにする');

  await pc.stop(); await phone.stop();
  smtp.close();
  console.log(process.exitCode ? '\nFAILED' : '\nALL PASSED');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
