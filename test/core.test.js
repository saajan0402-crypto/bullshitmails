'use strict';
// ローカルの Dovecot(127.0.0.1:1143) と簡易SMTPで、受信・振り分け・OTP・送信を確かめる
const fs = require('fs'); const os = require('os'); const path = require('path');
const { ImapFlow } = require('imapflow');
const { SMTPServer } = require('smtp-server');
const MailComposer = require('nodemailer/lib/mail-composer');
const ej = require('encoding-japanese');
const { Store } = require('../app/core/store');
const { MailManager } = require('../app/core/manager');

const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exitCode = 1; } else console.log('✓ ' + m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const build = opts => new MailComposer(opts).compile().build();

function jisMail(subject, body) {
  const b = Buffer.from(ej.convert(ej.stringToCode(body), { to: 'JIS', from: 'UNICODE' }));
  const s = Buffer.from(ej.convert(ej.stringToCode(subject), { to: 'JIS', from: 'UNICODE' })).toString('base64');
  return Buffer.concat([Buffer.from(`From: =?ISO-2022-JP?B?${Buffer.from(ej.convert(ej.stringToCode('サンプル銀行'), { to: 'JIS', from: 'UNICODE' })).toString('base64')}?= <noreply@bank.example>\r\nTo: me@test.local\r\nSubject: =?ISO-2022-JP?B?${s}?=\r\nDate: ${new Date().toUTCString()}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=ISO-2022-JP\r\nContent-Transfer-Encoding: 7bit\r\n\r\n`), b, Buffer.from('\r\n')]);
}

(async () => {
  // reset mailbox
  fs.rmSync('/tmp/dv/mail/me@test.local', { recursive: true, force: true });
  const received = [];
  const smtp = new SMTPServer({ authOptional: true, disabledCommands: ['STARTTLS'], onAuth(a, s, cb) { cb(null, { user: a.username }); },
    onData(stream, s, cb) { let d = ''; stream.on('data', c => d += c); stream.on('end', () => { received.push(d); cb(); }); } });
  await new Promise(r => smtp.listen(2525, '127.0.0.1', r));

  const inj = new ImapFlow({ host: '127.0.0.1', port: 1143, secure: false, auth: { user: 'me@test.local', pass: 'secret' }, logger: false });
  await inj.connect();
  const append = raw => inj.append('INBOX', raw);
  await append(await build({ from: '佐藤 美咲 <misaki@example.com>', to: 'me@test.local', subject: '来週の打ち合わせについて', text: 'お疲れさまです。来週火曜の打ち合わせですが、14:00 から 15:30 に変更になりました。' }));
  await append(await build({ from: 'サンプル決済 <billing@example-pay.jp>', to: 'me@test.local', subject: '10月分のご請求書', html: '<p>ご請求金額は <b>12,000円</b> です。</p><img src="https://tracker.example/x.png">' }));
  await append(await build({ from: 'サンプル決済 <billing@example-pay.jp>', to: 'me@test.local', subject: '11月分のご請求書', text: 'ご請求金額 15,000円', attachments: [{ filename: '請求書.pdf', content: Buffer.from('%PDF-1.4 test') }] }));
  await append(jisMail('ログイン確認', 'お客様の認証コードは 739201 です。'));
  await append(await build({ from: 'News <news@weekly.example>', to: 'me@test.local', subject: 'デザイン週報 #48', html: '<h1>今週のトピック</h1><p>色の話</p>' }));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsm-'));
  const store = new Store(dir);
  const mgr = new MailManager(store);
  const events = { new: [], status: [] };
  mgr.on('new', d => events.new.push({ ...d, at: Date.now() }));
  mgr.on('status', s => events.status.push(s));
  if (process.env.DEBUG) mgr.on('mailbox', d => console.log('  [mailbox]', d.mailbox, d.messages.length));

  const acc = await mgr.saveAccount({ email: 'me@test.local', password: 'secret', label: 'テスト', color: '#D9480F',
    imap: { host: '127.0.0.1', port: 1143, secure: false }, smtp: { host: '127.0.0.1', port: 2525, secure: false, insecure: true } });
  ok(acc && acc.id, 'アカウント保存（IMAP/SMTPの接続確認つき）');
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  ok(raw.accounts[0].secret !== 'secret' && !('password' in raw.accounts[0]), 'パスワードは平文で保存されない');

  for (let i = 0; i < 50 && mgr.statuses()[0].state !== 'online'; i++) await sleep(100);
  await sleep(800);
  ok(mgr.statuses()[0].state === 'online', '接続 online');
  let inbox = mgr.unifiedInbox();
  ok(inbox.length === 5, `受信トレイに5通（${inbox.length}）`);
  const jis = inbox.find(m => m.subject === 'ログイン確認');
  ok(jis && jis.from.name === 'サンプル銀行', 'ISO-2022-JP の件名・差出人をデコード');
  ok(jis && jis.preview.includes('739201'), `ISO-2022-JP 本文プレビュー: ${jis && jis.preview}`);
  ok(jis && jis.otp === '739 201', `既存メールから認証コード検出: ${jis && jis.otp}`);
  const html = inbox.find(m => m.subject === '10月分のご請求書');
  ok(html && html.preview.includes('12,000円') && !html.otp, 'HTMLメールのプレビュー（請求額はコード扱いしない）');
  ok(inbox.find(m => m.subject === '11月分のご請求書').hasAttachments, '添付ありを検出');
  ok(events.new.length === 0, '初回同期の既存メールは「新着通知」しない');

  // ルール（既存にも適用）
  const rule = { conditions: [{ field: 'from', value: 'billing@example-pay.jp' }], folder: '請求書・領収書' };
  ok(await mgr.countRuleMatches(rule) === 2, '該当件数のプレビュー = 2');
  const res = await mgr.saveRule(rule, { applyExisting: true });
  ok(res.moved === 2, `既存メールを振り分け: ${res.moved} 件`);
  await sleep(500);
  const conn = mgr.conn(acc.id);
  ok(conn.mailboxes.some(m => m.path === '請求書・領収書'), '日本語フォルダをサーバーに作成');
  const folderList = await mgr.listMessages(acc.id, '請求書・領収書', { fresh: true });
  ok(folderList.length === 2, `振り分け先フォルダに2通（${folderList.length}）`);
  ok(mgr.unifiedInbox().length === 3, `受信トレイ残り3通（${mgr.unifiedInbox().length}）`);

  // 新着（IDLE）: OTP
  let t0 = Date.now();
  await append(await build({ from: 'Example Service <no-reply@service.example>', to: 'me@test.local', subject: '【Example】ワンタイムパスワード', text: 'ワンタイムパスワード：482913\n有効期限は10分です。' }));
  for (let i = 0; i < 50 && events.new.length === 0; i++) await sleep(50);
  const ev = events.new[0];
  ok(ev && ev.inbox[0] && ev.inbox[0].otp === '482 913', `IDLEで新着を即時受信 → コード ${ev && ev.inbox[0] && ev.inbox[0].otp}（${ev ? ev.at - t0 : '-'}ms）`);

  // 新着: ルールで自動振り分け
  t0 = Date.now();
  await append(await build({ from: 'billing@example-pay.jp', to: 'me@test.local', subject: '12月分のご請求書', text: 'ご請求' }));
  for (let i = 0; i < 60 && events.new.length < 2; i++) await sleep(50);
  const ev2 = events.new[1];
  ok(ev2 && ev2.moved.length === 1 && ev2.inbox.length === 0, `届いた瞬間にフォルダへ振り分け（${ev2 ? ev2.at - t0 : '-'}ms）`);
  ok(mgr.unifiedInbox().every(m => m.subject !== '12月分のご請求書'), '振り分けたメールは受信トレイに出ない');

  // 本文
  const msg = await conn.getMessage('請求書・領収書', folderList.find(m => m.subject === '11月分のご請求書').uid);
  ok(msg.attachments.length === 1 && msg.attachments[0].filename === '請求書.pdf', '添付ファイル名（日本語）');
  const att = await conn.getAttachment('請求書・領収書', msg.uid, msg.attachments[0].index);
  ok(att.content.toString().startsWith('%PDF'), '添付ファイルを取り出せる');
  const htmlMsg = await conn.getMessage('請求書・領収書', folderList.find(m => m.subject === '10月分のご請求書').uid);
  ok(htmlMsg.html && htmlMsg.html.includes('tracker.example'), 'HTML本文を取得');

  // 強制受信
  await mgr.refreshAll();
  ok(mgr.statuses()[0].lastChecked, '「受信を確認」で lastChecked 更新');

  // 送信
  await mgr.send(acc.id, { to: 'friend@example.com', subject: 'テスト送信', text: 'こんにちは' });
  await sleep(700);
  ok(received.length === 1 && received[0].includes('friend@example.com'), 'SMTPで送信');
  await conn.refreshMailboxes();
  const sent = await mgr.listMessages(acc.id, 'Sent', { fresh: true });
  ok(sent.length === 1 && sent[0].subject === 'テスト送信', '送信済みフォルダに保存');

  // 検索
  const found = await conn.search('INBOX', '打ち合わせ');
  ok(found.length === 1, `検索（日本語）: ${found.length} 件`);

  // アーカイブ・削除
  inbox = mgr.unifiedInbox();
  const weekly = inbox.find(m => m.subject.startsWith('デザイン週報'));
  await conn.archive('INBOX', weekly.uid);
  const misaki = mgr.unifiedInbox().find(m => m.subject === '来週の打ち合わせについて');
  await conn.trash('INBOX', misaki.uid);
  await sleep(400);
  const trash = await mgr.listMessages(acc.id, 'Trash', { fresh: true });
  const archive = await mgr.listMessages(acc.id, 'Archive', { fresh: true });
  ok(trash.length === 1 && archive.length === 1, 'アーカイブ・ゴミ箱へ移動');

  // 再接続
  await conn.restart();
  for (let i = 0; i < 50 && mgr.statuses()[0].state !== 'online'; i++) await sleep(100);
  ok(mgr.statuses()[0].state === 'online', '再接続できる');

  await mgr.stopAll(); await inj.logout(); smtp.close();
  console.log(process.exitCode ? '\nFAILED' : '\nALL PASSED');
  process.exit();
})().catch(e => { console.error(e); process.exit(1); });
