// 画面テスト用：ローカルの会社サーバーに社員・打刻・休暇・申請・案件を入れ、アプリの設定に接続情報を書き込む
//   node test/seed-biz.mjs http://127.0.0.1:4577 <管理者のuserData> [<社員のuserData>]
import fs from 'node:fs';
import path from 'node:path';
import { jstDate, addDays, isoAt, isWorkday, monthDates, addYm, dowOf } from '../src/biz/labor.js';

const [BASE, adminDir, memberDir] = process.argv.slice(2);
const api = async (method, p, body, token) => {
  const res = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${p} → ${res.status} ${JSON.stringify(data)}`);
  return data;
};
const writeConf = (dir, token, user) => {
  const f = path.join(dir, 'config.json');
  const c = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { accounts: [], rules: [], settings: {} };
  c.settings = { ...(c.settings || {}), biz: { baseUrl: BASE, user: { id: user.id, name: user.name, role: user.role } } };
  c.secrets = { ...(c.secrets || {}), bizToken: 'plain:' + Buffer.from(token).toString('base64') };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(f, JSON.stringify(c, null, 2));
};

const today = jstDate();
const setup = await api('POST', '/api/setup', { name: '大森 社長', companyName: '株式会社ブルシット', device: 'PC' });
const A = setup.token;
await api('PUT', `/api/admin/users/${setup.user.id}`, { name: '大森 社長', hireDate: '2019-04-01', role: 'admin' }, A);
const mk = async u => (await api('POST', '/api/admin/users', u, A)).user;
const yamada = await mk({ name: '山田 花子', hireDate: '2024-04-01', email: 'hanako@example.com' });
const sato = await mk({ name: '佐藤 健', hireDate: '2025-07-15' });
const suzuki = await mk({ name: '鈴木 美咲', hireDate: '2025-03-01', weeklyDays: 3, weeklyHours: 20, dailyHours: 6.5 });
const tanaka = await mk({ name: '田中 新', hireDate: '2026-11-01' });

let seed = 7;
const rnd = n => { seed = (seed * 9301 + 49297) % 233280; return Math.floor((seed / 233280) * n); };
const hm = (h, m) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
const put = (u, date, inHM, outHM, breaks = [['12:00', '13:00']], note = '') => {
  const inIso = isoAt(date, inHM);
  const outIso = outHM ? (outHM < inHM ? isoAt(date, outHM, 1) : isoAt(date, outHM)) : null;
  return api('PUT', `/api/admin/days/${u.id}/${date}`, { in: inIso, out: outIso, breaks: breaks.map(([s, e]) => ({ s: isoAt(date, s), e: isoAt(date, e) })), note }, A);
};
const start = addDays(today, -66);
const jobs = [];
for (let d = start; d < today; d = addDays(d, 1)) {
  if (!isWorkday(d, {})) continue;
  const nov = d.startsWith(addYm(today.slice(0, 7), -1));
  jobs.push(put(setup.user, d, hm(9, rnd(30)), hm(18 + rnd(2), rnd(60))));
  jobs.push(put(yamada, d, hm(9, rnd(20)), nov ? hm(22, rnd(50)) : hm(19, rnd(59)), nov ? [['12:00', '13:00'], ['18:30', '19:00']] : [['12:00', '13:00']]));
  if (d >= '2026-11-01' || d < '2026-11-01') { if (!(d === addDays(today, -3))) jobs.push(put(sato, d, hm(10, rnd(30)), hm(19, rnd(59)))); }
  if ([1, 3, 5].includes(dowOf(d))) jobs.push(put(suzuki, d, hm(10, 0), hm(16, 30 + rnd(20)), d === addDays(today, -2) ? [] : [['13:00', '13:45']]));
  if (d >= '2026-11-04') jobs.push(put(tanaka, d, hm(9, rnd(10)), hm(18, rnd(30))));
}
for (let i = 0; i < jobs.length; i += 10) await Promise.all(jobs.slice(i, i + 10));
// 打刻漏れ（佐藤・3日前は出勤だけ）
await api('PUT', `/api/admin/days/${sato.id}/${addDays(today, -3)}`, { in: isoAt(addDays(today, -3), '10:05'), out: null, breaks: [] }, A);
// 今日：山田は出勤中（休日出勤）
await api('PUT', `/api/admin/days/${yamada.id}/${today}`, { in: isoAt(today, '10:00'), out: null, breaks: [] }, A);
// 休暇
await api('POST', '/api/admin/leaves', { userId: yamada.id, date: '2026-10-20', kind: 'paid', unit: 'full' }, A);
await api('POST', '/api/admin/leaves', { userId: sato.id, date: '2026-11-21', kind: 'paid', unit: 'full', force: true }, A).catch(() => {});
await api('POST', '/api/admin/leaves', { userId: suzuki.id, date: '2026-11-11', kind: 'paid', unit: 'am' }, A);
await api('POST', '/api/admin/leaves', { userId: setup.user.id, date: '2026-11-27', kind: 'special', unit: 'full' }, A);
// 付与前の有給（残日数超え）：田中は入社したばかり
await api('POST', '/api/admin/leaves', { userId: tanaka.id, date: '2026-11-20', kind: 'paid', unit: 'full', force: true }, A);
await api('POST', '/api/admin/leaves', { userId: tanaka.id, date: '2026-12-02', kind: 'paid', unit: 'am', force: true }, A);

// 社員の端末（山田）
const inv = await api('POST', `/api/admin/users/${yamada.id}/invite`, {}, A);
const Y = (await api('POST', '/api/join', { code: inv.code, device: 'Pixel 8' })).token;
const invS = await api('POST', `/api/admin/users/${sato.id}/invite`, {}, A);
const S = (await api('POST', '/api/join', { code: invS.code, device: 'PC' })).token;
const invZ = await api('POST', `/api/admin/users/${suzuki.id}/invite`, {}, A);
const Z = (await api('POST', '/api/join', { code: invZ.code, device: 'PC' })).token;
// 申請
await api('POST', '/api/requests', { type: 'leave', date: addDays(today, 7), payload: { kind: 'paid', unit: 'full' }, reason: '通院のため' }, S);
await api('POST', '/api/requests', { type: 'fix', date: addDays(today, -3), payload: { in: isoAt(addDays(today, -3), '10:05'), out: isoAt(addDays(today, -3), '19:20'), breaks: [{ s: isoAt(addDays(today, -3), '12:30'), e: isoAt(addDays(today, -3), '13:30') }] }, reason: '退勤を押し忘れました' }, S);
await api('POST', '/api/requests', { type: 'leave', date: addDays(today, 10), payload: { kind: 'paid', unit: 'hour', hours: 2 }, reason: '子どもの行事' }, Z);

// 案件（2026年度：2026-04〜2027-03）
const P = (id, d, tok = A) => api('PUT', `/api/projects/${id}`, d, tok);
const months = (from, n, rev, cost) => Array.from({ length: n }, (_, i) => ({ ym: addYm(from, i), revenue: rev, cost }));
await P('p-web', { name: 'A社 コーポレートサイト制作', client: '株式会社A', ownerId: yamada.id, category: '制作案件', status: 'active', months: months('2026-10', 4, 1200000, 520000) });
await P('p-hoshu', { name: 'B社 保守運用', client: 'B商事', ownerId: sato.id, category: '制作案件', status: 'active', months: months('2026-04', 12, 300000, 90000) });
await P('p-app', { name: 'C社 予約アプリ開発', client: 'C株式会社', ownerId: yamada.id, category: '制作案件', status: 'won', months: [{ ym: '2027-01', revenue: 2500000, cost: 1300000 }, { ym: '2027-02', revenue: 2500000, cost: 1200000 }, { ym: '2027-03', revenue: 1800000, cost: 900000 }] });
await P('p-lp', { name: 'D社 LP制作', client: 'Dフーズ', ownerId: sato.id, category: '制作案件', status: 'done', months: [{ ym: '2026-06', revenue: 800000, cost: 450000 }, { ym: '2026-07', revenue: 400000, cost: 380000 }] });
await P('p-ec', { name: 'E社 ECリニューアル', client: 'E-STORE', ownerId: setup.user.id, category: '制作案件', status: 'lead', probability: 70, months: months('2027-01', 3, 1500000, 700000) }, Y);
await P('p-consul', { name: 'F社 DXコンサル', client: 'F工業', ownerId: setup.user.id, category: '広告事業', status: 'lead', probability: 30, months: months('2026-12', 4, 600000, 100000) });
await P('p-video', { name: 'G社 採用動画', client: 'G不動産', ownerId: sato.id, category: '広告事業', status: 'lost', months: [{ ym: '2026-11', revenue: 900000, cost: 500000 }] });
await P('p-sns', { name: 'H社 SNS運用代行', client: 'Hビューティー', ownerId: yamada.id, category: '広告事業', status: 'lead', probability: 50, months: months('2027-02', 2, 250000, 60000) });

await P('p-anoma', { name: 'Anomasala', client: '自社', ownerId: setup.user.id, category: '自社事業', status: 'active', months: [{ ym: '2026-10', revenue: 180000, cost: 0 }, { ym: '2026-11', revenue: 240000, cost: 0 }] });
const ent = (date, item, amount, kind = 'cost', tok = A) => api('POST', '/api/projects/p-anoma/entries', { date, item, amount, kind }, tok);
for (const [d, it, a, k, tok] of [
  ['2026-10-03', 'スパイス発注（クミン・コリアンダー）', 18400], ['2026-10-11', '撮影用の食材（鶏もも・玉ねぎ）', 3260, 'cost', Y], ['2026-10-25', '撮影用の食材', 2890, 'cost', Y],
  ['2026-11-02', 'スパイス発注（ガラムマサラ）', 22100], ['2026-11-08', '撮影用の食材（ラム肉）', 6480, 'cost', Y], ['2026-11-15', '撮影小道具（器）', 4200, 'cost', Y], ['2026-11-22', 'イベント出店 売上', 38000, 'revenue'],
  ['2026-12-01', 'スパイス発注（カルダモン）', 15800], ['2026-12-03', '撮影用の食材（えび・ココナッツミルク）', 4120, 'cost', Y]
]) await ent(d, it, a, k, tok);
await api('PUT', '/api/admin/google-client', { clientId: '123-test.apps.googleusercontent.com', clientSecret: 'GOCSPX-seed' }, A);
writeConf(adminDir, A, setup.user);
if (memberDir) {
  writeConf(memberDir, Y, yamada);
  // 社員の端末：Google・Todo の設定なし（会社の設定で始める）
  const f = path.join(memberDir, 'config.json'); const c = JSON.parse(fs.readFileSync(f, 'utf8'));
  delete c.settings.google; delete c.settings.todo;
  for (const k of Object.keys(c.secrets || {})) if (k.startsWith('google.')) delete c.secrets[k];
  fs.writeFileSync(f, JSON.stringify(c, null, 2));
}
console.log(JSON.stringify({ ok: true, days: jobs.length }));
