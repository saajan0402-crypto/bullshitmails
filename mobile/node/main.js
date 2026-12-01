'use strict';
// スマホ版：アプリの中で動く Node.js。PC版と同じ受信・振り分け・カレンダーの処理を動かす。
//  画面 ⇄ ここ：Capacitor の bridge（call / reply / event）
//  ここ → Android の常駐サービス：127.0.0.1 の小さな接続（通知・コピー・定期チェック）
const { channel, app } = require('bridge');
const path = require('path');
const fs = require('fs');
const net = require('net');
const nodeCrypto = require('crypto');
const dns = require('dns');
const { createService } = require('../../app/service');

// Android には /etc/resolv.conf がないため、MXレコードの検索（サーバーの自動検出）用にDNSを指定する
try { dns.setServers(['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111']); } catch (e) { /* noop */ }

let service = null;
let link = null;       // { port, token }
let sock = null;
let linkTimer = null;
const post = (name, data) => { try { channel.post(name, data); } catch (e) { /* 画面がない */ } };

// ---- パスワード・トークンの暗号化（鍵は Android Keystore で守られた端末ごとの鍵） ----
function cryptoAdapter(keyB64) {
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) throw new Error('暗号鍵が正しくありません');
  return {
    encrypt: s => {
      const iv = nodeCrypto.randomBytes(12);
      const c = nodeCrypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(String(s), 'utf8'), c.final()]);
      return 'gcm:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
    },
    decrypt: s => {
      if (s.startsWith('gcm:')) {
        const b = Buffer.from(s.slice(4), 'base64');
        const d = nodeCrypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
        d.setAuthTag(b.subarray(12, 28));
        return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
      }
      return Buffer.from(s.replace(/^plain:/, ''), 'base64').toString();
    }
  };
}

// ---- 常駐サービスとの接続 ----
function linkSend(obj) {
  if (!sock || sock.destroyed) return false;
  try { sock.write(JSON.stringify(obj) + '\n'); return true; } catch (e) { return false; }
}

function connectLink() {
  clearTimeout(linkTimer);
  if (!link || !link.port) return;
  if (sock && !sock.destroyed) return;
  const s = net.connect({ host: '127.0.0.1', port: link.port });
  sock = s;
  let buf = '';
  s.setEncoding('utf8');
  s.setKeepAlive(true, 60000);
  s.on('connect', () => { s.write(JSON.stringify({ type: 'hello', token: link.token }) + '\n'); updateServiceText(); });
  s.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      try { onLinkMessage(JSON.parse(line)); } catch (e) { /* noop */ }
    }
  });
  const retry = () => { if (sock === s) { sock = null; linkTimer = setTimeout(connectLink, 5000); } };
  s.on('error', retry);
  s.on('close', retry);
}

function onLinkMessage(m) {
  if (!service) return;
  if (m.type === 'tick' || m.type === 'refresh') service.manager.refreshAll().catch(() => {});
  else if (m.type === 'network') service.manager.reconnectAll().catch(() => {});
}

function updateServiceText() {
  if (!service) return;
  const st = service.manager.statuses();
  const bad = st.filter(s => ['error', 'offline', 'needs-password'].includes(s.state)).length;
  const text = st.length === 0 ? 'アカウントが未登録です'
    : bad ? `受信待機中（${st.length - bad}/${st.length} アカウント）`
      : `受信待機中（${st.length} アカウント）`;
  linkSend({ type: 'status', text });
}

// ---- 起動（画面から最初に呼ばれる。画面を開き直したときも呼ばれる） ----
function init(opts) {
  if (opts.link && (!link || opts.link.port !== link.port || opts.link.token !== link.token)) {
    link = opts.link;
    if (sock) { try { sock.destroy(); } catch (e) { /* noop */ } sock = null; }
    connectLink();
  }
  if (service) return { already: true };
  const dataDir = path.join(app.datadir(), 'bullshitjobs');
  fs.mkdirSync(dataDir, { recursive: true });
  service = createService({
    dataDir,
    crypto: cryptoAdapter(opts.masterKey),
    version: opts.version || '0.0.0',
    packaged: true,
    platform: 'android',
    emit: (name, data) => post('event', { name, data }),
    openExternal: url => post('event', { name: 'open-url', data: url })
  });
  service.manager.on('new', d => {
    const plan = service.planNotifications(d);
    if (plan.copy) post('event', { name: 'otp-copied', data: { code: plan.otp.otp, uid: plan.otp.uid, accountId: d.accountId } });
    const payload = {
      type: 'notify',
      copy: plan.copy,
      items: plan.items.map(it => ({ title: it.title, body: it.body, otp: it.otp ? it.otp.replace(/\s/g, '') : null }))
    };
    if (!linkSend(payload)) post('event', { name: 'notify', data: payload }); // 常駐していないときは画面側から通知
  });
  service.manager.on('status', () => updateServiceText());
  service.start();
  return { already: false };
}

channel.on('call', async msg => {
  const { id, ch, args } = msg || {};
  try {
    let data;
    if (ch === '_init') data = init(args[0] || {});
    else if (ch === '_resume') { if (service) service.manager.refreshAll().catch(() => {}); data = true; }
    else {
      if (!service) throw new Error('まだ準備中です。少し待ってからもう一度お試しください');
      data = await service.call(ch, args);
    }
    post('reply', { id, ok: true, data: data === undefined ? null : data });
  } catch (err) {
    post('reply', { id, ok: false, error: String((err && err.message) || err) });
  }
});

app.on('pause', lock => { try { lock.release(); } catch (e) { /* noop */ } });
app.on('resume', () => { if (service) service.manager.refreshAll().catch(() => {}); });

process.on('uncaughtException', e => post('event', { name: 'node-error', data: String((e && e.stack) || e) }));
process.on('unhandledRejection', e => post('event', { name: 'node-error', data: String((e && e.stack) || e) }));
