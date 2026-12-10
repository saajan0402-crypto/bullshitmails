'use strict';
// ゲスト入力の候補（過去の予定のゲスト・メールでやりとりした人）のテスト
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Contacts } = require('../app/core/contacts');

let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); console.log('✓ ' + name); pass++; } catch (e) { console.log('✗ ' + name + '\n  ' + e.message); fail++; } };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contacts-'));
  const now = Date.now(), day = 86400000, iso = d => new Date(now - d * day).toISOString();
  const acc = path.join(dir, 'a1'); fs.mkdirSync(acc, { recursive: true });
  const box = name => path.join(acc, Buffer.from(name).toString('base64url') + '.json');
  fs.writeFileSync(box('INBOX'), JSON.stringify({ messages: [
    { date: iso(2), from: { name: '佐藤 健', address: 'sato@example.com' }, to: [{ address: 'me@example.com' }], cc: [] },
    { date: iso(3), from: { name: 'Amazon', address: 'no-reply@amazon.co.jp' }, to: [], cc: [] },
    { date: iso(400), from: { name: '昔の人', address: 'old@example.com' }, to: [], cc: [] }
  ] }));
  fs.writeFileSync(box('Sent'), JSON.stringify({ messages: [
    { date: iso(1), from: { address: 'me@example.com' }, to: [{ name: 'Suzuki Misaki', address: 'misaki@client.jp' }], cc: [{ name: '', address: 'saajan0402@gmail.com' }] }
  ] }));
  const store = { cacheDir: dir, listAccounts: () => [{ email: 'me@example.com' }] };
  const events = [
    { start: iso(5), organizerSelf: true, guests: [{ email: 'saajan0402@gmail.com', name: 'Saajan' }, { email: 'room@resource.calendar.google.com' }] },
    { start: iso(12), organizerSelf: true, guests: [{ email: 'saajan0402@gmail.com', name: 'Saajan' }, { email: 'sato@example.com', name: '佐藤 健' }] },
    { start: iso(30), organizerSelf: false, guests: [{ email: 'me@example.com' }, { email: 'kawaguchi@hakoniwa.jp', name: '川口 真史' }] }
  ];
  const gcal = { status: () => ({ connected: true, email: 'me@example.com' }), listCalendars: async () => [{ id: 'p', writable: true }], listEvents: async () => events };
  const c = new Contacts(store, gcal);

  await t('「s」で予測：よく予定に呼ぶ人が先頭', async () => {
    const r = await c.suggest('s', []);
    assert.strictEqual(r[0].email, 'saajan0402@gmail.com');
    assert.strictEqual(r[0].name, 'Saajan'); assert.strictEqual(r[0].meetings, 2);
    assert.ok(r.some(x => x.email === 'sato@example.com'));
  });
  await t('名前でも探せる（日本語・ローマ字）', async () => {
    assert.strictEqual((await c.suggest('佐藤', []))[0].email, 'sato@example.com');
    assert.strictEqual((await c.suggest('misa', []))[0].email, 'misaki@client.jp');
    assert.strictEqual((await c.suggest('川口', []))[0].email, 'kawaguchi@hakoniwa.jp');
  });
  await t('自分・会議室・no-reply は出さない／入れ済みのゲストも出さない', async () => {
    const all = await c.suggest('', [], 50);
    assert.ok(!all.some(x => /me@example|resource\.calendar|no-reply/.test(x.email)));
    const r = await c.suggest('sa', ['saajan0402@gmail.com']);
    assert.ok(!r.some(x => x.email === 'saajan0402@gmail.com'));
    assert.strictEqual((await c.suggest('amazon', [])).length, 0);
    assert.ok(!(await c.suggest('x', [])).some(x => x.email === 'misaki@client.jp')); // 1文字は先頭だけ（途中に含むだけの人は出さない）
  });
  await t('空のときは予定に呼んだことのある人（よく招待する人）', async () => {
    const r = await c.suggest('', []);
    assert.deepStrictEqual(r.map(x => x.email).slice(0, 2), ['saajan0402@gmail.com', 'sato@example.com']);
    assert.ok(r.every(x => x.meetings > 0));
  });
  await t('カレンダーにつないでいなくてもメールだけで候補が出る', async () => {
    const c2 = new Contacts(store, { status: () => ({ connected: false }) });
    assert.strictEqual((await c2.suggest('misaki', []))[0].email, 'misaki@client.jp');
  });
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
