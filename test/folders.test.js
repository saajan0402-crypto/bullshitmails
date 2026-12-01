'use strict';
// 本文の高速化・先読み・全既読・フォルダ削除のテスト（ローカル Dovecot が必要）
const fs = require('fs'); const os = require('os'); const path = require('path');
const { ImapFlow } = require('imapflow');
const MailComposer = require('nodemailer/lib/mail-composer');
const { Store } = require('../app/core/store');
const { MailManager } = require('../app/core/manager');
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exitCode = 1; } else console.log('✓ ' + m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const build = o => new MailComposer(o).compile().build();

(async () => {
  fs.rmSync('/tmp/dv/mail/me@test.local', { recursive: true, force: true });
  const inj = new ImapFlow({ host: '127.0.0.1', port: 1143, secure: false, auth: { user: 'me@test.local', pass: 'secret' }, logger: false });
  await inj.connect();
  const big = Buffer.alloc(12 * 1024 * 1024, 7);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await inj.append('INBOX', await build({ from: 'a@example.com', to: 'me@test.local', subject: '重い添付つき', html: '<p>本文です <img src="cid:logo1"></p>', text: '本文です',
    attachments: [{ filename: 'logo.png', content: png, cid: 'logo1' }, { filename: '動画.bin', content: big }] }));
  for (let i = 0; i < 6; i++) await inj.append('INBOX', await build({ from: `user${i}@example.com`, to: 'me@test.local', subject: `普通のメール ${i}`, text: `こんにちは ${i}` }));
  await inj.mailboxCreate('取引先').catch(() => {});
  await inj.mailboxCreate('取引先/A社').catch(() => {});
  await inj.mailboxCreate('ニュース').catch(() => {});
  for (let i = 0; i < 3; i++) await inj.append('ニュース', await build({ from: 'news@example.com', to: 'me@test.local', subject: `週報 ${i}`, text: 'news' }));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsm-'));
  const store = new Store(dir);
  const mgr = new MailManager(store);
  const acc = await mgr.saveAccount({ email: 'me@test.local', password: 'secret', label: 'T', color: '#000', imap: { host: '127.0.0.1', port: 1143, secure: false }, smtp: { host: '127.0.0.1', port: 2525, secure: false, insecure: true } }).catch(e => null)
    || (store.upsertAccount({ id: 'x', email: 'me@test.local', password: 'secret', label: 'T', color: '#000', imap: { host: '127.0.0.1', port: 1143, secure: false }, smtp: { host: '127.0.0.1', port: 2525, secure: false } }), mgr.startAccount('x'), { id: 'x' });
  for (let i = 0; i < 50 && mgr.statuses()[0].state !== 'online'; i++) await sleep(100);
  await sleep(600);
  const c = mgr.conn(acc.id);
  const inbox = mgr.unifiedInbox();
  const heavy = inbox.find(m => m.subject === '重い添付つき');

  let t = Date.now();
  const d = await c.getMessage('INBOX', heavy.uid);
  const tHeavy = Date.now() - t;
  ok(d.html.includes('data:image/png;base64'), '埋め込み画像は本文に入る');
  ok(d.attachments.length === 1 && d.attachments[0].filename === '動画.bin' && String(d.attachments[0].index).startsWith('part:'), '重い添付は名前だけ（あとで取得）');
  t = Date.now();
  const full = await c.withReader('INBOX', cl => cl.fetchOne(String(heavy.uid), { source: true }, { uid: true }));
  await c.parseFull('INBOX', heavy.uid, full.source);
  const tFull = Date.now() - t;
  console.log(`  12MB添付メール：本文だけ ${tHeavy}ms / 以前の方法 ${tFull}ms（${(full.source.length / 1048576).toFixed(1)}MB 転送）※ローカルなので実回線ではさらに差が開きます`);
  ok(tHeavy < tFull, '重いメールは以前より速く開ける');
  const att = await c.getAttachment('INBOX', heavy.uid, d.attachments[0].index);
  ok(att.content.length === big.length, '添付は保存時に正しく取得できる');

  t = Date.now();
  await c.getMessage('INBOX', heavy.uid);
  ok(Date.now() - t < 5, `2回目はキャッシュから即表示（${Date.now() - t}ms）`);

  const normal = inbox.filter(m => m.subject.startsWith('普通'));
  mgr.prefetch(acc.id, 'INBOX', normal.map(m => m.uid));
  for (let i = 0; i < 40 && c.prefetching; i++) await sleep(50);
  t = Date.now();
  const p = await c.getMessage('INBOX', normal[3].uid);
  ok(Date.now() - t < 5 && p.text.includes('こんにちは'), `先読み済みのメールは即表示（${Date.now() - t}ms）`);
  ok(mgr.unifiedInbox().find(m => m.uid === normal[0].uid).seen === false, '先読みでは既読にならない');

  const n = await mgr.markAllRead(acc.id, 'INBOX');
  ok(n >= 6 && mgr.statuses()[0].unseen === 0, `受信トレイをすべて既読（${n} 件）`);
  const srv = await inj.status('INBOX', { unseen: true });
  ok(srv.unseen === 0, 'サーバー側も既読になっている');

  store.upsertRule({ id: 'r1', enabled: true, match: 'all', accountIds: [], conditions: [{ field: 'from', value: 'news@example.com' }], folder: 'ニュース' });
  const emptied = await mgr.deleteFolder(acc.id, 'ニュース', 'mails');
  const st1 = await inj.status('ニュース', { messages: true });
  ok(emptied === 3 && st1.messages === 0 && store.listRules().length === 1, 'フォルダ内のメールだけゴミ箱へ（フォルダ・ルールは残る）');
  const tr = await inj.status('Trash', { messages: true });
  ok(tr.messages === 3, 'ゴミ箱に3通');

  await inj.append('ニュース', await build({ from: 'news@example.com', to: 'me@test.local', subject: '残すメール', text: 'x' }));
  const before = (await inj.status('INBOX', { messages: true })).messages;
  await mgr.deleteFolder(acc.id, 'ニュース', 'folder');
  const list = await inj.list();
  const after = (await inj.status('INBOX', { messages: true })).messages;
  ok(!list.some(m => m.path === 'ニュース') && store.listRules().length === 0, 'フォルダと振り分けルールを削除');
  ok(after === before + 1, '中のメールは受信トレイに戻る');

  let err = null;
  try { await mgr.deleteFolder(acc.id, '取引先', 'folder'); } catch (e) { err = e.message; }
  ok(err && err.includes('中にフォルダ'), `子フォルダがある親は削除しない（${err}）`);

  // ドラッグ＆ドロップでの親子変更
  await inj.mailboxCreate('請求').catch(() => {});
  await inj.append('請求', await build({ from: 'b@example.com', to: 'me@test.local', subject: '請求メール', text: 'x' }));
  await c.refreshMailboxes();
  store.upsertRule({ id: 'r2', enabled: true, match: 'all', accountIds: [], conditions: [{ field: 'from', value: 'b@example.com' }], folder: '請求' });
  const mv = await mgr.moveFolder(acc.id, '請求', '取引先/A社');
  let names = (await inj.list()).map(m => m.path);
  ok(mv.to === '取引先/A社/請求' && names.includes('取引先/A社/請求') && !names.includes('請求'), `フォルダを別の親の下へ移動（${mv.to}）`);
  ok(store.listRules().find(r => r.id === 'r2').folder === '取引先/A社/請求', '振り分けルールの移動先も追従');
  ok((await inj.status('取引先/A社/請求', { messages: true })).messages === 1, '中のメールもそのまま');
  await mgr.moveFolder(acc.id, '取引先', null).catch(() => {});
  const mv2 = await mgr.moveFolder(acc.id, '取引先/A社', null);
  names = (await inj.list()).map(m => m.path);
  ok(mv2.to === 'A社' && names.includes('A社/請求') && store.listRules().find(r => r.id === 'r2').folder === 'A社/請求', '最上位へ移動（子フォルダとルールも一緒に）');
  let e2 = null;
  try { await mgr.moveFolder(acc.id, 'A社', 'A社/請求'); } catch (e) { e2 = e.message; }
  ok(e2 && e2.includes('自分の中'), '自分の子の中へは移動しない');

  // 同じ名前のフォルダへドロップ → 統合
  for (const f of ['倉庫', '倉庫/見積', '倉庫/見積/2025', '案件', '案件/見積', '案件/見積/2026']) await inj.mailboxCreate(f).catch(() => {});
  await inj.append('倉庫/見積', await build({ from: 'q@example.com', to: 'me@test.local', subject: '見積A', text: 'x' }));
  await inj.append('倉庫/見積/2025', await build({ from: 'q@example.com', to: 'me@test.local', subject: '見積2025', text: 'x' }));
  await inj.append('案件/見積', await build({ from: 'q@example.com', to: 'me@test.local', subject: '見積B', text: 'x' }));
  await c.refreshMailboxes();
  store.upsertRule({ id: 'm1', enabled: true, match: 'all', accountIds: [], conditions: [{ field: 'from', value: 'q@example.com' }], folder: '倉庫/見積' });
  store.upsertRule({ id: 'm2', enabled: true, match: 'all', accountIds: [], conditions: [{ field: 'from', value: 'Q@example.com' }], folder: '案件/見積' });
  store.upsertRule({ id: 'm3', enabled: true, match: 'all', accountIds: [], conditions: [{ field: 'subject', value: '2025' }], folder: '倉庫/見積/2025' });
  const mg = await mgr.moveFolder(acc.id, '倉庫/見積', '案件');
  names = (await inj.list()).map(m => m.path);
  ok(mg.merged && mg.count === 1, `同じ名前のフォルダに統合（メール ${mg.count} 件）`);
  ok(!names.includes('倉庫/見積') && names.includes('案件/見積/2025') && names.includes('案件/見積/2026'), '子フォルダも統合先へ（ないものは移動）');
  ok((await inj.status('案件/見積', { messages: true })).messages === 2 && (await inj.status('案件/見積/2025', { messages: true })).messages === 1, 'メールはすべて統合先に');
  const rs = store.listRules();
  ok(rs.filter(r => r.folder === '案件/見積').length === 1 && rs.find(r => r.id === 'm3').folder === '案件/見積/2025', `ルールも統合（重複は1つに・子フォルダのルールも追従）`);

  await mgr.stopAll(); await inj.logout();
  console.log(process.exitCode ? '\nFAILED' : '\nALL PASSED');
  process.exit();
})().catch(e => { console.error(e); process.exit(1); });
