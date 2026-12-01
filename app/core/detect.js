'use strict';
// メールアドレスから IMAP/SMTP サーバーを自動判定する
const dns = require('dns').promises;
const tls = require('tls');

const KNOWN = [
  { match: d => ['gmail.com', 'googlemail.com'].includes(d), provider: 'gmail',
    imap: { host: 'imap.gmail.com', port: 993, secure: true },
    smtp: { host: 'smtp.gmail.com', port: 465, secure: true } }
];

function domainOf(email) {
  return String(email || '').split('@').pop().trim().toLowerCase();
}

// TLS でつないで証明書が有効か（＝そのホスト名で正しく接続できるか）を確かめる
function probeTls(host, port, timeoutMs = 6000) {
  return new Promise(resolve => {
    let done = false;
    const finish = ok => { if (!done) { done = true; try { sock.destroy(); } catch (e) { /* noop */ } resolve(ok); } };
    const sock = tls.connect({ host, port, servername: host, rejectUnauthorized: true }, () => finish(sock.authorized));
    sock.setTimeout(timeoutMs, () => finish(false));
    sock.on('error', () => finish(false));
  });
}

async function safe(fn, fallback) {
  try { return await fn(); } catch (e) { return fallback; }
}

/**
 * 候補ホストを集めて、993番に証明書付きでつながる最初のホストを返す。
 * Xserver / お名前.com など「sv***.xserver.jp」型のサーバー名は
 * MXレコード → IPアドレス → 逆引き(PTR) でたどれることが多い。
 */
async function detectServer(email) {
  const domain = domainOf(email);
  if (!domain) throw new Error('メールアドレスを確認してください');
  const known = KNOWN.find(k => k.match(domain));
  if (known) return { provider: known.provider, imap: known.imap, smtp: known.smtp, candidates: [known.imap.host] };

  const candidates = [];
  const add = h => { h = String(h || '').replace(/\.$/, '').toLowerCase(); if (h && !candidates.includes(h)) candidates.push(h); };

  const mx = await safe(() => dns.resolveMx(domain), []);
  mx.sort((a, b) => a.priority - b.priority);
  // Google Workspace / Microsoft 365
  if (mx.some(m => /google(mail)?\.com$/i.test(m.exchange))) {
    return { provider: 'google-workspace', imap: KNOWN[0].imap, smtp: KNOWN[0].smtp, candidates: ['imap.gmail.com'] };
  }
  if (mx.some(m => /outlook\.com$/i.test(m.exchange))) {
    return { provider: 'microsoft365', unsupported: true, candidates: [],
      message: 'Microsoft 365 はパスワードでのIMAP接続が使えないため、現在は未対応です' };
  }
  for (const m of mx) {
    // 逆引きでサーバー本来の名前（証明書の名前）を探す
    const addrs = await safe(() => dns.resolve4(m.exchange), []);
    for (const ip of addrs.slice(0, 2)) {
      const ptr = await safe(() => dns.reverse(ip), []);
      ptr.forEach(add);
    }
    add(m.exchange);
  }
  add('mail.' + domain);
  add(domain);

  for (const host of candidates) {
    if (await probeTls(host, 993)) {
      const smtpOk = await probeTls(host, 465);
      return {
        provider: /xserver\.jp$/.test(host) ? 'xserver' : /onamae|gmoserver|rentalserver/.test(host) ? 'onamae' : 'generic',
        imap: { host, port: 993, secure: true },
        smtp: smtpOk ? { host, port: 465, secure: true } : { host, port: 587, secure: false },
        candidates
      };
    }
  }
  return { provider: 'unknown', candidates, message: 'サーバーを自動で見つけられませんでした。サーバー名を手入力してください（例：sv1234.xserver.jp）' };
}

module.exports = { detectServer, domainOf, probeTls };
