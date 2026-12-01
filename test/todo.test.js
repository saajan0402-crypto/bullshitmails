'use strict';
// Todo&Memo の接続部分のテスト（偽の Worker を相手に）
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const { createService } = require('../app/service');
const { normalizeBase } = require('../app/core/todo');
const fake = require('./fake-todo');
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exitCode = 1; } else console.log('✓ ' + m); };

(async () => {
  const srv = await fake.start({ seed: true });
  const svc = createService({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'bsj-todo-')), version: '0', platform: 'test', emit: () => {}, openExternal: () => {} });

  let e1 = null;
  try { await svc.call('todo:request', ['GET', '/api/sync?since=0']); } catch (e) { e1 = e.message; }
  ok(e1 && e1.includes('未設定'), '接続先が未設定ならわかるように断る');

  ok(normalizeBase('todo-memo.example.workers.dev/abc') === 'https://todo-memo.example.workers.dev', 'URLは https://ホスト だけに整える');
  let e2 = null; try { normalizeBase('http://evil.example.com'); } catch (e) { e2 = e.message; } ok(e2 && e2.includes('https'), 'http のURLは断る（ローカル以外）');

  // 違うサーバー（Todo の Worker ではない）は断る
  const other = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<html></html>'); });
  await new Promise(r => other.listen(0, '127.0.0.1', r));
  let e3 = null; try { await svc.call('todo:connect', [`http://127.0.0.1:${other.address().port}`]); } catch (e) { e3 = e.message; }
  ok(e3 && e3.includes('ではないようです'), 'Todo のWebアプリでないURLは断る');
  other.close();

  const r = await svc.call('todo:connect', [srv.base + '/somewhere']);
  ok(r.baseUrl === srv.base && svc.store.getSettings().todo.baseUrl === srv.base, '正しいURLならつないで保存する');

  const sync = await svc.call('todo:request', ['GET', '/api/sync?since=0']);
  // スマホ版は「本文なし」が null で届く（JSON での受け渡し）
  const syncNull = await svc.call('todo:request', ['GET', '/api/sync?since=0', null]);
  ok(syncNull.status === 200 && syncNull.data.tasks.length === 12, 'スマホ版の受け渡し（本文が null）でも同期できる');
  const delNull = await svc.call('todo:request', ['DELETE', '/api/tasks/none?rev=1', null]);
  ok(delNull.status === 404, '削除の問い合わせも本文 null で送れる');
  ok(sync.status === 200 && sync.data.projects.length === 5 && sync.data.tasks.length === 12, '差分同期でデータが取れる');

  // 作成 → 更新 → 古い rev での更新は 409 で最新を返す（先祖返りしない）
  const c = await svc.call('todo:request', ['PUT', '/api/tasks/new1', { rev: 0, scope: 'private', projectId: 'p1', title: '牛乳', sortOrder: 99 }]);
  ok(c.status === 200 && c.data.rev === 1, 'タスクを作れる');
  const u = await svc.call('todo:request', ['PUT', '/api/tasks/new1', { rev: 1, title: '牛乳 2本' }]);
  ok(u.status === 200 && u.data.rev === 2, '更新できる');
  const stale = await svc.call('todo:request', ['PUT', '/api/tasks/new1', { rev: 1, title: '古い端末からの上書き' }]);
  ok(stale.status === 409 && stale.data.current.title === '牛乳 2本', '古い内容での上書きは 409 で拒否され、最新が返る');
  const again = await svc.call('todo:request', ['PUT', '/api/tasks/new1', { rev: 0, scope: 'private', projectId: 'p1', title: '二重' }]);
  ok(again.data.title === '牛乳 2本', '同じIDの作成を再送しても二重にならない');

  // 別のリストへ移動（ビジネスへ）
  const mv = await svc.call('todo:request', ['PUT', '/api/tasks/new1', { rev: 2, projectId: 'b1', scope: 'business' }]);
  ok(mv.data.projectId === 'b1' && mv.data.scope === 'business', 'タスクを別のリスト（別の範囲）へ移せる');

  const del = await svc.call('todo:request', ['DELETE', '/api/tasks/new1?rev=3']);
  ok(del.status === 200 && del.data.deletedAt, '削除は論理削除（他の端末から蘇らない）');
  const since = await svc.call('todo:request', ['GET', `/api/sync?since=${sync.data.seq}`]);
  ok(since.data.tasks.some(t => t.id === 'new1' && t.deletedAt), '削除も差分で他の端末に伝わる');

  // 画像（Webアプリ版と同じ /img/ の相対パスで保存）
  const url = await svc.call('todo:upload', [Buffer.from('PNGDATA').toString('base64'), 'image/png']);
  ok(/^\/img\/.+\.png$/.test(url), '画像をアップロードできる（相対パスが返る）');
  const img = await fetch(srv.base + url).then(x => x.text());
  ok(img === 'PNGDATA', 'アップロードした画像が取れる');

  let e4 = null; try { await svc.call('todo:request', ['GET', '/admin']); } catch (e) { e4 = e.message; }
  ok(e4 && e4.includes('不正'), '/api 以外へのアクセスはしない');

  const exp = await svc.call('config:export');
  ok(exp.settings.todo && exp.settings.todo.baseUrl === srv.base, '設定の書き出しに接続先が入る（スマホへ引き継げる）');

  await svc.call('todo:disconnect');
  ok(!svc.store.getSettings().todo.baseUrl, '接続を外せる');

  srv.close();
  console.log(process.exitCode ? '\nFAILED' : '\nALL PASSED');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
