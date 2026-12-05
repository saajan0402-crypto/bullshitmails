'use strict';
// 会社用サーバー（BullShitTimecards / BullShitProjects）につなぐ。
// 接続先URLは設定に、端末の合言葉（トークン）は暗号化して secrets に保存する（画面には渡さない）。

const { normalizeBase } = require('./todo');
const TIMEOUT_MS = 20000;
const SECRET = 'bizToken';

class BizClient {
  constructor(store, deviceName) { this.store = store; this.deviceName = deviceName || 'BullShitJobs'; }

  conf() { return this.store.getSettings().biz || {}; }
  base() {
    const c = this.conf();
    if (!c.baseUrl) throw new Error('会社のサーバーにまだ接続していません');
    return c.baseUrl;
  }

  status() {
    const c = this.conf();
    return { baseUrl: c.baseUrl || '', connected: !!(c.baseUrl && this.store.getSecret(SECRET)), user: c.user || null };
  }

  async raw(base, method, path, body, token) {
    const hasBody = body != null && method !== 'GET' && method !== 'DELETE';
    let res;
    try {
      res = await fetch(base + path, {
        method,
        headers: { ...(hasBody ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) },
        body: hasBody ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
    } catch (e) {
      throw new Error('会社のサーバーにつながりません。電波やURLを確かめてください');
    }
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  /** 画面からの API 呼び出し。409 なども返す（画面で判断） */
  async request(method, path, body) {
    if (!/^\/api\//.test(path)) throw new Error('不正なパスです');
    const token = this.store.getSecret(SECRET);
    if (!token) throw new Error('会社のサーバーにまだ接続していません');
    const r = await this.raw(this.base(), method, path, body, token);
    if (r.status === 401) r.data.relogin = true;
    return r;
  }

  /** 画像などのバイナリを送る（Todo の画像） */
  async upload(path, buf, type) {
    const token = this.store.getSecret(SECRET);
    if (!token) throw new Error('会社のサーバーにまだ接続していません');
    const res = await fetch(this.base() + path, { method: 'POST', headers: { 'content-type': type, authorization: 'Bearer ' + token }, body: buf, signal: AbortSignal.timeout(60000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `画像をアップロードできませんでした（HTTP ${res.status}）`);
    return data.url;
  }

  /** 管理者：この端末の Google カレンダー連携の鍵（クライアントID・シークレット）を会社のサーバーに預け、社員に配る */
  async shareGoogle(gcal) {
    const c = gcal.config();
    const secret = this.store.getSecret('google.clientSecret');
    if (!c.clientId || !secret) throw new Error('この端末にGoogleカレンダーの設定がありません。先にカレンダー画面で設定してください');
    const r = await this.request('PUT', '/api/admin/google-client', { clientId: c.clientId, clientSecret: secret });
    if (r.status !== 200) throw new Error(r.data.error || '登録できませんでした');
    return r.data;
  }

  /** 社員：会社の Google 連携の鍵を受け取って、この端末に保存する（ログインは各自の Google アカウントで） */
  async pullGoogle(gcal) {
    const r = await this.request('GET', '/api/google-client');
    if (r.status !== 200) throw new Error(r.data.error || '会社のGoogle連携を受け取れませんでした');
    return gcal.saveClient(r.data.clientId, r.data.clientSecret);
  }

  async check(url) {
    const base = normalizeBase(url);
    const r = await this.raw(base, 'GET', '/api/health');
    if (!r.data || r.data.app !== 'bullshitjobs-biz') throw new Error('BullShitJobs の会社用サーバーではないようです。URLを確かめてください');
    return { baseUrl: base, ready: !!r.data.ready };
  }

  save(base, token, user) {
    this.store.setSecret(SECRET, token);
    this.store.setSettings({ biz: { baseUrl: base, user: { id: user.id, name: user.name, role: user.role } } });
    return this.status();
  }

  /** 最初の1回：管理者として会社を作る */
  async setup(url, { name, companyName, email }) {
    const { baseUrl } = await this.check(url);
    const r = await this.raw(baseUrl, 'POST', '/api/setup', { name, companyName, email, device: this.deviceName });
    if (r.status !== 200) throw new Error(r.data.error || `初期設定できませんでした（HTTP ${r.status}）`);
    return this.save(baseUrl, r.data.token, r.data.user);
  }

  /** 招待コードでこの端末を登録 */
  async join(url, code) {
    const { baseUrl } = await this.check(url);
    const r = await this.raw(baseUrl, 'POST', '/api/join', { code, device: this.deviceName });
    if (r.status !== 200) throw new Error(r.data.error || `参加できませんでした（HTTP ${r.status}）`);
    return this.save(baseUrl, r.data.token, r.data.user);
  }

  async disconnect() {
    const token = this.store.getSecret(SECRET);
    const c = this.conf();
    if (token && c.baseUrl) await this.raw(c.baseUrl, 'POST', '/api/me/logout', {}, token).catch(() => {});
    this.store.setSecret(SECRET, null);
    this.store.setSettings({ biz: { baseUrl: c.baseUrl || '', user: null } });
    return this.status();
  }
}

module.exports = { BizClient };
