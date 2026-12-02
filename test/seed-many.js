'use strict';
// 動作の重さを測るため、受信トレイにメールを大量に入れる（node test/seed-many.js 300）
const { ImapFlow } = require('imapflow');
const MailComposer = require('nodemailer/lib/mail-composer');
(async () => {
  const n = Number(process.argv[2] || 300);
  const c = new ImapFlow({ host: '127.0.0.1', port: 1143, secure: false, auth: { user: 'me@test.local', pass: 'secret' }, logger: false });
  await c.connect();
  for (let i = 0; i < n; i++) {
    const raw = await new MailComposer({ from: `送信者${i % 37} <s${i % 37}@example.com>`, to: 'me@test.local', subject: `テストメール ${i} の件名（少し長めの件名で一覧の表示を確かめる）`,
      text: '本文です。'.repeat(40), date: new Date(Date.now() - i * 3600 * 1000) }).compile().build();
    await c.append('INBOX', raw, i % 3 ? ['\\Seen'] : []);
  }
  await c.logout();
  console.log('added', n);
})();
