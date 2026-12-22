// 会社用サーバー（server/）のテスト：ローカルの Worker（wrangler dev --local）を空のDBで起動して通しで確かめる
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jstDate, addDays, isoAt } from '../src/biz/labor.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srv = path.join(root, 'server');
const PORT = 4590 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const state = fs.mkdtempSync('/tmp/bizstate-');
const wrangler = path.join(srv, 'node_modules/.bin/wrangler');
if (!fs.existsSync(wrangler)) { console.log('- server/node_modules がないので会社サーバーのテストをとばします（cd server && npm ci）'); process.exit(0); }

let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); console.log('✓ ' + name); pass++; } catch (e) { console.log('✗ ' + name + '\n  ' + (e.stack || e.message).split('\n').slice(0, 4).join('\n  ')); fail++; } };
const api = async (method, p, body, token) => {
  const res = await fetch(BASE + p, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

execFileSync(wrangler, ['d1', 'execute', 'bullshitjobs-biz', '--local', '--persist-to', state, '--file=schema.sql'], { cwd: srv, stdio: 'ignore' });
const proc = spawn(wrangler, ['dev', '--local', '--port', String(PORT), '--persist-to', state, '--ip', '127.0.0.1'], { cwd: srv, stdio: 'ignore', detached: true });
const stop = () => { try { process.kill(-proc.pid); } catch (e) { /* noop */ } fs.rmSync(state, { recursive: true, force: true }); };
process.on('exit', stop);
for (let i = 0; i < 90; i++) { try { const r = await fetch(BASE + '/api/health'); if (r.ok) break; } catch (e) { /* 起動待ち */ } await new Promise(r => setTimeout(r, 500)); }

const today = jstDate();
let A, B, Bid, Cid, C;

await t('最初は未設定・誰でも1回だけ管理者を作れる', async () => {
  assert.equal((await api('GET', '/api/health')).data.ready, false);
  const r = await api('POST', '/api/setup', { name: '社長', companyName: 'テスト株式会社', device: 'PC' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); A = r.data.token; assert.equal(r.data.user.role, 'admin');
  const again = await api('POST', '/api/setup', { name: '乗っ取り' });
  assert.equal(again.status, 409);
  assert.equal((await api('GET', '/api/health')).data.ready, true);
});
await t('合言葉なし・偽の合言葉は断る', async () => {
  assert.equal((await api('GET', '/api/me')).status, 401);
  assert.equal((await api('GET', '/api/me', null, 'nope')).status, 401);
  const me = await api('GET', '/api/me', null, A);
  assert.equal(me.data.isAdmin, true); assert.equal(me.data.settings.companyName, 'テスト株式会社');
});
await t('社員を作って招待コードで参加（コードは1回だけ）', async () => {
  const u = await api('POST', '/api/admin/users', { name: '山田', hireDate: '2024-04-01', weeklyDays: 5 }, A);
  assert.equal(u.status, 200); Bid = u.data.user.id;
  const inv = await api('POST', `/api/admin/users/${Bid}/invite`, {}, A);
  assert.match(inv.data.code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  const j = await api('POST', '/api/join', { code: inv.data.code.toLowerCase(), device: 'Pixel' });
  assert.equal(j.status, 200); B = j.data.token; assert.equal(j.data.user.name, '山田');
  assert.equal((await api('POST', '/api/join', { code: inv.data.code })).status, 403);
  assert.equal((await api('POST', '/api/join', { code: 'AAAAA-AAAAA' })).status, 403);
});
await t('社員は管理者の操作・他人のデータを触れない', async () => {
  assert.equal((await api('POST', '/api/admin/users', { name: 'x' }, B)).status, 403);
  assert.equal((await api('GET', '/api/overview?user=all', null, B)).status, 403);
  const me = await api('GET', '/api/me', null, A);
  assert.equal((await api('GET', `/api/overview?user=${me.data.user.id}`, null, B)).status, 403);
  const users = await api('GET', '/api/users', null, B);
  assert.equal(users.data.users[0].hireDate, undefined); // 社員には名前と役割だけ
});
await t('打刻：出勤→休憩→戻り→退勤、二重打刻は断る', async () => {
  let r = await api('POST', '/api/punch', { kind: 'in' }, B); assert.equal(r.status, 200); assert.ok(r.data.day.in);
  assert.equal((await api('POST', '/api/punch', { kind: 'in' }, B)).status, 409);
  assert.equal((await api('POST', '/api/punch', { kind: 'break_end' }, B)).status, 409);
  r = await api('POST', '/api/punch', { kind: 'break_start' }, B); assert.equal(r.data.day.breaks.length, 1);
  r = await api('POST', '/api/punch', { kind: 'break_end' }, B); assert.ok(r.data.day.breaks[0].e);
  r = await api('POST', '/api/punch', { kind: 'out' }, B); assert.ok(r.data.day.out);
  assert.equal((await api('POST', '/api/punch', { kind: 'out' }, B)).status, 409);
  r = await api('POST', '/api/punch', { kind: 'in' }, B); // 同じ日にもう一度出勤 → 間は休憩
  assert.equal(r.data.day.out, null); assert.equal(r.data.day.breaks.length, 2);
  await api('POST', '/api/punch', { kind: 'out' }, B);
});
await t('有給は入社日から自動で付与される', async () => {
  const r = await api('GET', '/api/overview', null, B);
  const g = r.data.grants.map(x => [x.date, x.days, x.source]);
  assert.deepEqual(g.slice(0, 2), [['2024-10-01', 10, 'auto'], ['2025-10-01', 11, 'auto']]);
  assert.equal(r.data.days.length, 1);
});
await t('休暇の申請→承認で記録。残日数が足りないと断る', async () => {
  const req = await api('POST', '/api/requests', { type: 'leave', date: addDays(today, 3), payload: { kind: 'paid', unit: 'full' }, reason: '私用' }, B);
  assert.equal(req.status, 200); assert.equal(req.data.request.status, 'pending');
  const pend = await api('GET', '/api/requests?scope=all&status=pending', null, A);
  assert.equal(pend.data.requests.length, 1);
  const ok = await api('POST', `/api/requests/${req.data.request.id}/decide`, { approve: true }, A);
  assert.equal(ok.data.request.status, 'approved');
  const ov = await api('GET', '/api/overview', null, B);
  assert.equal(ov.data.leaves.length, 1);
  assert.equal((await api('POST', `/api/requests/${req.data.request.id}/decide`, { approve: true }, A)).status, 409);
  // 入社したばかりで付与がない人
  const u = await api('POST', '/api/admin/users', { name: '新人', hireDate: today }, A); Cid = u.data.user.id;
  const inv = await api('POST', `/api/admin/users/${Cid}/invite`, {}, A);
  C = (await api('POST', '/api/join', { code: inv.data.code })).data.token;
  const no = await api('POST', '/api/requests', { type: 'leave', date: addDays(today, 1), payload: { kind: 'paid', unit: 'full' } }, C);
  assert.equal(no.status, 409); assert.match(no.data.error, /残日数/);
  const sp = await api('POST', '/api/requests', { type: 'leave', date: addDays(today, 1), payload: { kind: 'special', unit: 'full' } }, C);
  assert.equal(sp.status, 200); // 特別休暇は残日数に関係なく申請できる
});
await t('打刻の修正申請→承認で書き換わり、記録が残る', async () => {
  const d = addDays(today, -1);
  const bad = await api('POST', '/api/requests', { type: 'fix', date: d, payload: { in: isoAt(d, '18:00'), out: isoAt(d, '09:00') } }, B);
  assert.equal(bad.status, 400);
  const r = await api('POST', '/api/requests', { type: 'fix', date: d, payload: { in: isoAt(d, '09:00'), out: isoAt(d, '18:30'), breaks: [{ s: isoAt(d, '12:00'), e: isoAt(d, '13:00') }] }, reason: '打刻忘れ' }, B);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  await api('POST', `/api/requests/${r.data.request.id}/decide`, { approve: true }, A);
  const ov = await api('GET', '/api/overview', null, B);
  const day = ov.data.days.find(x => x.date === d);
  assert.equal(day.out, isoAt(d, '18:30')); assert.equal(day.breaks.length, 1);
  const au = await api('GET', `/api/admin/audit?user=${Bid}`, null, A);
  assert.ok(au.data.audit.some(x => x.action === 'day.fix' && x.detail.requestId === r.data.request.id));
});
await t('管理者の直接修正・自分の申請の取り消し', async () => {
  const d = addDays(today, -2);
  const r = await api('PUT', `/api/admin/days/${Bid}/${d}`, { in: isoAt(d, '10:00'), out: isoAt(d, '02:00', 1), breaks: [], note: '深夜対応' }, A);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.day.note, '深夜対応');
  const req = await api('POST', '/api/requests', { type: 'leave', date: addDays(today, 5), payload: { kind: 'paid', unit: 'am' } }, B);
  assert.equal((await api('POST', `/api/requests/${req.data.request.id}/cancel`, {}, C)).status, 403);
  assert.equal((await api('POST', `/api/requests/${req.data.request.id}/cancel`, {}, B)).data.request.status, 'cancelled');
});
await t('管理者は全員分をまとめて取れる', async () => {
  const r = await api('GET', '/api/overview?user=all', null, A);
  assert.equal(r.data.users.length, 3);
  assert.ok(r.data.days.some(d => d.userId === Bid));
});
await t('案件：全員が見て編集・先祖返りは409・削除は作成者か管理者', async () => {
  const p = await api('PUT', '/api/projects/p1', { name: 'Webサイト制作', client: 'A社', status: 'lead', probability: 60, months: [{ ym: '2027-01', revenue: 1000000, cost: 400000 }] }, B);
  assert.equal(p.status, 200); assert.equal(p.data.project.rev, 1);
  const up = await api('PUT', '/api/projects/p1', { ...p.data.project, status: 'won' }, A);
  assert.equal(up.data.project.rev, 2); assert.equal(up.data.project.status, 'won');
  const stale = await api('PUT', '/api/projects/p1', { ...p.data.project, note: '古い画面から' }, B);
  assert.equal(stale.status, 409); assert.equal(stale.data.project.rev, 2);
  assert.equal((await api('PUT', '/api/projects/p2', { name: '' }, B)).status, 400);
  assert.equal((await api('PUT', '/api/projects/p2', { name: 'x', months: [{ ym: '2027-1' }] }, B)).status, 400); // 月の形がおかしい
  await api('PUT', '/api/projects/p3', { name: '社長の案件' }, A);
  assert.equal((await api('DELETE', '/api/projects/p3', null, B)).status, 403);
  assert.equal((await api('DELETE', '/api/projects/p1', null, B)).status, 200);
  const list = await api('GET', '/api/projects', null, C);
  assert.deepEqual(list.data.projects.map(x => x.id), ['p3']);
});
await t('管理者（経営者）には有給を自動で付与しない', async () => {
  const me = await api('GET', '/api/me', null, A);
  await api('PUT', `/api/admin/users/${me.data.user.id}`, { name: '社長', hireDate: '2015-04-01', role: 'admin' }, A);
  const r = await api('GET', `/api/overview?user=all`, null, A);
  assert.equal(r.data.grants.filter(g => g.userId === me.data.user.id).length, 0);
  assert.ok(r.data.grants.some(g => g.userId === Bid));
});
await t('社員は自分の出退勤・休憩を直せる（手動の印と記録が残る）', async () => {
  const d = addDays(today, -4);
  const r = await api('PUT', `/api/days/${d}`, { in: isoAt(d, '09:30'), out: isoAt(d, '18:45'), breaks: [{ s: isoAt(d, '11:00'), e: isoAt(d, '11:20') }, { s: isoAt(d, '15:00'), e: isoAt(d, '15:40') }], reason: '休憩ボタンを押し忘れ' }, C);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.day.manual, true); assert.equal(r.data.day.breaks.length, 2);
  const au = await api('GET', `/api/admin/audit?user=${Cid}&date=${d}`, null, A);
  assert.equal(au.data.audit[0].action, 'day.self'); assert.equal(au.data.audit[0].detail.reason, '休憩ボタンを押し忘れ');
  assert.equal((await api('PUT', `/api/days/${addDays(today, 1)}`, { in: isoAt(addDays(today, 1), '09:00') }, C)).status, 400);
  assert.equal((await api('PUT', `/api/days/${addDays(today, -40)}`, { in: isoAt(addDays(today, -40), '09:00') }, C)).status, 400);
  const open2 = await api('PUT', `/api/days/${d}`, { in: isoAt(d, '09:30'), out: isoAt(d, '18:45'), breaks: [{ s: isoAt(d, '11:00') }] }, C);
  assert.equal(open2.status, 400); // 退勤済みなのに終わりのない休憩
  // 勤務中の今日：休憩を押し忘れていた分を足しても勤務中のまま
  await api('POST', '/api/punch', { kind: 'in' }, C);
  const ov = await api('GET', '/api/overview', null, C);
  const t0 = ov.data.days.find(x => x.date === today);
  const fix = await api('PUT', `/api/days/${today}`, { in: t0.in, out: null, breaks: [{ s: t0.in, e: new Date(Date.parse(t0.in) + 60000).toISOString() }] }, C);
  assert.equal(fix.status, 200, JSON.stringify(fix.data)); assert.equal(fix.data.day.out, null);
  assert.equal((await api('POST', '/api/punch', { kind: 'break_start' }, C)).status, 200);
  assert.equal((await api('POST', '/api/punch', { kind: 'out' }, C)).data.day.breaks.length, 2);
  await api('PUT', '/api/admin/settings', { selfEdit: false }, A);
  assert.equal((await api('PUT', `/api/days/${d}`, { in: isoAt(d, '09:00') }, C)).status, 403);
  await api('PUT', '/api/admin/settings', { selfEdit: true }, A);
});
await t('休暇は社員が自分で登録できる（承認・理由なし）・自分で入れた分だけ取り消せる', async () => {
  const d = addDays(today, 9);
  const r = await api('POST', '/api/leaves', { date: d, kind: 'paid', unit: 'full' }, B);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.leave.date, d); assert.equal(r.data.leave.createdBy, r.data.leave.userId);
  const ov = await api('GET', '/api/overview', null, B);
  assert.ok(ov.data.leaves.some(l => l.id === r.data.leave.id)); // すぐ反映（承認待ちにならない）
  assert.equal((await api('POST', '/api/leaves', { date: d, kind: 'paid', unit: 'am' }, B)).status, 409); // 同じ日に重複
  assert.equal((await api('POST', '/api/leaves', { date: addDays(today, 10), kind: 'paid', unit: 'full' }, C)).status, 409); // 残日数なし
  assert.equal((await api('POST', '/api/leaves', { date: d, kind: 'paid', unit: 'full' }, A)).status, 400); // 管理者は対象外
  assert.equal((await api('DELETE', `/api/leaves/${r.data.leave.id}`, null, C)).status, 404); // 他人のは消せない
  const byAdmin = await api('POST', '/api/admin/leaves', { userId: Bid, date: addDays(today, 11), kind: 'special', unit: 'full' }, A);
  assert.equal((await api('DELETE', `/api/leaves/${byAdmin.data.leave.id}`, null, B)).status, 403); // 管理者が入れた分は管理者が
  assert.equal((await api('DELETE', `/api/leaves/${r.data.leave.id}`, null, B)).status, 200);
  await api('DELETE', `/api/admin/leaves/${byAdmin.data.leave.id}`, null, A);
  const au = await api('GET', `/api/admin/audit?user=${Bid}`, null, A);
  assert.ok(au.data.audit.some(x => x.action === 'leave.add' && x.date === d));
});
await t('休憩が法定より短いと退勤できない・取り忘れた休憩を入れれば退勤できる', async () => {
  // 7時間前に出勤した状態を作る（管理者が入れる）
  const cin = new Date(Date.now() - 7 * 3600e3 - 5 * 60e3).toISOString();
  const dd = jstDate(cin);
  await api('PUT', `/api/admin/days/${Bid}/${dd}`, { in: cin, out: null, breaks: [{ s: new Date(Date.parse(cin) + 3600e3).toISOString(), e: new Date(Date.parse(cin) + 3600e3 + 10 * 60e3).toISOString() }] }, A);
  let r = await api('POST', '/api/punch', { kind: 'out' }, B);
  assert.equal(r.status, 409, JSON.stringify(r.data)); assert.equal(r.data.code, 'break_short');
  assert.equal(r.data.required, 45); assert.equal(r.data.breakMin, 10); assert.equal(r.data.need, 35); assert.match(r.data.error, /あと35分/);
  // 足りない分だけ足してもまだ短い → 断る
  const s1 = new Date(Date.parse(cin) + 3 * 3600e3).toISOString();
  r = await api('POST', '/api/punch', { kind: 'out', addBreaks: [{ s: s1, e: new Date(Date.parse(s1) + 20 * 60e3).toISOString() }] }, B);
  assert.equal(r.status, 409); assert.equal(r.data.need, 15);
  // 重なり・範囲外は断る
  r = await api('POST', '/api/punch', { kind: 'out', addBreaks: [{ s: new Date(Date.parse(cin) + 3600e3).toISOString(), e: new Date(Date.parse(cin) + 2 * 3600e3).toISOString() }] }, B);
  assert.equal(r.status, 400);
  r = await api('POST', '/api/punch', { kind: 'out', addBreaks: [{ s: new Date(Date.parse(cin) - 3600e3).toISOString(), e: cin }] }, B);
  assert.equal(r.status, 400);
  r = await api('POST', '/api/punch', { kind: 'out', addBreaks: [{ s: s1, e: new Date(Date.parse(s1) + 35 * 60e3).toISOString() }] }, B);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.ok(r.data.day.out); assert.equal(r.data.day.breaks.length, 2);
  // 自分で直すときも、休憩が短い勤務にはできない
  const bad = await api('PUT', `/api/days/${dd}`, { in: r.data.day.in, out: r.data.day.out, breaks: [] }, B);
  assert.equal(bad.status, 409); assert.match(bad.data.error, /休憩があと/);
  await api('PUT', `/api/admin/days/${Bid}/${dd}`, { in: null, out: null, breaks: [] }, A);
});
await t('案件の原価メモ：だれでも追加・一覧に入る・削除は書いた人か管理者', async () => {
  await api('PUT', '/api/projects/anoma', { name: 'Anomasala', category: '自社事業', status: 'active' }, A);
  const e1 = await api('POST', '/api/projects/anoma/entries', { date: today, item: '撮影用の食材', amount: '3,280' }, C);
  assert.equal(e1.status, 200, JSON.stringify(e1.data)); assert.equal(e1.data.entry.amount, 3280); assert.equal(e1.data.entry.kind, 'cost');
  await api('POST', '/api/projects/anoma/entries', { date: today, kind: 'revenue', item: 'スパイス販売', amount: 12000 }, A);
  assert.equal((await api('POST', '/api/projects/anoma/entries', { date: today, item: '', amount: 100 }, C)).status, 400);
  assert.equal((await api('POST', '/api/projects/anoma/entries', { date: today, item: 'x', amount: 0 }, C)).status, 400);
  const list = await api('GET', '/api/projects', null, C);
  const pj = list.data.projects.find(x => x.id === 'anoma');
  assert.equal(pj.entries.length, 2); assert.equal(pj.category, '自社事業');
  const other = pj.entries.find(x => x.kind === 'revenue');
  assert.equal((await api('DELETE', `/api/projects/anoma/entries/${other.id}`, null, C)).status, 403);
  assert.equal((await api('PUT', `/api/projects/anoma/entries/${e1.data.entry.id}`, { date: today, item: '撮影用の食材（鶏肉）', amount: 3500 }, C)).data.entry.amount, 3500);
  assert.equal((await api('DELETE', `/api/projects/anoma/entries/${e1.data.entry.id}`, null, C)).status, 200);
  const up = await api('PUT', '/api/projects/anoma', { ...pj, note: 'メモ' }, A);
  assert.equal(up.data.project.entries.length, 1); // 案件を保存してもメモは消えない
});
await t('Todo：社員ひとりずつ別々・最初のリスト・先祖返りは409・論理削除', async () => {
  const s0 = await api('GET', '/api/todo/sync?since=0', null, C);
  assert.equal(s0.status, 200); assert.deepEqual(s0.data.projects.map(p => p.name).sort(), ['プライベート', '仕事']);
  const t1 = await api('PUT', '/api/todo/tasks/t_abc', { scope: 'business', projectId: 'p_work', title: '見積もりを送る', sortOrder: 1, rev: 0 }, C);
  assert.equal(t1.data.rev, 1); assert.equal(t1.data.title, '見積もりを送る');
  assert.equal((await api('PUT', '/api/todo/tasks/t_abc', { title: '二重送信', rev: 0 }, C)).data.title, '見積もりを送る'); // 再送は冪等
  const up = await api('PUT', '/api/todo/tasks/t_abc', { title: '見積もりを送る（A社）', rev: 1 }, C);
  assert.equal(up.data.rev, 2);
  const stale = await api('PUT', '/api/todo/tasks/t_abc', { title: '古い端末から', rev: 1 }, C);
  assert.equal(stale.status, 409); assert.equal(stale.data.current.title, '見積もりを送る（A社）');
  // 別の社員・管理者からは見えない（同じIDでも別物）
  const other = await api('GET', '/api/todo/sync?since=0', null, A);
  assert.ok(!other.data.tasks.some(x => x.id === 't_abc'));
  assert.equal((await api('PUT', '/api/todo/tasks/t_abc', { title: '乗っ取り', rev: 2 }, A)).status, 404);
  const del = await api('DELETE', '/api/todo/tasks/t_abc?rev=2', null, C);
  assert.ok(del.data.deletedAt);
  const since = await api('GET', `/api/todo/sync?since=${s0.data.seq}`, null, C);
  assert.ok(since.data.tasks.some(x => x.id === 't_abc' && x.deletedAt));
  assert.equal((await api('GET', '/api/todo/sync?since=0')).status, 401);
});
await t('Todo：画像（大きめでも分割して保存・<img>で読める）', async () => {
  const big = new Uint8Array(2 * 1024 * 1024 + 123); for (let i = 0; i < big.length; i++) big[i] = i % 251;
  const res = await fetch(BASE + '/api/todo/images', { method: 'POST', headers: { 'content-type': 'image/png', authorization: 'Bearer ' + C }, body: big });
  const d = await res.json();
  assert.equal(res.status, 200, JSON.stringify(d)); assert.match(d.url, /^\/img\/[\w-]+\.png$/);
  const img = await fetch(BASE + d.url);
  assert.equal(img.headers.get('content-type'), 'image/png');
  const got = new Uint8Array(await img.arrayBuffer());
  assert.equal(got.length, big.length); assert.equal(got[1234567], big[1234567]);
  const bad = await fetch(BASE + '/api/todo/images', { method: 'POST', headers: { 'content-type': 'text/plain', authorization: 'Bearer ' + C }, body: 'x' });
  assert.equal(bad.status, 415);
});
await t('Googleカレンダー：管理者が預けた設定を社員が受け取れる（設定一覧には出ない）', async () => {
  assert.equal((await api('GET', '/api/google-client', null, C)).status, 404);
  assert.equal((await api('PUT', '/api/admin/google-client', { clientId: 'x.apps.googleusercontent.com', clientSecret: 's' }, C)).status, 403);
  assert.equal((await api('PUT', '/api/admin/google-client', { clientId: 'bad', clientSecret: 's' }, A)).status, 400);
  await api('PUT', '/api/admin/google-client', { clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'GOCSPX-test' }, A);
  const g = await api('GET', '/api/google-client', null, C);
  assert.equal(g.data.clientId, '123-abc.apps.googleusercontent.com'); assert.equal(g.data.clientSecret, 'GOCSPX-test');
  const me = await api('GET', '/api/me', null, C);
  assert.ok(!JSON.stringify(me.data.settings).includes('GOCSPX')); // 設定の一覧には秘密を入れない
  assert.equal((await api('GET', '/api/google-client/status', null, C)).data.shared, true);
  assert.equal((await api('DELETE', '/api/admin/google-client', null, A)).data.shared, false);
});
await t('休日の設定：社員は承認なしで過去も未来も・管理者は他人の分も', async () => {
  const fut = addDays(today, 20), past = addDays(today, -30);
  const r = await api('PUT', `/api/holidays/${fut}`, { kind: 'off', note: '振替休日' }, C);
  assert.equal(r.status, 200); assert.equal(r.data.holiday.kind, 'off');
  await api('PUT', `/api/holidays/${past}`, { kind: 'work', note: '出勤日' }, C);
  const ov = await api('GET', '/api/overview', null, C);
  assert.deepEqual(ov.data.holidays.map(h => h.kind).sort(), ['off', 'work']);
  assert.equal((await api('PUT', `/api/holidays/${fut}`, { kind: 'nope' }, C)).status, 400);
  assert.equal((await api('PUT', `/api/admin/holidays/${Cid}/${fut}`, { kind: null }, C)).status, 403);
  assert.equal((await api('PUT', `/api/admin/holidays/${Cid}/${fut}`, { kind: null }, A)).data.holiday, null);
  const au = await api('GET', `/api/admin/audit?user=${Cid}&date=${past}`, null, A);
  assert.equal(au.data.audit[0].action, 'holiday.work');
});
await t('Excel の取り込み：下見→取り込み・記録がある日は飛ばす', async () => {
  const d1 = addDays(today, -60), d2 = addDays(today, -59), d3 = addDays(today, -4); // d3 はすでにアプリに記録あり
  const payload = { userId: Cid, fileName: 'test.xlsx',
    days: [{ date: d1, in: isoAt(d1, '10:00'), out: isoAt(d1, '19:00'), breaks: [{ s: isoAt(d1, '14:00'), e: isoAt(d1, '15:00') }], note: '' },
           { date: d3, in: isoAt(d3, '10:00'), out: isoAt(d3, '19:00'), breaks: [] },
           { date: d2, in: isoAt(d2, '19:00'), out: isoAt(d2, '10:00'), breaks: [] }],
    leaves: [{ date: addDays(today, -58), kind: 'special', unit: 'full' }],
    holidays: [{ date: addDays(today, -57), kind: 'off', note: '公休' }] };
  assert.equal((await api('POST', '/api/admin/import', payload, C)).status, 403);
  const dry = await api('POST', '/api/admin/import', { ...payload, dryRun: true }, A);
  assert.equal(dry.data.days, 1); assert.equal(dry.data.skipped, 1); assert.equal(dry.data.errors.length, 1);
  let ov = await api('GET', `/api/overview?user=${Cid}`, null, A);
  assert.ok(!ov.data.days.some(d => d.date === d1)); // 下見では入らない
  const r = await api('POST', '/api/admin/import', payload, A);
  assert.equal(r.data.days, 1); assert.equal(r.data.leaves, 1); assert.equal(r.data.holidays, 1);
  ov = await api('GET', `/api/overview?user=${Cid}`, null, A);
  const day = ov.data.days.find(d => d.date === d1);
  assert.equal(day.imported, true); assert.equal(day.manual, false);
  assert.ok(ov.data.holidays.some(h => h.date === addDays(today, -57)));
  const again = await api('POST', '/api/admin/import', payload, A);
  assert.equal(again.data.days, 0); // 2回目は全部飛ばす
});
await t('有給のルールを「毎年7/1に20日」に変えると、自動の付与が作り直される', async () => {
  await api('PUT', '/api/admin/settings', { leaveMode: 'fixed', leaveGrantMonth: 7, leaveGrantDay: 1, leaveGrantDays: 20, leaveExpireMonths: 24, fiveDayWarnMonths: 4 }, A);
  const ov = await api('GET', `/api/overview?user=${Bid}`, null, A);
  const auto = ov.data.grants.filter(g => g.source === 'auto' && !g.deleted).map(g => [g.date, g.days]);
  assert.deepEqual(auto.slice(0, 2), [['2024-07-01', 20], ['2025-07-01', 20]]);
  assert.equal((await api('PUT', '/api/admin/settings', { leaveExpireMonths: 12 }, A)).status, 400);
  await api('PUT', '/api/admin/settings', { leaveMode: 'law' }, A);
  const back = await api('GET', `/api/overview?user=${Bid}`, null, A);
  assert.equal(back.data.grants.filter(g => g.source === 'auto' && !g.deleted)[0].date, '2024-10-01');
});
await t('Claude 連携：OAuth（登録・接続コード・PKCE・入れ替え）→ MCP で損益を読み、案件に書き込む', async () => {
  const crypto = await import('node:crypto');
  // 未ログインの /mcp は 401 と案内
  let r = await fetch(BASE + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 401); assert.match(r.headers.get('www-authenticate'), /resource_metadata="http:\/\/127\.0\.0\.1:\d+\/\.well-known\/oauth-protected-resource"/);
  const prm = await (await fetch(BASE + '/.well-known/oauth-protected-resource')).json();
  assert.equal(prm.resource, BASE + '/mcp'); assert.equal(prm.authorization_servers[0], BASE);
  const asm = await (await fetch(BASE + '/.well-known/oauth-authorization-server')).json();
  assert.deepEqual(asm.code_challenge_methods_supported, ['S256']); assert.ok(asm.registration_endpoint);
  // claude.ai 以外の戻り先は登録させない
  assert.equal((await fetch(asm.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['https://evil.example/cb'] }) })).status, 400);
  const reg = await (await fetch(asm.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'none' }) })).json();
  assert.match(reg.client_id, /^bsj_/);
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_challenge: challenge, code_challenge_method: 'S256', state: 'st8', scope: 'projects', resource: BASE + '/mcp' });
  const pg = await fetch(asm.authorization_endpoint + '?' + q);
  assert.equal(pg.status, 200); assert.match(await pg.text(), /接続コード/);
  // アプリで接続コードを発行（社員 B）
  const cc = await api('POST', '/api/claude/code', {}, B);
  assert.match(cc.data.code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/); assert.equal(cc.data.url, BASE + '/mcp');
  const post = (code, decision = 'allow') => fetch(asm.authorization_endpoint, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ ...Object.fromEntries(q), connect_code: code, decision }) });
  r = await post('AAAAA-AAAAA'); assert.equal(r.status, 200); assert.match(await r.text(), /違うか/);
  r = await post(cc.data.code.toLowerCase());
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get('location'));
  assert.equal(loc.origin + loc.pathname, 'https://claude.ai/api/mcp/auth_callback'); assert.equal(loc.searchParams.get('state'), 'st8');
  r = await post(cc.data.code); assert.equal(r.status, 200); // 接続コードは1回だけ
  const tok = body => fetch(asm.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  r = await tok({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), redirect_uri: 'https://claude.ai/api/mcp/auth_callback', client_id: reg.client_id, code_verifier: 'x'.repeat(50) });
  assert.equal(r.status, 400); // PKCE が合わない（コードも使い捨て）
  // もう一度つなぎ直して正しく
  const cc2 = await api('POST', '/api/claude/code', {}, B);
  const loc2 = new URL((await post(cc2.data.code)).headers.get('location'));
  r = await tok({ grant_type: 'authorization_code', code: loc2.searchParams.get('code'), redirect_uri: 'https://claude.ai/api/mcp/auth_callback', client_id: reg.client_id, code_verifier: verifier });
  const t1 = await r.json(); assert.equal(r.status, 200, JSON.stringify(t1)); assert.ok(t1.access_token && t1.refresh_token); assert.equal(t1.token_type, 'Bearer');
  // 入れ替え：新しいのがもらえて、古いリフレッシュトークンは使えない
  const t2 = await (await tok({ grant_type: 'refresh_token', refresh_token: t1.refresh_token, client_id: reg.client_id })).json();
  assert.ok(t2.access_token && t2.refresh_token !== t1.refresh_token);
  const again = await tok({ grant_type: 'refresh_token', refresh_token: t1.refresh_token, client_id: reg.client_id });
  assert.equal(again.status, 400); assert.equal((await again.json()).error, 'invalid_grant');
  // MCP
  let n = 0;
  const mcp = async (method, params, token = t2.access_token) => {
    const res = await fetch(BASE + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const init = await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.data.result.protocolVersion, '2025-06-18'); assert.equal(init.data.result.serverInfo.title, 'BullShitProjects');
  const note = await fetch(BASE + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + t2.access_token }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  assert.equal(note.status, 202);
  const tl = await mcp('tools/list', {});
  const names = tl.data.result.tools.map(x => x.name);
  for (const k of ['get_profit_summary', 'list_projects', 'get_project', 'create_project', 'update_project', 'add_entries', 'delete_entry']) assert.ok(names.includes(k), k);
  assert.equal(tl.data.result.tools.find(x => x.name === 'get_profit_summary').annotations.readOnlyHint, true);
  const call = async (name, args) => { const x = await mcp('tools/call', { name, arguments: args }); return x.data.result; };
  const ym = today.slice(0, 7), ym2 = addDays(today, 40).slice(0, 7);
  let res = await call('create_project', { name: '資金繰りテスト案件', category: '制作案件', status: 'won', client: 'A社', months: [{ ym, revenue: 1000000, cost: 300000 }] });
  assert.ok(!res.isError, JSON.stringify(res)); const pid = res.structuredContent.project.id;
  res = await call('create_project', { name: '資金繰りテスト案件', category: '制作案件' }); assert.equal(res.isError, true); // 同じ名前は作らない
  res = await call('update_project', { project: '資金繰りテスト', months: [{ ym: ym2, revenue: 500000, cost: 100000 }, { ym, cost: 350000 }] });
  assert.ok(!res.isError, JSON.stringify(res));
  assert.deepEqual(res.structuredContent.months.map(m => [m.ym, m.revenue, m.cost]), [[ym, 1000000, 350000], [ym2, 500000, 100000]].sort());
  // 先の月を見込み（確度50%）にする：確定の行を消して見込みの行を入れる
  res = await call('update_project', { project: pid, months: [{ ym: ym2, remove: true }, { ym: ym2, forecast: true, probability: 50, revenue: 500000, cost: 100000 }] });
  assert.ok(!res.isError, JSON.stringify(res));
  assert.deepEqual(res.structuredContent.months.map(m => [m.ym, !!m.fc]), [[ym, false], [ym2, true]].sort());
  assert.equal(res.structuredContent.totalAfter.forecastRevenue, 500000); assert.equal(res.structuredContent.totalAfter.forecastProfitWeighted, 200000);
  const s2 = (await call('get_profit_summary', { from: ym2, to: ym2 })).structuredContent.monthly[0];
  assert.ok(s2.leadRevenueWeighted >= 250000 && s2.leadProfitWeighted >= 200000, JSON.stringify(s2));
  res = await call('update_project', { project: pid, months: [{ ym: ym2, forecast: true, remove: true }, { ym: ym2, revenue: 500000, cost: 100000 }] });
  // 同じ月に項目ごとに足す・項目が同じ行は上書き
  res = await call('update_project', { project: pid, months: [{ ym: ym2, note: '広告費', revenue: 590000, cost: 500000 }, { ym: ym2, note: '稼働費', forecast: true, probability: 80, revenue: 300000 }] });
  assert.ok(!res.isError, JSON.stringify(res));
  assert.equal(res.structuredContent.months.filter(m => m.ym === ym2).length, 3);
  res = await call('update_project', { project: pid, months: [{ ym: ym2, note: '広告費', revenue: 600000, cost: 500000 }] });
  assert.equal(res.structuredContent.months.find(m => m.ym === ym2 && m.note === '広告費').revenue, 600000);
  assert.equal(res.structuredContent.months.filter(m => m.ym === ym2).length, 3);
  res = await call('update_project', { project: pid, months: [{ ym: ym2, note: '広告費', remove: true }, { ym: ym2, note: '稼働費', forecast: true, remove: true }] });
  assert.equal(res.structuredContent.months.filter(m => m.ym === ym2).length, 1);
  res = await call('add_entries', { project: pid, entries: [{ date: today, item: 'スパイス発注', amount: 12000 }, { date: today, kind: 'revenue', item: '追加納品', amount: 50000 }] });
  assert.ok(!res.isError); assert.match(res.structuredContent.message, /2件/);
  res = await call('add_entries', { project: pid, entries: [{ date: 'きのう', item: 'x', amount: 1 }] }); assert.equal(res.isError, true);
  res = await call('get_project', { project: pid });
  const mt = res.structuredContent.monthlyTotals.find(m => m.month === ym);
  assert.equal(mt.revenue, 1050000); assert.equal(mt.cost, 362000); assert.equal(mt.profit, 688000);
  res = await call('get_profit_summary', { from: ym, to: ym2 });
  const sum = res.structuredContent;
  assert.ok(sum.totals.confirmedProfit >= 688000 + 400000); assert.ok(sum.projects.some(p => p.id === pid));
  assert.ok(sum.monthly.find(m => m.month === ym).confirmedProfit >= 688000);
  // アプリの一覧にも出る（同じデータ）
  const app = await api('GET', '/api/projects', null, A);
  const ap = app.data.projects.find(p => p.id === pid);
  assert.equal(ap.entries.length, 2); assert.equal(ap.updatedBy, ap.createdBy);
  const del = await call('delete_entry', { project: pid, entry_id: ap.entries[0].id }); assert.ok(!del.isError);
  const au = await api('GET', '/api/admin/audit', null, A);
  assert.ok(au.data.audit.some(x => x.action === 'claude.entries.add') && au.data.audit.some(x => x.action === 'claude.connect'));
  // 一覧と解除：解除すると使えなくなる
  const cons = await api('GET', '/api/claude/connections', null, B);
  assert.equal(cons.data.connections.length, 1); assert.equal(cons.data.connections[0].name, 'Claude');
  assert.equal((await api('DELETE', `/api/claude/connections/${cons.data.connections[0].id}`, null, C)).status, 404); // 他人のは消せない
  await api('DELETE', `/api/claude/connections/${cons.data.connections[0].id}`, null, B);
  assert.equal((await mcp('tools/list', {})).status, 401);
  assert.equal((await tok({ grant_type: 'refresh_token', refresh_token: t2.refresh_token, client_id: reg.client_id })).status, 400);
  await api('DELETE', `/api/projects/${pid}`, null, A);
});
await t('確度：進行中・受注・完了は100%、失注は0%（見込みから進めても古い値が残らない）', async () => {
  let r = await api('PUT', '/api/projects/prob-test', { name: '確度テスト', category: '広告事業', status: 'lead', probability: 50, months: [] }, B);
  assert.equal(r.data.project.probability, 50);
  r = await api('PUT', '/api/projects/prob-test', { ...r.data.project, status: 'active', probability: 50 }, B);
  assert.equal(r.data.project.probability, 100);
  r = await api('PUT', '/api/projects/prob-test', { ...r.data.project, status: 'lost' }, B);
  assert.equal(r.data.project.probability, 0);
  await api('DELETE', '/api/projects/prob-test', null, A);
});
await t('同じ月に項目ごとに何行でも（稼働費は見込み・広告費は確定など）', async () => {
  let r = await api('PUT', '/api/projects/fc-test', { name: '見込み分けテスト', category: '広告事業', status: 'active', months: [
    { ym: '2027-01', note: '稼働費', revenue: 300000, fc: true, prob: 80 }, { ym: '2026-12', note: '稼働費', revenue: 300000 },
    { ym: '2027-01', note: '広告費', revenue: 590000, cost: 500000 }, { ym: '2027-01', note: '追加広告', revenue: 100000, fc: true }] }, B);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.project.months.map(m => [m.ym, m.note, m.revenue, !!m.fc, m.prob]),
    [['2026-12', '稼働費', 300000, false, undefined], ['2027-01', '稼働費', 300000, true, 80], ['2027-01', '広告費', 590000, false, undefined], ['2027-01', '追加広告', 100000, true, 100]]);
  // 見込みの案件にすると全部が見込み（行はそのまま・印だけ外れる）
  const lead = await api('PUT', '/api/projects/fc-test', { ...r.data.project, status: 'lead', probability: 50 }, B);
  assert.equal(lead.status, 200, JSON.stringify(lead.data));
  assert.ok(lead.data.project.months.every(m => !m.fc)); assert.equal(lead.data.project.months.length, 4);
  await api('DELETE', '/api/projects/fc-test', null, A);
});
await t('設定の保存・おかしな値は断る', async () => {
  const r = await api('PUT', '/api/admin/settings', { specialClause: true, legalHolidayDow: 6, holidays: [{ date: '2026-12-29', name: '年末休業' }] }, A);
  assert.equal(r.data.settings.specialClause, true); assert.equal(r.data.settings.holidays.length, 1);
  assert.equal((await api('PUT', '/api/admin/settings', { stdHoursPerDay: 30 }, A)).status, 400);
});
await t('最後の管理者は外せない・無効にした社員は使えなくなる', async () => {
  const me = await api('GET', '/api/me', null, A);
  assert.equal((await api('PUT', `/api/admin/users/${me.data.user.id}`, { role: 'member' }, A)).status, 409);
  await api('PUT', `/api/admin/users/${Bid}`, { active: false }, A);
  assert.equal((await api('GET', '/api/me', null, B)).status, 401);
});

console.log(`\n${pass} passed, ${fail} failed`);
stop();
process.exit(fail ? 1 : 0);
