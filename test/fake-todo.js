'use strict';
// テスト用：Todo&Memo の Cloudflare Worker と同じ API（rev による条件付き更新・409・論理削除・seq 差分）
//   node test/fake-todo.js 4566   で単体起動（画面テスト用のサンプルデータ入り）
const http = require('http');
const crypto = require('crypto');

function start({ port = 0, seed = true } = {}) {
  const db = { projects: {}, tasks: {}, memos: {} };
  const images = {};
  let seq = 0;
  const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
  const put = (kind, row) => { db[kind][row.id] = { rev: 1, seq: ++seq, updatedAt: now(), deletedAt: null, ...row }; };
  const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

  if (seed) {
    [['p1', 'private', '買うもの', 'olive', 1], ['p2', 'private', '行政対応', 'clay', 2], ['p3', 'private', '家のこと', 'slate', 3],
      ['b1', 'business', '山田商事 サイト改修', 'petrol', 1], ['b2', 'business', 'ABC社 保守契約', 'indigo', 2]]
      .forEach(([id, scope, name, color, sortOrder]) => put('projects', { id, scope, name, color, sortOrder }));
    let o = 1;
    [['p1', 'コーヒー豆', null, null], ['p1', '食洗機の洗剤', null, null], ['p1', '電池 単4×4', null, null],
      ['p2', '転出届を出す', day(-2), null], ['p2', '確定申告の領収書をまとめる', day(5), null],
      ['p3', 'エアコンのフィルター掃除', day(0), null], ['p3', 'ゴミ袋のストック確認', day(2), null],
      ['p1', '米 5kg', null, day(-3)], ['p2', 'マイナンバーカード更新', null, day(-12)],
      ['b1', 'トップページのワイヤー修正', day(-1), null], ['b1', '先方フィードバックの反映', day(0), null], ['b2', '月次レポート送付', day(1), null]]
      .forEach(([projectId, title, due, completedAt]) => put('tasks', { id: 't' + o, scope: projectId.startsWith('b') ? 'business' : 'private', projectId, title, due, completedAt, sortOrder: o++ }));
    put('memos', { id: 'm1', scope: 'private', title: '年末までにやること', pinned: true, onDashboard: true, sortOrder: 1, blocks: [{ id: 'x1', type: 'text', text: '・年賀状の住所録を更新\n・車検の予約（1月）\n・ふるさと納税の残り枠を確認' }] });
    put('memos', { id: 'm2', scope: 'private', title: 'Wi-Fi・ルーター設定', pinned: false, onDashboard: false, sortOrder: 2, blocks: [{ id: 'x2', type: 'text', text: 'ルーターの管理画面は 192.168.x.x' }] });
    put('memos', { id: 'm3', scope: 'business', title: '山田商事：定例の議事メモ', pinned: true, onDashboard: true, sortOrder: 1, blocks: [{ id: 'x3', type: 'text', text: '・ワイヤーは今週中にもう1案\n・次回は 12/8 14:00〜' }] });
  }

  const FIELDS = {
    projects: ['scope', 'name', 'color', 'sortOrder'],
    tasks: ['scope', 'projectId', 'title', 'due', 'completedAt', 'sortOrder'],
    memos: ['scope', 'title', 'blocks', 'pinned', 'onDashboard', 'sortOrder']
  };
  const json = (res, status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  const body = req => new Promise(r => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => r(Buffer.concat(c))); });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    server.requests.push(req.method + ' ' + p);
    if (p.startsWith('/img/')) {
      const img = images[p.slice(5)];
      if (!img) return json(res, 404, {});
      res.writeHead(200, { 'content-type': img.type }); return res.end(img.buf);
    }
    if (p === '/api/sync' && req.method === 'GET') {
      const since = Number(url.searchParams.get('since') || 0);
      const out = { seq: since, serverTime: new Date().toISOString() };
      for (const k of Object.keys(db)) {
        out[k] = Object.values(db[k]).filter(r => r.seq > since).sort((a, b) => a.seq - b.seq);
        for (const r of out[k]) if (r.seq > out.seq) out.seq = r.seq;
      }
      return json(res, 200, out);
    }
    if (p === '/api/images' && req.method === 'POST') {
      const buf = await body(req);
      const key = crypto.randomUUID() + '.png';
      images[key] = { type: req.headers['content-type'], buf };
      return json(res, 200, { key, url: '/img/' + key });
    }
    const m = p.match(/^\/api\/(projects|tasks|memos)\/([A-Za-z0-9_-]{1,64})$/);
    if (m) {
      const [, kind, id] = m;
      const cur = db[kind][id];
      if (req.method === 'PUT') {
        const b = JSON.parse((await body(req)).toString() || '{}');
        const fields = Object.fromEntries(Object.entries(b).filter(([k]) => FIELDS[kind].includes(k)));
        if (Number(b.rev || 0) === 0) {
          if (!cur) db[kind][id] = { id, ...fields, deletedAt: null, rev: 1, seq: ++seq, updatedAt: now() };
          return json(res, 200, db[kind][id]);
        }
        if (!cur) return json(res, 404, { error: 'not found' });
        if (cur.rev !== Number(b.rev) || cur.deletedAt) return json(res, 409, { conflict: true, current: cur });
        Object.assign(cur, fields, { rev: cur.rev + 1, seq: ++seq, updatedAt: now() });
        return json(res, 200, cur);
      }
      if (req.method === 'DELETE') {
        if (!cur) return json(res, 404, { error: 'not found' });
        if (cur.deletedAt) return json(res, 200, cur);
        if (cur.rev !== Number(url.searchParams.get('rev'))) return json(res, 409, { conflict: true, current: cur });
        Object.assign(cur, { deletedAt: now(), rev: cur.rev + 1, seq: ++seq, updatedAt: now() });
        return json(res, 200, cur);
      }
    }
    return json(res, 404, { error: 'not found' });
  });
  server.db = db;
  server.requests = [];
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => {
    server.base = `http://127.0.0.1:${server.address().port}`;
    resolve(server);
  }));
}

module.exports = { start };
if (require.main === module) start({ port: Number(process.argv[2] || 4566) }).then(s => console.log('fake todo on ' + s.base));
