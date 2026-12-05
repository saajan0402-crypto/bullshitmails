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
  assert.equal((await api('PUT', '/api/projects/p2', { name: 'x', months: [{ ym: '2027-01' }, { ym: '2027-01' }] }, B)).status, 400);
  await api('PUT', '/api/projects/p3', { name: '社長の案件' }, A);
  assert.equal((await api('DELETE', '/api/projects/p3', null, B)).status, 403);
  assert.equal((await api('DELETE', '/api/projects/p1', null, B)).status, 200);
  const list = await api('GET', '/api/projects', null, C);
  assert.deepEqual(list.data.projects.map(x => x.id), ['p3']);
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
