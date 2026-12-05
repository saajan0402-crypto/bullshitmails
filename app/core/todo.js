'use strict';
// BullShit Todo&Memo：Webアプリ版と同じ Cloudflare Worker（D1）につなぐ。
// 画面からの通信はここを通す（ブラウザの制限を受けず、PCでもスマホでも同じように動く）。
// 先祖返り対策（rev による条件付き更新・409）はサーバー側と画面側のストアで行い、ここは素通し。

const TIMEOUT_MS = 20000;

function normalizeBase(url) {
  let u = String(url || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const p = new URL(u);
    if (p.protocol !== 'https:' && !/^(127\.0\.0\.1|localhost)$/.test(p.hostname)) throw new Error('https のURLを入れてください');
    return p.origin;
  } catch (e) {
    throw new Error(e.message.includes('https') ? e.message : 'URLの形が正しくありません');
  }
}

// つなぎ先は2通り：
//   personal … 自分の Todoメモ Web アプリ（todo-memo）。URL だけで読み書きできる
//   company  … 会社のサーバー（BullShitJobs の勤怠と同じ）。社員ひとりずつ別々で、端末の合言葉で守られる
class TodoClient {
  constructor(store, biz) { this.store = store; this.biz = biz; }

  conf() { return this.store.getSettings().todo || {}; }
  company() { return this.conf().mode === 'company'; }

  base() {
    const t = this.conf();
    if (!t.baseUrl) throw new Error('Todo&Memo の接続先（WebアプリのURL）が未設定です');
    return t.baseUrl;
  }

  /** 画面からの API 呼び出し。409 などもそのまま返す（画面側で取り込みを判断する） */
  async request(method, path, body) {
    if (!/^\/api\//.test(path)) throw new Error('不正なパスです');
    if (this.company()) return this.biz.request(method, '/api/todo' + path.slice(4), body);
    // スマホ版は画面からの受け渡しで「本文なし」が null になるので、null も本文なしとして扱う。
    // GET / DELETE には本文を付けない（付けると fetch がエラーにする）
    const hasBody = body != null && method !== 'GET' && method !== 'DELETE';
    const res = await fetch(this.base() + path, {
      method,
      headers: hasBody ? { 'content-type': 'application/json' } : {},
      body: hasBody ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  async uploadImage(base64, type) {
    if (this.company()) return this.biz.upload('/api/todo/images', Buffer.from(base64, 'base64'), type);
    const res = await fetch(this.base() + '/api/images', {
      method: 'POST',
      headers: { 'content-type': type },
      body: Buffer.from(base64, 'base64'),
      signal: AbortSignal.timeout(60000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `画像をアップロードできませんでした（HTTP ${res.status}）`);
    return data.url; // /img/xxxx（Webアプリ版と同じ相対パスで保存する）
  }

  /** 接続先を確かめてから保存する */
  async connect(url) {
    const base = normalizeBase(url);
    let res;
    try {
      res = await fetch(base + '/api/sync?since=999999999999', { signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw new Error('つながりませんでした。URLを確かめてください');
    }
    const data = await res.json().catch(() => null);
    if (res.status === 401 || res.status === 403) throw new Error('アクセスが制限されています（Cloudflare Access など）');
    if (!res.ok || !data || typeof data.seq !== 'number') throw new Error('Todo&Memo のWebアプリのURLではないようです');
    this.store.setSettings({ todo: { mode: 'personal', baseUrl: base } });
    return { baseUrl: base };
  }

  /** 会社のサーバーにある自分専用の Todo を使う（勤怠と同じ接続を使う） */
  async useCompany() {
    const st = this.biz.status();
    if (!st.connected) throw new Error('先に「勤怠」画面で会社のサーバーにつないでください');
    const r = await this.biz.request('GET', '/api/todo/sync?since=999999999999');
    if (r.status !== 200) throw new Error((r.data && r.data.error) || '会社のサーバーの Todo を使えませんでした');
    this.store.setSettings({ todo: { mode: 'company', baseUrl: st.baseUrl } });
    return { baseUrl: st.baseUrl, mode: 'company' };
  }

  disconnect() {
    this.store.setSettings({ todo: { mode: '', baseUrl: '' } });
    return true;
  }
}

module.exports = { TodoClient, normalizeBase };
