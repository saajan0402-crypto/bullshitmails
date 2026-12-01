'use strict';
// スクリーンショット用のテストデータを作る
const fs = require('fs');
const { ImapFlow } = require('imapflow');
const MailComposer = require('nodemailer/lib/mail-composer');
const build = o => new MailComposer(o).compile().build();
const dir = process.argv[2];
(async () => {
  for (const u of ['me@test.local', 'work@test.local']) fs.rmSync('/tmp/dv/mail/' + u, { recursive: true, force: true });
  const mk = async (user, pass, mails, folders = []) => {
    const c = new ImapFlow({ host: '127.0.0.1', port: 1143, secure: false, auth: { user, pass }, logger: false });
    await c.connect();
    for (const f of folders) await c.mailboxCreate(f).catch(() => {});
    for (const [m, ago, box, flags] of mails) await c.append(box || 'INBOX', await build({ ...m, date: new Date(Date.now() - ago * 60000) }), flags || []);
    await c.logout();
  };
  await mk('me@test.local', 'secret', [
    [{ from: '田中 健 <ken@example.co.jp>', to: 'me@test.local', subject: 'Re: お見積もりの件', text: 'ご確認ありがとうございます。修正版を添付いたします。\nご査収のほどよろしくお願いいたします。', attachments: [{ filename: 'お見積書_v2.pdf', content: Buffer.from('%PDF') }] }, 60 * 26, null, ['\\Seen']],
    [{ from: '開発ツール通知 <notify@devtools.example>', to: 'me@test.local', subject: 'ビルドが完了しました', text: 'main ブランチのビルドが成功しました。' }, 60 * 30, null, ['\\Seen']],
    [{ from: 'サンプル決済サービス <billing@example-pay.jp>', to: 'me@test.local', subject: '11月分のご請求書', html: '<div style="font-family:sans-serif;max-width:560px"><h2 style="margin:0 0 12px">11月分のご請求</h2><p>いつもご利用ありがとうございます。<br>11月分のご請求金額は <b>¥12,000</b> です。</p><p><a href="https://example.com/invoice">請求書を確認する</a></p><img src="https://tracker.example/open.png" width="1" height="1"></div>' }, 190],
    [{ from: '佐藤 美咲 <misaki@example.com>', to: 'me@test.local', subject: '来週の打ち合わせについて', text: 'お疲れさまです。佐藤です。\n\n来週火曜の打ち合わせですが、先方の都合で 14:00 から 15:30 に変更になりました。\n場所は変わらず 3F 会議室です。\n\n資料は前日までに共有フォルダへ入れておきます。\nご確認よろしくお願いいたします。' }, 50],
    [{ from: 'サンプル銀行 <noreply@bank.example>', to: 'me@test.local', subject: 'ワンタイムパスワードのお知らせ', text: 'お客様のワンタイムパスワードは 482913 です。\n有効期限は発行から10分です。' }, 0.5]
  ], ['ニュースレター', 'クライアント', 'クライアント/A社', 'クライアント/B社', 'クライアント/B社/2025', '保管', '保管/請求書']);
  await mk('work@test.local', 'secret2', [
    [{ from: '山本 さくら <sakura@client.example>', to: 'work@test.local', subject: '素材の受け渡しについて', text: '素材一式をお送りします。' }, 120]
  ]);
  fs.mkdirSync(dir, { recursive: true });
  const acc = (id, email, pass, label, color) => ({ id, email, username: email, label, color, displayName: 'パンディ', provider: 'generic',
    imap: { host: '127.0.0.1', port: 1143, secure: false }, smtp: { host: '127.0.0.1', port: 2525, secure: false, insecure: true },
    secret: 'plain:' + Buffer.from(pass).toString('base64') });
  fs.writeFileSync(dir + '/config.json', JSON.stringify({
    accounts: [acc('a1', 'me@test.local', 'secret', 'Gmail', '#D9480F'), acc('a2', 'work@test.local', 'secret2', '仕事', '#1C7ED6'), acc('a3', 'work@test.local', 'secret2', '個人ドメイン', '#2B8A3E'), acc('a4', 'me@test.local', 'secret', 'サブGmail', '#7048E8')],
    rules: [{ id: 'r1', enabled: true, match: 'all', accountIds: [], markRead: false, conditions: [{ field: 'from', value: 'news@weekly.example' }], folder: 'ニュースレター' }],
    settings: { notifications: false, autoCopyOtp: false, loadRemoteImages: false, minimizeToTray: false, launchAtLogin: false,
      google: { clientId: '123-abc.apps.googleusercontent.com', email: 'pandy@gmail.com' } },
    secrets: { 'google.clientSecret': 'plain:' + Buffer.from('GOCSPX-test').toString('base64'), 'google.refreshToken': 'plain:' + Buffer.from('rt-seed').toString('base64') }
  }, null, 2));
  console.log('seeded', dir);
})();
