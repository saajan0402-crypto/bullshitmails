// Claude（claude.ai のカスタムコネクタ）から BullShitProjects を読み書きするための入口
// - OAuth 2.1（動的クライアント登録・PKCE S256・リフレッシュトークンのローテーション）
//   ログインは「アプリで発行した接続コード（10分・1回だけ）」を入れる方式。パスワードは使わない
// - MCP（Streamable HTTP・JSON 応答のみ・セッションなし）で案件の一覧・損益の集計・書き込みのツールを出す
// - トークン・コードはハッシュだけを保存。つないだ Claude はアプリから一覧・解除できる
import { STATUS, CONFIRMED, CATEGORIES, projMonths, totals, fyOf, fyMonths, monthlyRows } from '../../src/biz/projcalc.js';
import { jstDate, addYm } from '../../src/biz/labor.js';

const ACCESS_TTL = 3600;              // アクセストークン 1時間
const REFRESH_TTL = 60 * 24 * 3600;   // リフレッシュトークン 60日（使うたびに入れ替え）
const CODE_TTL = 10 * 60;             // 接続コード 10分
const AUTH_CODE_TTL = 5 * 60;         // 認可コード 5分
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const YM = /^\d{4}-\d{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const CLAUDE_TABLES = [
  `CREATE TABLE IF NOT EXISTS oauth_clients (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', redirect_uris TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS oauth_connect_codes (code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS oauth_codes (code_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL, redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL, scope TEXT NOT NULL DEFAULT '', expires_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS oauth_grants (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, client_id TEXT NOT NULL, client_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, last_used TEXT, revoked INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS oauth_tokens (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, grant_id TEXT NOT NULL, client_id TEXT NOT NULL, user_id TEXT NOT NULL, expires_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0)`,
  'CREATE INDEX IF NOT EXISTS oauth_tokens_grant ON oauth_tokens(grant_id)'
];

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const later = sec => new Date(Date.now() + sec * 1000).toISOString();
const expired = iso => Date.parse(iso) < Date.now();

/** Claude が使ってよい戻り先：claude.ai / claude.com の決まった URL と、Claude Code のループバック（ポートは問わない） */
export function allowedRedirect(u) {
  if (u === 'https://claude.ai/api/mcp/auth_callback' || u === 'https://claude.com/api/mcp/auth_callback') return true;
  try {
    const x = new URL(u);
    return x.protocol === 'http:' && (x.hostname === 'localhost' || x.hostname === '127.0.0.1') && x.pathname === '/callback' && !x.username && !x.password;
  } catch (e) { return false; }
}
function redirectMatches(registered, u) {
  if (registered.includes(u)) return true;
  // ループバックはポート違いを同じとみなす（RFC 8252）
  try {
    const x = new URL(u);
    if (x.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(x.hostname)) return false;
    return registered.some(r => { try { const y = new URL(r); return y.protocol === 'http:' && y.hostname === x.hostname && y.pathname === x.pathname; } catch (e) { return false; } });
  } catch (e) { return false; }
}

/**
 * ルーティング。担当外のパスは null を返す（index.js の通常の処理へ）
 * h = { one, all, run, sha256, randomToken, uid, nowIso, audit, getSettings, validProject, validEntry, projOut, entryOut, HttpError, json }
 */
export async function handleClaude(req, env, url, path, method, h) {
  const origin = url.origin;
  const db = env.DB;
  const resource = origin + '/mcp';

  // ---- 見つけてもらうための情報 ----
  if ((path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') && method === 'GET') {
    return h.json({ resource, authorization_servers: [origin], scopes_supported: ['projects', 'offline_access'], bearer_methods_supported: ['header'], resource_name: 'BullShitProjects' });
  }
  if ((path === '/.well-known/oauth-authorization-server' || path === '/.well-known/oauth-authorization-server/mcp') && method === 'GET') {
    return h.json({
      issuer: origin,
      authorization_endpoint: origin + '/oauth/authorize',
      token_endpoint: origin + '/oauth/token',
      registration_endpoint: origin + '/oauth/register',
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['projects', 'offline_access'],
      service_documentation: origin + '/oauth/help'
    });
  }

  // ---- 動的クライアント登録 ----
  if (path === '/oauth/register' && method === 'POST') {
    let b; try { b = await req.json(); } catch (e) { b = {}; }
    const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String) : [];
    if (!uris.length || uris.length > 5 || !uris.every(allowedRedirect)) {
      return h.json({ error: 'invalid_redirect_uri', error_description: 'この会社のサーバーには Claude（claude.ai）からだけつなげます' }, 400);
    }
    const id = 'bsj_' + h.uid().replace(/-/g, '');
    const name = String(b.client_name || 'Claude').slice(0, 80);
    await h.run(db, 'INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)', id, name, JSON.stringify(uris), h.nowIso());
    return h.json({
      client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: uris,
      token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code']
    }, 201);
  }

  // ---- ログイン画面（接続コードを入れる） ----
  if (path === '/oauth/authorize' && (method === 'GET' || method === 'POST')) {
    const p = method === 'GET' ? Object.fromEntries(url.searchParams) : Object.fromEntries(await req.formData());
    const client = p.client_id ? await h.one(db, 'SELECT * FROM oauth_clients WHERE id = ?', p.client_id) : null;
    const registered = client ? JSON.parse(client.redirect_uris) : [];
    // 戻り先が確かめられないときは、戻さずにこの画面でエラーにする
    if (!client || !p.redirect_uri || !redirectMatches(registered, p.redirect_uri)) return page('つなげませんでした', '<p class="err">Claude からの依頼の形が正しくありません。claude.ai のコネクタの画面から、もう一度「連携」を押してください。</p>', 400);
    const back = (params) => { const u = new URL(p.redirect_uri); for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v); return Response.redirect(u.toString(), 302); };
    if (p.response_type !== 'code') return back({ error: 'unsupported_response_type', state: p.state });
    if (!p.code_challenge || p.code_challenge_method !== 'S256') return back({ error: 'invalid_request', error_description: 'PKCE (S256) is required', state: p.state });
    const host = new URL(p.redirect_uri).host;
    const form = (msg) => page('Claude とつなぐ', `
      <p>Claude（<b>${esc(host)}</b>）に、<b>BullShitProjects</b> の案件・売上・原価を<b>見る・書き込む</b>ことを許可します。</p>
      <p class="sub">アプリの「案件」→「Claude とつなぐ」で出る<b>接続コード</b>を入れてください（10分有効・1回だけ使えます）。Claude はあなたと同じ権限で操作し、書き込みはすべて記録に残ります。</p>
      ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
      <form method="post" action="/oauth/authorize">
        ${['client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'scope', 'response_type', 'resource'].map(k => (p[k] != null ? `<input type="hidden" name="${k}" value="${esc(p[k])}">` : '')).join('')}
        <label for="code">接続コード</label>
        <input id="code" name="connect_code" autocomplete="one-time-code" autocapitalize="characters" placeholder="ABCDE-FGH23" required autofocus>
        <div class="row"><button type="submit" name="decision" value="deny" class="ghost" formnovalidate>やめる</button><button type="submit" name="decision" value="allow">許可してつなぐ</button></div>
      </form>`);
    if (method === 'GET') return form('');
    if (p.decision === 'deny') return back({ error: 'access_denied', state: p.state });
    const code = String(p.connect_code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const row = code.length === 10 ? await h.one(db, 'SELECT * FROM oauth_connect_codes WHERE code_hash = ?', await h.sha256('mcp:' + code)) : null;
    if (!row || row.used_at) return form('接続コードが違うか、すでに使われています。アプリでもう一度発行してください。');
    if (expired(row.expires_at)) return form('接続コードの期限（10分）が切れています。アプリでもう一度発行してください。');
    const user = await h.one(db, 'SELECT * FROM users WHERE id = ?', row.user_id);
    if (!user || !user.active) return form('このアカウントは無効になっています。');
    const used = await h.run(db, 'UPDATE oauth_connect_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL', h.nowIso(), row.code_hash);
    if (!used.meta || used.meta.changes !== 1) return form('接続コードはすでに使われています。');
    const authCode = h.randomToken();
    await h.run(db, 'INSERT INTO oauth_codes (code_hash, client_id, user_id, redirect_uri, challenge, scope, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      await h.sha256(authCode), client.id, user.id, p.redirect_uri, p.code_challenge, String(p.scope || 'projects').slice(0, 200), later(AUTH_CODE_TTL));
    return back({ code: authCode, state: p.state });
  }
  if (path === '/oauth/help' && method === 'GET') {
    return page('BullShitProjects × Claude', `<p>claude.ai の「設定 → コネクタ → カスタムコネクタを追加」で、URL に <code>${esc(resource)}</code> を入れてください。接続コードはアプリの「案件」→「Claude とつなぐ」で発行できます。</p>`);
  }

  // ---- トークン ----
  if (path === '/oauth/token' && method === 'POST') {
    const f = Object.fromEntries(await req.formData().catch(() => new FormData()));
    const bad = (error, desc) => h.json({ error, ...(desc ? { error_description: desc } : {}) }, 400);
    const client = f.client_id ? await h.one(db, 'SELECT * FROM oauth_clients WHERE id = ?', f.client_id) : null;
    if (!client) return h.json({ error: 'invalid_client' }, 401);
    if (f.grant_type === 'authorization_code') {
      const hash = await h.sha256(String(f.code || ''));
      const c = await h.one(db, 'SELECT * FROM oauth_codes WHERE code_hash = ?', hash);
      if (!c) return bad('invalid_grant', 'code is invalid or already used');
      await h.run(db, 'DELETE FROM oauth_codes WHERE code_hash = ?', hash); // 1回だけ
      if (expired(c.expires_at) || c.client_id !== client.id || c.redirect_uri !== f.redirect_uri) return bad('invalid_grant');
      const verifier = String(f.code_verifier || '');
      if (verifier.length < 43 || verifier.length > 128) return bad('invalid_grant', 'code_verifier is invalid');
      const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      if (challenge !== c.challenge) return bad('invalid_grant', 'PKCE verification failed');
      const grantId = h.uid();
      await h.run(db, 'INSERT INTO oauth_grants (id, user_id, client_id, client_name, created_at, last_used) VALUES (?, ?, ?, ?, ?, ?)', grantId, c.user_id, client.id, client.name, h.nowIso(), h.nowIso());
      await h.audit(db, c.user_id, c.user_id, null, 'claude.connect', { client: client.name, grantId });
      return h.json(await issueTokens(h, db, grantId, client.id, c.user_id, c.scope));
    }
    if (f.grant_type === 'refresh_token') {
      const hash = await h.sha256(String(f.refresh_token || ''));
      const t = await h.one(db, "SELECT * FROM oauth_tokens WHERE hash = ? AND kind = 'refresh'", hash);
      if (!t || t.revoked || expired(t.expires_at) || t.client_id !== client.id) return bad('invalid_grant');
      const g = await h.one(db, 'SELECT * FROM oauth_grants WHERE id = ?', t.grant_id);
      const u = await h.one(db, 'SELECT * FROM users WHERE id = ?', t.user_id);
      if (!g || g.revoked || !u || !u.active) return bad('invalid_grant');
      const r = await h.run(db, 'UPDATE oauth_tokens SET revoked = 1 WHERE hash = ? AND revoked = 0', hash); // 入れ替え（古いものは使えなくする）
      if (!r.meta || r.meta.changes !== 1) return bad('invalid_grant');
      return h.json(await issueTokens(h, db, g.id, client.id, t.user_id, 'projects'));
    }
    return bad('unsupported_grant_type');
  }

  // ---- MCP ----
  if (path === '/mcp') {
    const unauthorized = (err) => new Response(JSON.stringify({ error: err || 'unauthorized' }), {
      status: 401,
      headers: { 'content-type': 'application/json', 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"${err ? `, error="${err}"` : ''}` }
    });
    const m = (req.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
    if (!m) return unauthorized();
    const t = await h.one(db, "SELECT * FROM oauth_tokens WHERE hash = ? AND kind = 'access'", await h.sha256(m[1].trim()));
    if (!t || t.revoked || expired(t.expires_at)) return unauthorized('invalid_token');
    const g = await h.one(db, 'SELECT * FROM oauth_grants WHERE id = ?', t.grant_id);
    const me = await h.one(db, 'SELECT * FROM users WHERE id = ?', t.user_id);
    if (!g || g.revoked || !me || !me.active) return unauthorized('invalid_token');
    if (!g.last_used || Date.now() - Date.parse(g.last_used) > 600e3) await h.run(db, 'UPDATE oauth_grants SET last_used = ? WHERE id = ?', h.nowIso(), g.id);
    if (method === 'GET' || method === 'DELETE') return new Response(null, { status: 405, headers: { allow: 'POST' } });
    if (method !== 'POST') return new Response(null, { status: 405 });
    let msg; try { msg = await req.json(); } catch (e) { return h.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
    const list = Array.isArray(msg) ? msg : [msg];
    const out = [];
    for (const one of list) { const r = await rpc(one, { h, db, me }); if (r) out.push(r); }
    if (!out.length) return new Response(null, { status: 202 });
    return h.json(Array.isArray(msg) ? out : out[0]);
  }

  // ---- アプリから：接続コードの発行・つないだ Claude の一覧と解除 ----
  if (path.startsWith('/api/claude/')) {
    const me = h.me ? await h.me() : null;
    if (path === '/api/claude/code' && method === 'POST') {
      const code = h.inviteCode();
      await h.run(db, 'DELETE FROM oauth_connect_codes WHERE user_id = ? AND (used_at IS NOT NULL OR expires_at < ?)', me.id, h.nowIso());
      await h.run(db, 'INSERT INTO oauth_connect_codes (code_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)', await h.sha256('mcp:' + code.replace('-', '')), me.id, later(CODE_TTL), h.nowIso());
      return h.json({ code, expiresAt: later(CODE_TTL), url: resource });
    }
    if (path === '/api/claude/connections' && method === 'GET') {
      const rows = await h.all(db, 'SELECT * FROM oauth_grants WHERE user_id = ? AND revoked = 0 ORDER BY created_at DESC', me.id);
      return h.json({ url: resource, connections: rows.map(r => ({ id: r.id, name: r.client_name, createdAt: r.created_at, lastUsed: r.last_used })) });
    }
    const mm = path.match(/^\/api\/claude\/connections\/([\w-]+)$/);
    if (mm && method === 'DELETE') {
      const g = await h.one(db, 'SELECT * FROM oauth_grants WHERE id = ?', mm[1]);
      if (!g || (g.user_id !== me.id && me.role !== 'admin')) return h.json({ error: '見つかりません' }, 404);
      await h.run(db, 'UPDATE oauth_grants SET revoked = 1 WHERE id = ?', g.id);
      await h.run(db, 'UPDATE oauth_tokens SET revoked = 1 WHERE grant_id = ?', g.id);
      await h.audit(db, me.id, g.user_id, null, 'claude.disconnect', { grantId: g.id });
      return h.json({ ok: true });
    }
    return h.json({ error: 'Not found' }, 404);
  }
  return null;
}

async function issueTokens(h, db, grantId, clientId, userId, scope) {
  const access = h.randomToken(), refresh = h.randomToken();
  await h.run(db, "INSERT INTO oauth_tokens (hash, kind, grant_id, client_id, user_id, expires_at) VALUES (?, 'access', ?, ?, ?, ?)", await h.sha256(access), grantId, clientId, userId, later(ACCESS_TTL));
  await h.run(db, "INSERT INTO oauth_tokens (hash, kind, grant_id, client_id, user_id, expires_at) VALUES (?, 'refresh', ?, ?, ?, ?)", await h.sha256(refresh), grantId, clientId, userId, later(REFRESH_TTL));
  // 期限切れ・使い終わったトークンの掃除（このつながりの分だけ）
  await h.run(db, 'DELETE FROM oauth_tokens WHERE grant_id = ? AND (expires_at < ? OR revoked = 1)', grantId, h.nowIso());
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: scope || 'projects' };
}

function page(title, body, status = 200) {
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | BullShitJobs</title><style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;background:#F4F3EE;color:#16181B;display:grid;place-items:center;min-height:100vh;padding:20px}
main{background:#fff;border-radius:18px;padding:28px;max-width:460px;width:100%;box-shadow:0 10px 40px rgba(0,0,0,.08)}
.brand{font-weight:800;letter-spacing:.06em;font-size:12px}.brand b{background:#FFE13D;padding:1px 6px;border-radius:4px}
h1{font-size:21px;margin:10px 0 14px}p{line-height:1.7;font-size:14px;margin:0 0 12px}.sub{color:#5b5f66;font-size:13px}
.err{background:#FDECEC;color:#C92A2A;padding:10px 12px;border-radius:10px;font-size:13px}
label{display:block;font-size:12px;font-weight:700;margin:16px 0 6px}
input[name=connect_code]{width:100%;font-size:22px;letter-spacing:.12em;padding:12px 14px;border:2px solid #16181B;border-radius:12px;text-transform:uppercase;font-family:ui-monospace,monospace}
.row{display:flex;gap:10px;justify-content:flex-end;margin-top:18px}
button{font-size:15px;font-weight:700;padding:12px 18px;border-radius:12px;border:2px solid #16181B;background:#FFE13D;cursor:pointer;box-shadow:3px 3px 0 #16181B}
button.ghost{background:#fff;box-shadow:none;border-color:#d8d8d2;font-weight:500}code{background:#F4F3EE;padding:2px 6px;border-radius:6px;word-break:break-all}
</style></head><body><main><div class="brand">BULLSHIT<b>PROJECTS</b></div><h1>${esc(title)}</h1>${body}</main></body></html>`;
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://claude.ai https://claude.com http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'" } });
}

// ---------- MCP の JSON-RPC ----------
async function rpc(msg, ctx) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return msg && msg.id !== undefined ? { jsonrpc: '2.0', id: msg.id, error: { code: -32600, message: 'Invalid Request' } } : null;
  }
  const isNote = msg.id === undefined || msg.id === null;
  const ok = result => (isNote ? null : { jsonrpc: '2.0', id: msg.id, result });
  const ng = (code, message) => (isNote ? null : { jsonrpc: '2.0', id: msg.id, error: { code, message } });
  switch (msg.method) {
    case 'initialize': {
      const want = msg.params && msg.params.protocolVersion;
      return ok({
        protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'bullshitprojects', title: 'BullShitProjects', version: '1.0.0' },
        instructions: INSTRUCTIONS
      });
    }
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS.map(({ run, ...t }) => t) });
    case 'tools/call': {
      const name = msg.params && msg.params.name;
      const tool = TOOLS.find(t => t.name === name);
      if (!tool) return ng(-32602, `Unknown tool: ${name}`);
      try {
        const data = await tool.run(msg.params.arguments || {}, ctx);
        return ok({ content: [{ type: 'text', text: JSON.stringify(data, null, 1) }], structuredContent: data });
      } catch (e) {
        if (e && e.status) return ok({ content: [{ type: 'text', text: e.message }], isError: true });
        console.error(e && e.stack || e);
        return ok({ content: [{ type: 'text', text: 'サーバーでエラーが起きました' }], isError: true });
      }
    }
    case 'resources/list': return ok({ resources: [] });
    case 'prompts/list': return ok({ prompts: [] });
    default:
      if (msg.method.startsWith('notifications/')) return null;
      return ng(-32601, `Method not found: ${msg.method}`);
  }
}

const INSTRUCTIONS = `BullShitProjects は会社の案件管理（BullShitJobs の一部）です。
- 案件ごとに「月ごとの売上・原価（計画や請求ベースの金額）」と「細かな原価・売上のメモ（日付つきの実費）」を持ち、月の損益はこの2つの合計です。金額は円（整数）。
- 状態：lead=見込み / won=受注 / active=進行中 / done=完了 / lost=失注。失注は数えません。
- 確定と見込み：見込みの案件は全部が見込み（案件の確度で加重）。受注・進行中・完了の案件は月ごとに「確定」か「見込み（forecast:true・確度 probability）」かを持てます（進行中の案件で、過去・今月は確定、先の月は見込み、など）。見込みは確度で加重して「着地見込み」に足します。
- 同じ月に何行でも持てます。行は「項目」（note。例：稼働費・広告費）で分けます。月の金額はその月の全部の行の合計です。update_project の merge では「月＋確定／見込み＋項目」が同じ行を上書きします。
- 区分は 自社事業・広告事業・制作案件 のどれか。
- 年度は会社の設定（決算期の始まりの月）に合わせます。get_profit_summary の fiscal_year は年度が始まる年です。
- 書き込む前に、何をどの案件のどの月に入れるかをユーザーに確かめてください。案件は ID か名前で指定できます。書き込みはすべてユーザー本人の操作として記録に残ります。`;

// ---------- ツール ----------
const fail = (msg) => { const e = new Error(msg); e.status = 400; throw e; };
const intAmt = (v, label) => {
  const n = Math.round(Number(String(v ?? 0).replace(/[^\d.-]/g, '')));
  if (!Number.isFinite(n) || Math.abs(n) > 1e12) fail(`${label}の金額が正しくありません`);
  return n;
};

async function loadAll(ctx) {
  const { h, db } = ctx;
  const rows = await h.all(db, 'SELECT * FROM projects WHERE deleted = 0 ORDER BY updated_at DESC');
  const ents = await h.all(db, 'SELECT * FROM project_entries WHERE deleted = 0 ORDER BY date, created_at');
  const by = {};
  for (const e of ents) (by[e.project_id] = by[e.project_id] || []).push(h.entryOut(e));
  return rows.map(r => ({ ...h.projOut(r), entries: by[r.id] || [] }));
}
async function findProject(ctx, ref) {
  const key = String(ref || '').trim();
  if (!key) fail('案件（ID か名前）を指定してください');
  const list = await loadAll(ctx);
  let hit = list.find(p => p.id === key) || list.filter(p => p.name === key);
  if (Array.isArray(hit)) {
    if (hit.length === 1) return { p: hit[0], list };
    if (hit.length > 1) fail(`「${key}」という名前の案件が${hit.length}件あります。ID で指定してください：${hit.map(p => `${p.id}（${p.client || p.category || ''}）`).join('、')}`);
    const low = key.toLowerCase();
    hit = list.filter(p => p.name.toLowerCase().includes(low) || (p.client || '').toLowerCase().includes(low));
    if (hit.length === 1) return { p: hit[0], list };
    if (hit.length > 1) fail(`「${key}」に当てはまる案件が${hit.length}件あります。どれか ID で指定してください：${hit.slice(0, 15).map(p => `${p.name}=${p.id}`).join('、')}`);
    fail(`「${key}」という案件は見つかりません。list_projects で確かめてください`);
  }
  return { p: hit, list };
}
const brief = (p, fyset) => {
  const mm = projMonths(p);
  const all = totals(mm), fy = totals(mm, fyset);
  return {
    id: p.id, name: p.name, category: p.category || '', status: p.status, statusLabel: STATUS[p.status] || p.status, probability: p.probability,
    client: p.client || '', period: mm.length ? `${mm[0].ym}〜${mm[mm.length - 1].ym}` : '',
    total: { revenue: all.revenue, cost: all.cost, profit: all.profit, confirmedRevenue: all.confRev, forecastRevenue: all.fcRev },
    thisFiscalYear: { revenue: fy.revenue, cost: fy.cost, profit: fy.profit, confirmedRevenue: fy.confRev, confirmedProfit: fy.confProfit, forecastRevenue: fy.fcRev, forecastProfitWeighted: Math.round(fy.fcWProfit) },
    entryCount: (p.entries || []).length, updatedAt: p.updatedAt
  };
};
function periodMonths(args, settings) {
  const start = settings.fiscalStartMonth || 4;
  if (args.from || args.to) {
    const from = args.from || args.to, to = args.to || args.from;
    if (!YM.test(from) || !YM.test(to) || from > to) fail('from / to は YYYY-MM の形で、from が先です');
    const out = []; for (let ym = from; ym <= to && out.length < 60; ym = addYm(ym, 1)) out.push(ym);
    return { months: out, label: `${from}〜${to}` };
  }
  const fy = args.fiscal_year ? Number(args.fiscal_year) : fyOf(jstDate().slice(0, 7), start);
  if (!Number.isInteger(fy) || fy < 2000 || fy > 2100) fail('fiscal_year が正しくありません');
  const months = fyMonths(fy, start);
  return { months, label: `${fy}年度（${months[0]}〜${months[11]}）` };
}
async function save(ctx, p, data, action) {
  const { h, db, me } = ctx;
  const v = h.validProject(data);
  const now = h.nowIso();
  const r = await h.run(db, 'UPDATE projects SET data = ?, rev = rev + 1, updated_by = ?, updated_at = ? WHERE id = ? AND rev = ? AND deleted = 0', JSON.stringify(v), me.id, now, p.id, p.rev);
  if (!r.meta || r.meta.changes !== 1) fail('ほかの人がちょうど同じ案件を更新しました。もう一度読み込んでからやり直してください');
  await h.audit(db, me.id, null, null, action, { id: p.id, name: v.name });
  return v;
}
const pick = t => ({ revenue: t.revenue, cost: t.cost, profit: t.profit, confirmedRevenue: t.confRev, confirmedCost: t.confCost, confirmedProfit: t.confProfit, forecastRevenue: t.fcRev, forecastCost: t.fcCost, forecastProfitWeighted: Math.round(t.fcWProfit) });
// 月の行は「月＋確定／見込み＋項目（note）」で1つ。同じ月に項目ごとに何行でも持てる
function mergeMonths(cur, upd, mode) {
  const key = m => m.ym + (m.fc ? ':fc' : '') + ':' + String(m.note || '').trim();
  const map = new Map(mode === 'replace' ? [] : (cur || []).map(m => [key(m), m]));
  for (const u of upd || []) {
    if (!YM.test(u.ym || '')) fail(`月「${u.ym}」は YYYY-MM の形で入れてください`);
    const fc = !!u.forecast;
    const k = key({ ym: u.ym, fc, note: u.note });
    if (u.remove) { map.delete(k); continue; }
    const prev = map.get(k) || {};
    const row = {
      ym: u.ym,
      revenue: u.revenue !== undefined ? intAmt(u.revenue, u.ym + 'の売上') : (prev.revenue || 0),
      cost: u.cost !== undefined ? intAmt(u.cost, u.ym + 'の原価') : (prev.cost || 0),
      note: String(u.note || '').trim().slice(0, 100)
    };
    if (fc) { row.fc = true; row.prob = u.probability !== undefined ? u.probability : (prev.prob ?? 100); }
    map.set(k, row);
  }
  return [...map.values()].sort((a, b) => a.ym.localeCompare(b.ym) || (a.fc ? 1 : 0) - (b.fc ? 1 : 0));
}

const monthSchema = {
  type: 'object',
  properties: {
    ym: { type: 'string', pattern: '^\\d{4}-\\d{2}$', description: '月（YYYY-MM）' },
    revenue: { type: 'integer', description: 'その月の売上（円）。省略すると今の値のまま' },
    cost: { type: 'integer', description: 'その月の原価（円）。省略すると今の値のまま' },
    note: { type: 'string', description: '項目（例：稼働費・広告費。100文字まで）。同じ月に項目ごとに別の行を持てる。merge では月＋確定／見込み＋項目が同じ行を上書き' },
    forecast: { type: 'boolean', description: 'true＝見込みの行（受注・進行中・完了の案件で、まだ確定していない月）。省略・false＝確定の行。同じ月に確定と見込みを1行ずつ持てる。見込みの案件では無視（全部が見込み）' },
    probability: { type: 'integer', minimum: 0, maximum: 100, description: '見込みの行の確度（%）。省略時は100' },
    remove: { type: 'boolean', description: 'true でこの行を消す（ym・forecast・note が同じ行。update_project のみ）' }
  },
  required: ['ym']
};
const projectRef = { type: 'string', description: '案件の ID か名前（名前は完全一致を優先し、なければ部分一致）' };

const TOOLS = [
  {
    name: 'get_profit_summary',
    title: '損益の集計を見る',
    description: '会社全体の売上・原価・粗利を月別に集計します（確定＝受注・進行中・完了、見込みは確度で加重した着地見込みも）。区分別・案件別（粗利の大きい順）の合計も返します。期間は年度（fiscal_year）か from/to（YYYY-MM）。省略すると今の年度。',
    inputSchema: {
      type: 'object',
      properties: {
        fiscal_year: { type: 'integer', description: '年度が始まる年（例：決算期が4月始まりなら 2026 は 2026-04〜2027-03）' },
        from: { type: 'string', pattern: '^\\d{4}-\\d{2}$', description: '開始月 YYYY-MM' },
        to: { type: 'string', pattern: '^\\d{4}-\\d{2}$', description: '終了月 YYYY-MM' },
        category: { type: 'string', description: '区分で絞る（自社事業・広告事業・制作案件）' }
      }
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(args, ctx) {
      const settings = await ctx.h.getSettings(ctx.db);
      const { months, label } = periodMonths(args, settings);
      let list = await loadAll(ctx);
      if (args.category) list = list.filter(p => p.category === args.category);
      list = list.map(p => ({ ...p, mm: projMonths(p) }));
      const rows = monthlyRows(list, months).map(r => ({
        month: r.ym, confirmedRevenue: r.confRev, confirmedCost: r.confCost, confirmedProfit: r.confProfit,
        leadRevenue: r.leadRev, leadRevenueWeighted: Math.round(r.wRev), leadProfitWeighted: Math.round(r.wProfit),
        forecastRevenue: Math.round(r.confRev + r.wRev), forecastProfit: Math.round(r.confProfit + r.wProfit)
      }));
      const sum = k => rows.reduce((n, r) => n + r[k], 0);
      const set = new Set(months);
      const byCat = {};
      const per = [];
      for (const p of list) {
        if (p.status === 'lost') continue;
        const t = totals(p.mm, set);
        if (!t.revenue && !t.cost) continue;
        const c = p.category || '（区分なし）';
        const b = (byCat[c] = byCat[c] || { confirmedRevenue: 0, confirmedCost: 0, confirmedProfit: 0, leadRevenue: 0, leadProfitWeighted: 0 });
        b.confirmedRevenue += t.confRev; b.confirmedCost += t.confCost; b.confirmedProfit += t.confProfit;
        b.leadRevenue += t.fcRev; b.leadProfitWeighted += Math.round(t.fcWProfit);
        per.push({ id: p.id, name: p.name, category: p.category || '', status: STATUS[p.status], probability: p.probability, revenue: t.revenue, cost: t.cost, profit: t.profit,
          confirmedRevenue: t.confRev, confirmedProfit: t.confProfit, forecastRevenue: t.fcRev, forecastProfitWeighted: Math.round(t.fcWProfit) });
      }
      per.sort((a, b) => b.profit - a.profit);
      const totalsOut = {
        confirmedRevenue: sum('confirmedRevenue'), confirmedCost: sum('confirmedCost'), confirmedProfit: sum('confirmedProfit'),
        leadRevenueWeighted: sum('leadRevenueWeighted'), forecastRevenue: sum('forecastRevenue'), forecastProfit: sum('forecastProfit')
      };
      totalsOut.confirmedMarginPct = totalsOut.confirmedRevenue ? Math.round(totalsOut.confirmedProfit / totalsOut.confirmedRevenue * 1000) / 10 : null;
      return { period: label, category: args.category || 'すべて', currency: 'JPY', totals: totalsOut, monthly: rows, byCategory: byCat, projects: per.slice(0, 40), note: '確定＝受注・進行中・完了の案件の「確定」の月とメモ。見込み＝見込みの案件と、確定の案件で見込みにした月（売上×確度で加重）。失注は除外。' };
    }
  },
  {
    name: 'list_projects',
    title: '案件の一覧',
    description: '案件の一覧（ID・名前・区分・状態・確度・取引先・期間・全期間と今年度の売上/原価/粗利）を返します。',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['open', 'lead', 'won', 'active', 'done', 'lost', 'all'], description: 'open＝見込み・受注・進行中（省略時は all）' },
        category: { type: 'string', description: '区分で絞る' },
        query: { type: 'string', description: '名前・取引先の部分一致' }
      }
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(args, ctx) {
      const settings = await ctx.h.getSettings(ctx.db);
      const fyset = new Set(fyMonths(fyOf(jstDate().slice(0, 7), settings.fiscalStartMonth || 4), settings.fiscalStartMonth || 4));
      const st = args.status || 'all';
      const q = String(args.query || '').toLowerCase();
      const list = (await loadAll(ctx)).filter(p =>
        (st === 'all' || (st === 'open' ? ['lead', 'won', 'active'].includes(p.status) : p.status === st)) &&
        (!args.category || p.category === args.category) &&
        (!q || p.name.toLowerCase().includes(q) || (p.client || '').toLowerCase().includes(q)));
      return { count: list.length, categories: CATEGORIES, projects: list.map(p => brief(p, fyset)) };
    }
  },
  {
    name: 'get_project',
    title: '案件の中身を見る',
    description: '1つの案件の詳細（月ごとの売上・原価・メモ、細かな原価・売上メモの明細、月別の合計）を返します。',
    inputSchema: { type: 'object', properties: { project: projectRef }, required: ['project'] },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(args, ctx) {
      const { p } = await findProject(ctx, args.project);
      const mm = projMonths(p);
      return {
        id: p.id, name: p.name, category: p.category || '', status: p.status, statusLabel: STATUS[p.status], probability: p.probability,
        client: p.client || '', note: p.note || '', updatedAt: p.updatedAt,
        plannedMonths: p.months || [],
        entries: (p.entries || []).slice(-300).map(e => ({ id: e.id, date: e.date, kind: e.kind, item: e.item, amount: e.amount })),
        monthlyTotals: mm.map(m => ({ month: m.ym, revenue: m.revenue, cost: m.cost, profit: m.revenue - m.cost, confirmedRevenue: m.confRev, confirmedCost: m.confCost, forecastRevenue: m.fcRev, forecastCost: m.fcCost })),
        total: pick(totals(mm))
      };
    }
  },
  {
    name: 'create_project',
    title: '案件を作る',
    description: '新しい案件を作ります。月ごとの売上・原価もまとめて入れられます。同じ名前の案件がすでにあるときは作らずにエラーを返します（update_project を使ってください）。',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '案件名' },
        category: { type: 'string', enum: CATEGORIES, description: '区分' },
        status: { type: 'string', enum: Object.keys(STATUS), description: '状態（省略時は lead＝見込み）' },
        probability: { type: 'integer', minimum: 0, maximum: 100, description: '確度（%）。見込みのときに使う' },
        client: { type: 'string', description: '取引先' },
        note: { type: 'string', description: 'メモ' },
        months: { type: 'array', items: monthSchema, description: '月ごとの売上・原価' }
      },
      required: ['name', 'category']
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(args, ctx) {
      const { h, db, me } = ctx;
      const name = String(args.name || '').trim();
      const list = await loadAll(ctx);
      const dup = list.find(p => p.name === name);
      if (dup) fail(`「${name}」はすでにあります（ID：${dup.id}）。変更するなら update_project を使ってください`);
      const months = mergeMonths([], args.months, 'replace');
      const v = h.validProject({ name, category: args.category, status: args.status || 'lead', probability: args.probability ?? (args.status && args.status !== 'lead' ? 100 : 50), client: args.client, note: args.note, months });
      const id = h.uid(), now = h.nowIso();
      await h.run(db, 'INSERT INTO projects (id, data, rev, created_by, created_at, updated_by, updated_at) VALUES (?, ?, 1, ?, ?, ?, ?)', id, JSON.stringify(v), me.id, now, me.id, now);
      await h.audit(db, me.id, null, null, 'claude.project.create', { id, name: v.name });
      return { ok: true, message: `「${v.name}」を作りました`, project: { id, ...v, total: pick(totals(projMonths(v))) } };
    }
  },
  {
    name: 'update_project',
    title: '案件を更新する',
    description: '案件の情報や月ごとの売上・原価を書き換えます。months は既定で「月＋確定／見込み＋項目（note）が同じ行だけ上書き、なければ足す（merge）」し、ほかはそのまま。months_mode を replace にすると月の一覧をまるごと置き換えます。行を消すには {ym, forecast, note, remove:true}。確定の行を見込みに変えるときは、確定の行を remove して見込みの行を入れてください。',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectRef,
        name: { type: 'string' }, category: { type: 'string', enum: CATEGORIES }, status: { type: 'string', enum: Object.keys(STATUS) },
        probability: { type: 'integer', minimum: 0, maximum: 100 }, client: { type: 'string' }, note: { type: 'string' },
        months: { type: 'array', items: monthSchema },
        months_mode: { type: 'string', enum: ['merge', 'replace'], description: '既定は merge' }
      },
      required: ['project']
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    async run(args, ctx) {
      const { p } = await findProject(ctx, args.project);
      const next = { ...p };
      for (const k of ['name', 'category', 'status', 'probability', 'client', 'note']) if (args[k] !== undefined) next[k] = args[k];
      if (args.months) next.months = mergeMonths(p.months, args.months, args.months_mode === 'replace' ? 'replace' : 'merge');
      const before = pick(totals(projMonths(p)));
      const v = await save(ctx, p, next, 'claude.project.update');
      const after = pick(totals(projMonths({ ...v, entries: p.entries })));
      return { ok: true, message: `「${v.name}」を更新しました`, id: p.id, months: v.months, totalBefore: before, totalAfter: after };
    }
  },
  {
    name: 'add_entries',
    title: '原価・売上のメモを足す',
    description: '案件に、日付つきの細かな原価・売上（例：撮影用の食材 3,280円）を追加します。月の損益に足し込まれます。一度に100件まで。',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectRef,
        entries: {
          type: 'array', maxItems: 100,
          items: {
            type: 'object',
            properties: {
              date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: '日付 YYYY-MM-DD' },
              kind: { type: 'string', enum: ['cost', 'revenue'], description: 'cost＝原価（既定）／revenue＝売上' },
              item: { type: 'string', description: '品目（何に使ったか・何の売上か）' },
              amount: { type: 'integer', description: '金額（円）' }
            },
            required: ['date', 'item', 'amount']
          }
        }
      },
      required: ['project', 'entries']
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(args, ctx) {
      const { h, db, me } = ctx;
      const { p } = await findProject(ctx, args.project);
      const list = Array.isArray(args.entries) ? args.entries : [];
      if (!list.length) fail('entries が空です');
      if (list.length > 100) fail('一度に入れられるのは100件までです');
      const vals = list.map((e, i) => { try { return h.validEntry(e); } catch (x) { fail(`${i + 1}件目：${x.message}`); } return null; });
      const now = h.nowIso();
      const ids = vals.map(() => h.uid());
      const stmts = vals.map((v, i) => db.prepare('INSERT INTO project_entries (id, project_id, date, kind, item, amount, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(ids[i], p.id, v.date, v.kind, v.item, v.amount, me.id, now));
      await db.batch(stmts);
      await h.audit(db, me.id, null, null, 'claude.entries.add', { id: p.id, count: vals.length, total: vals.reduce((n, v) => n + (v.kind === 'cost' ? -v.amount : v.amount), 0) });
      const cost = vals.filter(v => v.kind === 'cost').reduce((n, v) => n + v.amount, 0), rev = vals.filter(v => v.kind === 'revenue').reduce((n, v) => n + v.amount, 0);
      return { ok: true, message: `「${p.name}」に${vals.length}件入れました（原価 ${cost.toLocaleString('ja-JP')}円・売上 ${rev.toLocaleString('ja-JP')}円）`, entries: vals.map((v, i) => ({ id: ids[i], ...v })) };
    }
  },
  {
    name: 'delete_entry',
    title: '原価・売上のメモを消す',
    description: '案件の細かな原価・売上のメモを1件消します（自分が入れたもの、管理者ならどれでも）。間違えて入れた分の取り消し用。',
    inputSchema: { type: 'object', properties: { project: projectRef, entry_id: { type: 'string', description: 'get_project の entries[].id' } }, required: ['project', 'entry_id'] },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    async run(args, ctx) {
      const { h, db, me } = ctx;
      const { p } = await findProject(ctx, args.project);
      const e = await h.one(db, 'SELECT * FROM project_entries WHERE id = ? AND project_id = ? AND deleted = 0', String(args.entry_id || ''), p.id);
      if (!e) fail('そのメモは見つかりません');
      if (e.created_by !== me.id && me.role !== 'admin') fail('消せるのは入れた本人か管理者だけです');
      await h.run(db, 'UPDATE project_entries SET deleted = 1 WHERE id = ?', e.id);
      await h.audit(db, me.id, null, null, 'claude.entries.delete', { id: p.id, entry: h.entryOut(e) });
      return { ok: true, message: `「${p.name}」の ${e.date} ${e.item}（${e.amount.toLocaleString('ja-JP')}円）を消しました` };
    }
  }
];
