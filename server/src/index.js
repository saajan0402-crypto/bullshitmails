// BullShitJobs 会社用サーバー（Cloudflare Worker + D1）
// BullShitTimecards（出退勤・有給・申請・アラート用データ）と BullShitProjects（案件）を社員みんなで共有する。
//
// 認証：端末ごとの合言葉（Bearer トークン）。サーバーには SHA-256 だけ保存する。
// - 最初の1回だけ /api/setup で管理者を作れる（社員が1人もいないときだけ）
// - 以降は管理者が社員ごとに「招待コード」を発行し、社員は /api/join で自分の端末を登録する
// 打刻はサーバーの時刻で記録する（客観的な記録）。管理者の直接修正や申請の承認は audit に残す。

import { handleClaude, CLAUDE_TABLES } from './claude.js';
import { normProb } from '../../src/biz/projcalc.js';
import { autoGrants, leaveLedger, leaveDays, jstDate, withDefaults, addDays, breakShortfall, fmtHM } from '../../src/biz/labor.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const err = (status, error, extra) => json({ ...(extra || {}), error }, status);
class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
const fail = (status, msg) => { throw new HttpError(status, msg); };
const nowIso = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const YM = /^\d{4}-\d{2}$/;
const isIso = v => typeof v === 'string' && !Number.isNaN(Date.parse(v));

async function sha256(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
function randomToken() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function inviteCode() {
  const b = crypto.getRandomValues(new Uint8Array(10));
  const s = [...b].map(x => CODE_ABC[x % CODE_ABC.length]).join('');
  return s.slice(0, 5) + '-' + s.slice(5);
}
const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ---------- 行の形を画面向けに ----------
const userOut = (u, full) => {
  const base = { id: u.id, name: u.name, role: u.role, active: !!u.active };
  return full ? { ...base, email: u.email, hireDate: u.hire_date, weeklyDays: u.weekly_days, weeklyHours: u.weekly_hours, dailyHours: u.daily_hours } : base;
};
const dayOut = r => ({ userId: r.user_id, date: r.date, in: r.clock_in, out: r.clock_out, breaks: JSON.parse(r.breaks || '[]'), note: r.note, updatedBy: r.updated_by, updatedAt: r.updated_at, manual: r.manual === 1, imported: r.manual === 2 });
const holOut = r => ({ userId: r.user_id, date: r.date, kind: r.kind, note: r.note, updatedBy: r.updated_by, updatedAt: r.updated_at });
const leaveOut = r => ({ id: r.id, userId: r.user_id, date: r.date, kind: r.kind, unit: r.unit, hours: r.hours, requestId: r.request_id, createdBy: r.created_by });
const grantOut = r => ({ id: r.id, userId: r.user_id, date: r.grant_date, days: r.days, source: r.source, note: r.note, deleted: !!r.deleted });
const reqOut = r => ({ id: r.id, userId: r.user_id, type: r.type, date: r.date, payload: JSON.parse(r.payload || '{}'), reason: r.reason, status: r.status, decidedBy: r.decided_by, decidedAt: r.decided_at, comment: r.comment, createdAt: r.created_at });
const entryOut = r => ({ id: r.id, date: r.date, kind: r.kind, item: r.item, amount: r.amount, createdBy: r.created_by, createdAt: r.created_at });
async function projWithEntries(db, id) {
  const r = await one(db, 'SELECT * FROM projects WHERE id = ?', id);
  const ents = await all(db, 'SELECT * FROM project_entries WHERE project_id = ? AND deleted = 0 ORDER BY date, created_at', id);
  return { ...projOut(r), entries: ents.map(entryOut) };
}
function validEntry(b) {
  if (!DATE.test(b.date || '')) fail(400, '日付が正しくありません');
  const amount = Math.round(Number(String(b.amount ?? '').replace(/[^\d.-]/g, '')));
  if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 1e11) fail(400, '金額を入れてください');
  const item = String(b.item || '').trim().slice(0, 120);
  if (!item) fail(400, '品目（何に使ったか）を入れてください');
  return { date: b.date, kind: b.kind === 'revenue' ? 'revenue' : 'cost', item, amount };
}
const projOut = r => { const d = JSON.parse(r.data); return { ...d, probability: normProb(d.status, d.probability), id: r.id, rev: r.rev, createdBy: r.created_by, createdAt: r.created_at, updatedBy: r.updated_by, updatedAt: r.updated_at }; };

// ---------- DB ----------
const all = async (db, sql, ...p) => (await db.prepare(sql).bind(...p).all()).results || [];
const one = (db, sql, ...p) => db.prepare(sql).bind(...p).first();
const run = (db, sql, ...p) => db.prepare(sql).bind(...p).run();

// 既存のデータベースに後から足した列・表（何度呼んでも安全。Worker の起動ごとに1回）
let migrated = false;
async function migrate(db) {
  if (migrated) return;
  const cols = await all(db, 'PRAGMA table_info(days)');
  if (cols.length && !cols.some(c => c.name === 'manual')) await run(db, 'ALTER TABLE days ADD COLUMN manual INTEGER NOT NULL DEFAULT 0');
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS project_entries (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, date TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'cost', item TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0)`),
    db.prepare('CREATE INDEX IF NOT EXISTS project_entries_project ON project_entries(project_id, date)'),
    db.prepare('CREATE TABLE IF NOT EXISTS todo_seq (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS todo_projects (user_id TEXT NOT NULL, id TEXT NOT NULL, scope TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL, sort_order REAL NOT NULL DEFAULT 1, deleted_at TEXT, rev INTEGER NOT NULL DEFAULT 1, seq INTEGER NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS todo_tasks (user_id TEXT NOT NULL, id TEXT NOT NULL, scope TEXT NOT NULL, project_id TEXT NOT NULL, title TEXT NOT NULL, due TEXT, completed_at TEXT, sort_order REAL NOT NULL DEFAULT 1, deleted_at TEXT, rev INTEGER NOT NULL DEFAULT 1, seq INTEGER NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS todo_memos (user_id TEXT NOT NULL, id TEXT NOT NULL, scope TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', blocks TEXT NOT NULL DEFAULT '[]', pinned INTEGER NOT NULL DEFAULT 0, on_dashboard INTEGER NOT NULL DEFAULT 0, sort_order REAL NOT NULL DEFAULT 1, deleted_at TEXT, rev INTEGER NOT NULL DEFAULT 1, seq INTEGER NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, id))`),
    db.prepare('CREATE INDEX IF NOT EXISTS todo_projects_seq ON todo_projects(user_id, seq)'),
    db.prepare('CREATE INDEX IF NOT EXISTS todo_tasks_seq ON todo_tasks(user_id, seq)'),
    db.prepare('CREATE INDEX IF NOT EXISTS todo_memos_seq ON todo_memos(user_id, seq)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS user_holidays (user_id TEXT NOT NULL, date TEXT NOT NULL, kind TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', updated_by TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, date))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS todo_images (key TEXT NOT NULL, part INTEGER NOT NULL, user_id TEXT NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (key, part))`),
    ...CLAUDE_TABLES.map(sql => db.prepare(sql))
  ]);
  migrated = true;
}

async function getSettings(db) {
  const rows = await all(db, 'SELECT k, v FROM settings');
  const s = {};
  for (const r of rows) { if (r.k.startsWith('secret.')) continue; try { s[r.k] = JSON.parse(r.v); } catch (e) { /* noop */ } }
  return withDefaults(s);
}
async function audit(db, actor, target, date, action, detail) {
  await run(db, 'INSERT INTO audit (actor_id, target_user, date, action, detail, at) VALUES (?, ?, ?, ?, ?, ?)', actor, target, date, action, JSON.stringify(detail || {}), nowIso());
}

async function issueDevice(db, userId, name) {
  const token = randomToken();
  await run(db, 'INSERT INTO devices (token_hash, user_id, name, created_at, last_seen) VALUES (?, ?, ?, ?, ?)', await sha256(token), userId, String(name || '').slice(0, 60), nowIso(), nowIso());
  return token;
}

async function authUser(req, db) {
  const m = (req.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!m) fail(401, 'ログインが必要です');
  const h = await sha256(m[1].trim());
  const dev = await one(db, 'SELECT * FROM devices WHERE token_hash = ?', h);
  if (!dev || dev.revoked) fail(401, 'この端末は登録が取り消されています。管理者に招待コードをもらってください');
  const user = await one(db, 'SELECT * FROM users WHERE id = ?', dev.user_id);
  if (!user || !user.active) fail(403, 'このアカウントは無効になっています');
  if (!dev.last_seen || Date.now() - Date.parse(dev.last_seen) > 3600e3) await run(db, 'UPDATE devices SET last_seen = ? WHERE token_hash = ?', nowIso(), h);
  return user;
}
const requireAdmin = u => { if (u.role !== 'admin') fail(403, '管理者だけができる操作です'); };

// 法定の有給を自動で付与（入社日から今日まで。削除済みの自動付与は作り直さない）
async function ensureAutoGrants(db, users, settings) {
  const today = jstDate();
  const policy = settings || await getSettings(db);
  const stmts = [];
  for (const u of users) {
    if (!u.hire_date || !u.active || u.role === 'admin') continue; // 管理者（経営者）は勤怠・有給の対象外
    for (const g of autoGrants(u.hire_date, u.weekly_days, u.weekly_hours, today, policy)) {
      const note = policy.leaveMode === 'fixed' && !g.legal ? '会社の定めによる付与' : '法定の自動付与';
      stmts.push(db.prepare("INSERT OR IGNORE INTO grants (id, user_id, grant_date, days, source, note, created_at) VALUES (?, ?, ?, ?, 'auto', ?, ?)").bind(uid(), u.id, g.date, g.days, note, nowIso()));
    }
  }
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
}

// ---------- 打刻 ----------
async function openDay(db, userId) {
  const since = addDays(jstDate(), -2);
  return one(db, 'SELECT * FROM days WHERE user_id = ? AND date >= ? AND clock_in IS NOT NULL AND clock_out IS NULL ORDER BY date DESC LIMIT 1', userId, since);
}
async function punch(db, user, kind, opts = {}) {
  const now = nowIso();
  const today = jstDate();
  let open = await openDay(db, user.id);
  // 24時間以上前の出勤のまま（打刻漏れ）は「勤務中」とみなさない
  if (open && Date.now() - Date.parse(open.clock_in) > 24 * 3600e3) open = null;
  const save = async (date, cin, cout, breaks) => {
    await run(db, `INSERT INTO days (user_id, date, clock_in, clock_out, breaks, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, date) DO UPDATE SET clock_in = excluded.clock_in, clock_out = excluded.clock_out, breaks = excluded.breaks, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      user.id, date, cin, cout, JSON.stringify(breaks), user.id, now);
    return dayOut(await one(db, 'SELECT * FROM days WHERE user_id = ? AND date = ?', user.id, date));
  };
  if (kind === 'in') {
    if (open) fail(409, 'すでに出勤中です');
    const cur = await one(db, 'SELECT * FROM days WHERE user_id = ? AND date = ?', user.id, today);
    if (cur && cur.clock_in) {
      if (!cur.clock_out) fail(409, '今日の出勤は打刻済みです');
      // 同じ日にもう一度出勤：退勤〜再出勤の間は休憩として扱う
      const breaks = JSON.parse(cur.breaks || '[]'); breaks.push({ s: cur.clock_out, e: now });
      return save(today, cur.clock_in, null, breaks);
    }
    return save(today, now, null, []);
  }
  if (!open) fail(409, '出勤していません');
  const breaks = JSON.parse(open.breaks || '[]');
  const onBreak = breaks.some(b => !b.e);
  if (kind === 'out') {
    for (const b of breaks) if (!b.e) b.e = now;
    // 取り忘れた休憩を退勤と一緒に入れる
    const add = Array.isArray(opts.addBreaks) ? opts.addBreaks.slice(0, 5) : [];
    for (const b of add) {
      if (!isIso(b.s) || !isIso(b.e) || Date.parse(b.e) <= Date.parse(b.s)) fail(400, '休憩の時刻が正しくありません');
      if (Date.parse(b.s) < Date.parse(open.clock_in) || Date.parse(b.e) > Date.parse(now)) fail(400, '休憩は出勤から今までの間で入れてください');
      if (breaks.some(x => Date.parse(b.s) < Date.parse(x.e) && Date.parse(x.s) < Date.parse(b.e))) fail(400, 'ほかの休憩と時間が重なっています');
      breaks.push({ s: new Date(b.s).toISOString(), e: new Date(b.e).toISOString() });
    }
    breaks.sort((a, b) => a.s.localeCompare(b.s));
    // 休憩が法定より短いと退勤できない
    const short = breakShortfall({ date: open.date, in: open.clock_in, out: now, breaks }, Date.parse(now));
    if (short) {
      throw new HttpError(409, `休憩があと${short.need}分足りません。今日の労働 ${fmtHM(short.workMin)}・休憩 ${short.breakMin}分（6時間を超えると45分、8時間を超えると60分の休憩が必要です）`,
        { code: 'break_short', ...short, clockIn: open.clock_in, breaks });
    }
    return save(open.date, open.clock_in, now, breaks);
  }
  if (kind === 'break_start') { if (onBreak) fail(409, 'すでに休憩中です'); breaks.push({ s: now, e: null }); return save(open.date, open.clock_in, null, breaks); }
  if (kind === 'break_end') { if (!onBreak) fail(409, '休憩中ではありません'); for (const b of breaks) if (!b.e) b.e = now; return save(open.date, open.clock_in, null, breaks); }
  fail(400, '打刻の種類が正しくありません');
}

function validDayPayload(date, p) {
  if (!p || typeof p !== 'object') fail(400, '内容が正しくありません');
  const cin = p.in == null ? null : p.in, cout = p.out == null ? null : p.out;
  if (cin != null && !isIso(cin)) fail(400, '出勤時刻が正しくありません');
  if (cout != null && !isIso(cout)) fail(400, '退勤時刻が正しくありません');
  if (cout && !cin) fail(400, '出勤時刻を入れてください');
  if (cin && cout && Date.parse(cout) <= Date.parse(cin)) fail(400, '退勤は出勤より後にしてください');
  if (cin && Date.parse(cout || cin) - Date.parse(cin) > 36 * 3600e3) fail(400, '勤務が36時間を超えています');
  if (cin && jstDate(cin) !== date) fail(400, '出勤時刻の日付が違います');
  const breaks = Array.isArray(p.breaks) ? p.breaks : [];
  if (breaks.length > 20) fail(400, '休憩が多すぎます');
  for (const b of breaks) {
    if (!isIso(b.s) || (b.e != null && !isIso(b.e))) fail(400, '休憩の時刻が正しくありません');
    if (b.e && Date.parse(b.e) <= Date.parse(b.s)) fail(400, '休憩の終わりは始まりより後にしてください');
    if (cin && Date.parse(b.s) < Date.parse(cin)) fail(400, '休憩が出勤より前になっています');
    if (cout && b.e && Date.parse(b.e) > Date.parse(cout)) fail(400, '休憩が退勤より後になっています');
  }
  const open = breaks.filter(b => !b.e);
  if (open.length > 1 || (open.length && cout)) fail(400, '終わりが空いている休憩は、勤務中の最後の1つだけにしてください');
  return { in: cin, out: cout, breaks: breaks.map(b => ({ s: b.s, e: b.e || null })).sort((a, b) => a.s.localeCompare(b.s)), note: String(p.note || '').slice(0, 200) };
}
async function writeDay(db, actor, userId, date, d, action, extra) {
  const before = await one(db, 'SELECT * FROM days WHERE user_id = ? AND date = ?', userId, date);
  if (!d.in) {
    await run(db, 'DELETE FROM days WHERE user_id = ? AND date = ?', userId, date);
  } else {
    await run(db, `INSERT INTO days (user_id, date, clock_in, clock_out, breaks, note, updated_by, updated_at, manual) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(user_id, date) DO UPDATE SET clock_in = excluded.clock_in, clock_out = excluded.clock_out, breaks = excluded.breaks, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at, manual = 1`,
      userId, date, d.in, d.out, JSON.stringify(d.breaks), d.note || '', actor.id, nowIso());
  }
  await audit(db, actor.id, userId, date, action, { before: before ? dayOut(before) : null, after: d.in ? d : null, ...extra });
}

// ---------- 休暇 ----------
function validLeave(p) {
  const kind = p.kind === 'special' ? 'special' : 'paid';
  if (!['full', 'am', 'pm', 'hour'].includes(p.unit)) fail(400, '休暇の単位が正しくありません');
  const hours = p.unit === 'hour' ? Number(p.hours) : null;
  if (p.unit === 'hour' && !(hours >= 1 && hours <= 8 && Number.isInteger(hours))) fail(400, '時間単位は1〜8時間で入れてください');
  return { kind, unit: p.unit, hours };
}
async function checkPaidBalance(db, settings, userId, date, leave) {
  if (leave.kind !== 'paid') return;
  const u = await one(db, 'SELECT * FROM users WHERE id = ?', userId);
  await ensureAutoGrants(db, [u], settings);
  const grants = (await all(db, 'SELECT * FROM grants WHERE user_id = ? AND deleted = 0', userId)).map(grantOut);
  const leaves = (await all(db, 'SELECT * FROM leaves WHERE user_id = ? AND deleted = 0', userId)).map(leaveOut);
  const daily = u.daily_hours || settings.stdHoursPerDay;
  const em = settings.leaveExpireMonths;
  const r = leaveLedger({ grants, leaves: [...leaves, { ...leave, date }], dailyHours: daily, today: date, expireMonths: em });
  if (r.uncovered.length) fail(409, `有給の残日数が足りません（${date} 時点の残り ${leaveLedger({ grants, leaves, dailyHours: daily, today: date, expireMonths: em }).balance}日）`);
}
async function addLeave(db, actor, userId, date, leave, requestId) {
  if (leave.unit !== 'hour') {
    const dup = await one(db, "SELECT id FROM leaves WHERE user_id = ? AND date = ? AND deleted = 0 AND unit != 'hour' AND (unit = 'full' OR ? = 'full' OR unit = ?)", userId, date, leave.unit, leave.unit);
    if (dup) fail(409, 'その日はすでに休暇が入っています');
  }
  const id = uid();
  await run(db, 'INSERT INTO leaves (id, user_id, date, kind, unit, hours, request_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, userId, date, leave.kind, leave.unit, leave.hours, requestId || null, actor.id, nowIso());
  await audit(db, actor.id, userId, date, 'leave.add', { ...leave, requestId });
  return id;
}

// ---------- 案件 ----------
const STATUSES = ['lead', 'won', 'active', 'done', 'lost'];
const CONFIRMED_ST = ['won', 'active', 'done'];
function validProject(p) {
  const name = String(p.name || '').trim().slice(0, 120);
  if (!name) fail(400, '案件名を入れてください');
  const status = STATUSES.includes(p.status) ? p.status : 'lead';
  const prob = normProb(status, p.probability);
  const months = (Array.isArray(p.months) ? p.months : []).slice(0, 240).map(m => {
    if (!YM.test(m.ym || '')) fail(400, '月の形が正しくありません');
    const num = v => { const n = Math.round(Number(v) || 0); if (Math.abs(n) > 1e12) fail(400, '金額が大きすぎます'); return n; };
    const row = { ym: m.ym, revenue: num(m.revenue), cost: num(m.cost), note: String(m.note || '').slice(0, 100) };
    // 確定の案件の中の「見込み」の月（見込みの案件では全部が見込みなので付けない）
    if (m.fc && CONFIRMED_ST.includes(status)) { row.fc = true; row.prob = Math.max(0, Math.min(100, Math.round(Number(m.prob ?? 100)) || 0)); }
    return row;
  });
  // 見込み・失注の案件には月の確定／見込みの別がない。確定の案件から戻したとき、
  // 同じ月の「確定」と「見込み」の行は1行に足し合わせる（それ以外の重複はエラーのまま）
  if (!CONFIRMED_ST.includes(status)) {
    const raw = Array.isArray(p.months) ? p.months.slice(0, 240) : [];
    const splitYm = new Set(raw.filter(m => m && m.fc).map(m => m.ym));
    const out = [], by = new Map();
    for (const m of months) {
      const x = splitYm.has(m.ym) ? by.get(m.ym) : null;
      if (x) { x.revenue += m.revenue; x.cost += m.cost; x.note = [x.note, m.note].filter(Boolean).join(' / ').slice(0, 100); continue; }
      if (splitYm.has(m.ym)) by.set(m.ym, m);
      out.push(m);
    }
    months.splice(0, months.length, ...out);
  }
  const seen = new Set();
  for (const m of months) {
    const k = m.ym + (m.fc ? ':fc' : '');
    if (seen.has(k)) fail(400, `同じ月（${m.ym}）の${m.fc ? '見込み' : '確定'}が2つあります`);
    seen.add(k);
  }
  months.sort((a, b) => a.ym.localeCompare(b.ym) || (a.fc ? 1 : 0) - (b.fc ? 1 : 0));
  return {
    name, status, probability: prob, months,
    client: String(p.client || '').trim().slice(0, 120),
    ownerId: p.ownerId ? String(p.ownerId) : null,
    category: String(p.category || '').trim().slice(0, 60),
    note: String(p.note || '').slice(0, 4000)
  };
}

// ---------- ルーティング ----------
async function handle(req, env) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');
  const method = req.method;
  const db = env.DB;
  const body = async () => { try { return await req.json(); } catch (e) { return {}; } };
  const q = k => url.searchParams.get(k);
  await migrate(db);

  if (path === '/api/health') {
    const n = await one(db, 'SELECT COUNT(*) AS n FROM users');
    return json({ ok: true, app: 'bullshitjobs-biz', version: 1, ready: (n && n.n) > 0 });
  }
  if (path === '/api/setup' && method === 'POST') {
    const b = await body();
    const n = await one(db, 'SELECT COUNT(*) AS n FROM users');
    if (n && n.n > 0) fail(409, 'すでに初期設定が済んでいます。管理者に招待コードをもらってください');
    const name = String(b.name || '').trim().slice(0, 60);
    if (!name) fail(400, 'お名前を入れてください');
    const id = uid();
    await run(db, "INSERT INTO users (id, name, email, role, hire_date, created_at) VALUES (?, ?, ?, 'admin', ?, ?)", id, name, String(b.email || '').slice(0, 120), DATE.test(b.hireDate || '') ? b.hireDate : null, nowIso());
    if (b.companyName) await run(db, 'INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)', 'companyName', JSON.stringify(String(b.companyName).slice(0, 80)));
    const token = await issueDevice(db, id, b.device);
    await audit(db, id, id, null, 'setup', { name });
    return json({ token, user: userOut(await one(db, 'SELECT * FROM users WHERE id = ?', id), true) });
  }
  if (path === '/api/join' && method === 'POST') {
    const b = await body();
    const code = normCode(b.code);
    if (code.length !== 10) fail(400, '招待コードは10文字です（例：ABCDE-FGH23）');
    const h = await sha256(code);
    const inv = await one(db, 'SELECT * FROM invites WHERE code_hash = ?', h);
    if (!inv || inv.used_at) fail(403, '招待コードが違うか、すでに使われています');
    if (Date.parse(inv.expires_at) < Date.now()) fail(403, '招待コードの期限が切れています。管理者にもう一度発行してもらってください');
    const user = await one(db, 'SELECT * FROM users WHERE id = ?', inv.user_id);
    if (!user || !user.active) fail(403, 'このアカウントは無効になっています');
    const r = await run(db, 'UPDATE invites SET used_at = ? WHERE code_hash = ? AND used_at IS NULL', nowIso(), h);
    if (!r.meta || r.meta.changes !== 1) fail(403, '招待コードはすでに使われています');
    const token = await issueDevice(db, user.id, b.device);
    await audit(db, user.id, user.id, null, 'device.join', { device: b.device || '' });
    return json({ token, user: userOut(user, true) });
  }

  // Todo の画像（キーは推測できない UUID。<img> から読むので合言葉なしで返す。Todo&Memo の Web版と同じ考え方）
  if (path.startsWith('/img/') && method === 'GET') {
    const key = decodeURIComponent(path.slice(5));
    if (!/^[\w-]{20,64}\.(png|jpg|webp|gif)$/.test(key)) return err(404, 'Not found');
    const parts = await all(db, 'SELECT type, data FROM todo_images WHERE key = ? ORDER BY part', key);
    if (!parts.length) return new Response('not found', { status: 404 });
    const chunks = parts.map(p => new Uint8Array(p.data));
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const buf = new Uint8Array(total); let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.length; }
    return new Response(buf, { headers: { 'content-type': parts[0].type, 'cache-control': 'public, max-age=31536000, immutable' } });
  }

  // Claude（claude.ai のコネクタ）との連携：OAuth・MCP・接続コード
  if (path.startsWith('/.well-known/') || path.startsWith('/oauth/') || path === '/mcp' || path.startsWith('/api/claude/')) {
    const r = await handleClaude(req, env, url, path, method, {
      one, all, run, sha256, randomToken, uid, nowIso, audit, getSettings, validProject, validEntry, projOut, entryOut, json, inviteCode,
      me: () => authUser(req, db)
    });
    if (r) return r;
    return err(404, 'Not found');
  }

  if (!path.startsWith('/api/')) return err(404, 'Not found');
  const me = await authUser(req, db);
  const admin = me.role === 'admin';
  const settings = await getSettings(db);
  // 他の人のデータを見るのは管理者だけ
  const targetUser = id => { if (!id || id === 'me' || id === me.id) return me.id; requireAdmin(me); return id; };

  if (path === '/api/me' && method === 'GET') {
    return json({ user: userOut(me, true), settings, isAdmin: admin });
  }
  if (path === '/api/me/logout' && method === 'POST') {
    const m = (req.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
    await run(db, 'UPDATE devices SET revoked = 1 WHERE token_hash = ?', await sha256(m[1].trim()));
    return json({ ok: true });
  }
  if (path === '/api/users' && method === 'GET') {
    const rows = await all(db, 'SELECT * FROM users ORDER BY active DESC, created_at');
    return json({ users: rows.map(u => userOut(u, admin)) });
  }

  // ----- 出退勤 -----
  if (path === '/api/punch' && method === 'POST') {
    const b = await body();
    const day = await punch(db, me, b.kind, b);
    await audit(db, me.id, me.id, day.date, 'punch.' + b.kind, { at: nowIso() });
    return json({ day });
  }
  if (path === '/api/overview' && method === 'GET') {
    const from = DATE.test(q('from') || '') ? q('from') : addDays(jstDate(), -800);
    const who = q('user') || 'me';
    let users;
    if (who === 'all') { requireAdmin(me); users = await all(db, 'SELECT * FROM users WHERE active = 1 ORDER BY created_at'); }
    else users = [await one(db, 'SELECT * FROM users WHERE id = ?', targetUser(who))];
    users = users.filter(Boolean);
    await ensureAutoGrants(db, users, settings);
    const ids = users.map(u => u.id);
    const ph = ids.map(() => '?').join(',') || "''";
    const hols = await all(db, `SELECT * FROM user_holidays WHERE user_id IN (${ph}) AND date >= ?`, ...ids, from);
    const [days, leaves, grants, reqs] = await Promise.all([
      all(db, `SELECT * FROM days WHERE user_id IN (${ph}) AND date >= ? ORDER BY date`, ...ids, from),
      all(db, `SELECT * FROM leaves WHERE user_id IN (${ph}) AND deleted = 0 ORDER BY date`, ...ids),
      all(db, `SELECT * FROM grants WHERE user_id IN (${ph}) ORDER BY grant_date`, ...ids),
      all(db, `SELECT * FROM requests WHERE user_id IN (${ph}) AND (status = 'pending' OR created_at >= ?) ORDER BY created_at DESC`, ...ids, addDays(jstDate(), -120))
    ]);
    return json({
      users: users.map(u => userOut(u, true)), settings,
      days: days.map(dayOut), leaves: leaves.map(leaveOut), grants: grants.map(grantOut), requests: reqs.map(reqOut), holidays: hols.map(holOut),
      serverTime: nowIso()
    });
  }

  // 申請
  if (path === '/api/requests' && method === 'GET') {
    const status = q('status');
    const rows = admin && q('scope') === 'all'
      ? await all(db, `SELECT * FROM requests ${status ? 'WHERE status = ?' : ''} ORDER BY created_at DESC LIMIT 300`, ...(status ? [status] : []))
      : await all(db, `SELECT * FROM requests WHERE user_id = ? ${status ? 'AND status = ?' : ''} ORDER BY created_at DESC LIMIT 300`, me.id, ...(status ? [status] : []));
    return json({ requests: rows.map(reqOut) });
  }
  if (path === '/api/requests' && method === 'POST') {
    const b = await body();
    if (!DATE.test(b.date || '')) fail(400, '日付が正しくありません');
    let payload;
    if (b.type === 'fix') payload = validDayPayload(b.date, b.payload);
    else if (b.type === 'leave') { payload = validLeave(b.payload || {}); await checkPaidBalance(db, settings, me.id, b.date, payload); }
    else fail(400, '申請の種類が正しくありません');
    const id = uid();
    await run(db, 'INSERT INTO requests (id, user_id, type, date, payload, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, me.id, b.type, b.date, JSON.stringify(payload), String(b.reason || '').slice(0, 500), nowIso());
    return json({ request: reqOut(await one(db, 'SELECT * FROM requests WHERE id = ?', id)) });
  }
  let m;
  if ((m = path.match(/^\/api\/requests\/([\w-]+)\/(cancel|decide)$/)) && method === 'POST') {
    const r = await one(db, 'SELECT * FROM requests WHERE id = ?', m[1]);
    if (!r) fail(404, '申請が見つかりません');
    if (r.status !== 'pending') fail(409, 'この申請はすでに処理されています');
    if (m[2] === 'cancel') {
      if (r.user_id !== me.id && !admin) fail(403, '自分の申請だけ取り消せます');
      await run(db, "UPDATE requests SET status = 'cancelled', decided_at = ? WHERE id = ?", nowIso(), r.id);
    } else {
      requireAdmin(me);
      const b = await body();
      const payload = JSON.parse(r.payload);
      if (b.approve) {
        if (r.type === 'fix') await writeDay(db, me, r.user_id, r.date, validDayPayload(r.date, payload), 'day.fix', { requestId: r.id });
        else { const lv = validLeave(payload); await checkPaidBalance(db, settings, r.user_id, r.date, lv); await addLeave(db, me, r.user_id, r.date, lv, r.id); }
      }
      await run(db, 'UPDATE requests SET status = ?, decided_by = ?, decided_at = ?, comment = ? WHERE id = ?', b.approve ? 'approved' : 'rejected', me.id, nowIso(), String(b.comment || '').slice(0, 500), r.id);
      await audit(db, me.id, r.user_id, r.date, b.approve ? 'request.approve' : 'request.reject', { requestId: r.id, type: r.type });
    }
    return json({ request: reqOut(await one(db, 'SELECT * FROM requests WHERE id = ?', r.id)) });
  }

  // 休日の設定（振替休日など）。社員は自分の分を承認なしで、過去も未来も設定できる。管理者はだれの分でも
  if ((m = path.match(/^\/api\/(?:holidays|admin\/holidays\/([\w-]+))\/(\d{4}-\d{2}-\d{2})$/)) && method === 'PUT') {
    const target = m[1] ? (requireAdmin(me), m[1]) : me.id;
    const date = m[2], today = jstDate();
    if (date < addDays(today, -800) || date > addDays(today, 400)) fail(400, '設定できるのは2年前から1年先までです');
    const b = await body();
    if (b.kind == null) await run(db, 'DELETE FROM user_holidays WHERE user_id = ? AND date = ?', target, date);
    else {
      if (!['off', 'work'].includes(b.kind)) fail(400, '休日の種類が正しくありません');
      await run(db, `INSERT INTO user_holidays (user_id, date, kind, note, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, date) DO UPDATE SET kind = excluded.kind, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        target, date, b.kind, String(b.note || '').slice(0, 40), me.id, nowIso());
    }
    await audit(db, me.id, target, date, 'holiday.' + (b.kind || 'clear'), { note: b.note || '' });
    const row = await one(db, 'SELECT * FROM user_holidays WHERE user_id = ? AND date = ?', target, date);
    return json({ holiday: row ? holOut(row) : null });
  }

  // これまでの勤怠表（Excel）の取り込み。アプリにすでに記録がある日は上書きしない
  if (path === '/api/admin/import' && method === 'POST') {
    requireAdmin(me);
    const b = await body();
    const user = await one(db, 'SELECT * FROM users WHERE id = ?', b.userId);
    if (!user) fail(404, '社員が見つかりません');
    const today = jstDate();
    const days = (Array.isArray(b.days) ? b.days : []).filter(d => DATE.test(d.date || '') && d.date < today).slice(0, 3000);
    const leaves = (Array.isArray(b.leaves) ? b.leaves : []).filter(d => DATE.test(d.date || '') && d.date < today).slice(0, 1000);
    const hols = (Array.isArray(b.holidays) ? b.holidays : []).filter(d => DATE.test(d.date || '') && ['off', 'work'].includes(d.kind)).slice(0, 2000);
    const haveDays = new Set((await all(db, 'SELECT date FROM days WHERE user_id = ?', user.id)).map(r => r.date));
    const haveLeaves = new Set((await all(db, 'SELECT date FROM leaves WHERE user_id = ? AND deleted = 0', user.id)).map(r => r.date));
    const haveHols = new Set((await all(db, 'SELECT date FROM user_holidays WHERE user_id = ?', user.id)).map(r => r.date));
    const res = { days: 0, leaves: 0, holidays: 0, skipped: 0, errors: [] };
    const stmts = [];
    const now = nowIso();
    for (const d of days) {
      if (haveDays.has(d.date)) { res.skipped++; continue; }
      let v;
      try { v = validDayPayload(d.date, d); } catch (e) { res.errors.push(`${d.date}：${e.message}`); continue; }
      stmts.push(db.prepare('INSERT INTO days (user_id, date, clock_in, clock_out, breaks, note, updated_by, updated_at, manual) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 2)').bind(user.id, d.date, v.in, v.out, JSON.stringify(v.breaks), v.note, me.id, now));
      res.days++;
    }
    for (const l of leaves) {
      if (haveLeaves.has(l.date)) { res.skipped++; continue; }
      let v;
      try { v = validLeave(l); } catch (e) { res.errors.push(`${l.date}：${e.message}`); continue; }
      stmts.push(db.prepare('INSERT INTO leaves (id, user_id, date, kind, unit, hours, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(uid(), user.id, l.date, v.kind, v.unit, v.hours, me.id, now));
      res.leaves++;
    }
    for (const h of hols) {
      if (haveHols.has(h.date)) { res.skipped++; continue; }
      stmts.push(db.prepare('INSERT INTO user_holidays (user_id, date, kind, note, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(user.id, h.date, h.kind, String(h.note || '').slice(0, 40), me.id, now));
      res.holidays++;
    }
    if (!b.dryRun) {
      for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
      await audit(db, me.id, user.id, null, 'import', { days: res.days, leaves: res.leaves, holidays: res.holidays, skipped: res.skipped, file: String(b.fileName || '').slice(0, 120) });
    }
    return json({ ...res, dryRun: !!b.dryRun });
  }

  // 社員が自分の休暇（有給・特別休暇）を登録する。承認も理由もいらない（記録は残る）
  if (path === '/api/leaves' && method === 'POST') {
    if (admin) fail(400, '管理者は休暇の対象外です。社員の休暇は「休暇」画面から登録してください');
    const b = await body();
    if (!DATE.test(b.date || '')) fail(400, '日付が正しくありません');
    const lv = validLeave(b);
    await checkPaidBalance(db, settings, me.id, b.date, lv);
    const id = await addLeave(db, me, me.id, b.date, lv, null);
    return json({ leave: leaveOut(await one(db, 'SELECT * FROM leaves WHERE id = ?', id)) });
  }
  // 自分で登録した休暇は自分で取り消せる（取り込み・管理者が入れた分は管理者が）
  if ((m = path.match(/^\/api\/leaves\/([\w-]+)$/)) && method === 'DELETE') {
    const l = await one(db, 'SELECT * FROM leaves WHERE id = ? AND deleted = 0', m[1]);
    if (!l || l.user_id !== me.id) fail(404, '休暇が見つかりません');
    if (l.created_by !== me.id) fail(403, 'この休暇は管理者が登録したものです。取り消しは管理者に頼んでください');
    await run(db, 'UPDATE leaves SET deleted = 1 WHERE id = ?', l.id);
    await audit(db, me.id, me.id, l.date, 'leave.delete', leaveOut(l));
    return json({ ok: true });
  }

  // 社員が自分の出退勤・休憩を直す（会社設定で許可しているとき。直近35日まで。変更は記録に残る）
  if ((m = path.match(/^\/api\/days\/(\d{4}-\d{2}-\d{2})$/)) && method === 'PUT') {
    if (!settings.selfEdit && !admin) fail(403, '自分での修正は許可されていません。修正を申請してください');
    const date = m[1], today = jstDate();
    if (date > today) fail(400, '未来の日は修正できません');
    if (date < addDays(today, -35)) fail(400, '35日より前の日は修正を申請してください');
    const b = await body();
    const d = validDayPayload(date, { ...b, note: b.note });
    if (!admin && d.in && d.out) {
      const short = breakShortfall({ date, in: d.in, out: d.out, breaks: d.breaks }, Date.parse(d.out));
      if (short) fail(409, `休憩があと${short.need}分足りません（労働 ${fmtHM(short.workMin)}・休憩 ${short.breakMin}分。6時間を超えると45分、8時間を超えると60分の休憩が必要です）`);
    }
    const cur = await one(db, 'SELECT note FROM days WHERE user_id = ? AND date = ?', me.id, date);
    if (b.note === undefined && cur) d.note = cur.note;
    await writeDay(db, me, me.id, date, d, 'day.self', { reason: String(b.reason || '').slice(0, 200) });
    const row = await one(db, 'SELECT * FROM days WHERE user_id = ? AND date = ?', me.id, date);
    return json({ day: row ? dayOut(row) : null });
  }

  // ----- 管理者 -----
  if ((m = path.match(/^\/api\/admin\/days\/([\w-]+)\/(\d{4}-\d{2}-\d{2})$/)) && method === 'PUT') {
    requireAdmin(me);
    const d = validDayPayload(m[2], await body());
    await writeDay(db, me, m[1], m[2], d, 'day.edit');
    const row = await one(db, 'SELECT * FROM days WHERE user_id = ? AND date = ?', m[1], m[2]);
    return json({ day: row ? dayOut(row) : null });
  }
  if (path === '/api/admin/leaves' && method === 'POST') {
    requireAdmin(me);
    const b = await body();
    if (!DATE.test(b.date || '')) fail(400, '日付が正しくありません');
    const lv = validLeave(b);
    if (!b.force) await checkPaidBalance(db, settings, b.userId, b.date, lv);
    const id = await addLeave(db, me, b.userId, b.date, lv, null);
    return json({ leave: leaveOut(await one(db, 'SELECT * FROM leaves WHERE id = ?', id)) });
  }
  if ((m = path.match(/^\/api\/admin\/leaves\/([\w-]+)$/)) && method === 'DELETE') {
    requireAdmin(me);
    const l = await one(db, 'SELECT * FROM leaves WHERE id = ?', m[1]);
    if (!l) fail(404, '休暇が見つかりません');
    await run(db, 'UPDATE leaves SET deleted = 1 WHERE id = ?', l.id);
    await audit(db, me.id, l.user_id, l.date, 'leave.delete', leaveOut(l));
    return json({ ok: true });
  }
  if (path === '/api/admin/grants' && method === 'POST') {
    requireAdmin(me);
    const b = await body();
    if (!DATE.test(b.date || '')) fail(400, '付与日が正しくありません');
    const days = Number(b.days);
    if (!(days > 0 && days <= 40)) fail(400, '日数は0より大きく40以下で入れてください');
    const id = uid();
    await run(db, "INSERT INTO grants (id, user_id, grant_date, days, source, note, created_at) VALUES (?, ?, ?, ?, 'manual', ?, ?)", id, b.userId, b.date, days, String(b.note || '').slice(0, 100), nowIso());
    await audit(db, me.id, b.userId, b.date, 'grant.add', { days, note: b.note });
    return json({ grant: grantOut(await one(db, 'SELECT * FROM grants WHERE id = ?', id)) });
  }
  if ((m = path.match(/^\/api\/admin\/grants\/([\w-]+)$/)) && method === 'DELETE') {
    requireAdmin(me);
    const g = await one(db, 'SELECT * FROM grants WHERE id = ?', m[1]);
    if (!g) fail(404, '付与が見つかりません');
    await run(db, 'UPDATE grants SET deleted = 1 WHERE id = ?', g.id);
    await audit(db, me.id, g.user_id, g.grant_date, 'grant.delete', grantOut(g));
    return json({ ok: true });
  }
  if ((m = path.match(/^\/api\/admin\/grants\/([\w-]+)\/restore$/)) && method === 'POST') {
    requireAdmin(me);
    await run(db, 'UPDATE grants SET deleted = 0 WHERE id = ?', m[1]);
    return json({ ok: true });
  }
  if (path === '/api/admin/users' && method === 'POST') {
    requireAdmin(me);
    const b = await body();
    const u = userFields(b);
    const id = uid();
    await run(db, 'INSERT INTO users (id, name, email, role, hire_date, weekly_days, weekly_hours, daily_hours, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)',
      id, u.name, u.email, u.role, u.hire_date, u.weekly_days, u.weekly_hours, u.daily_hours, nowIso());
    await audit(db, me.id, id, null, 'user.add', u);
    return json({ user: userOut(await one(db, 'SELECT * FROM users WHERE id = ?', id), true) });
  }
  if ((m = path.match(/^\/api\/admin\/users\/([\w-]+)$/)) && method === 'PUT') {
    requireAdmin(me);
    const cur = await one(db, 'SELECT * FROM users WHERE id = ?', m[1]);
    if (!cur) fail(404, '社員が見つかりません');
    const b = await body();
    const u = userFields({ ...userOut(cur, true), ...b });
    const active = b.active === undefined ? cur.active : (b.active ? 1 : 0);
    if (cur.role === 'admin' && (u.role !== 'admin' || !active)) {
      const n = await one(db, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id != ?", cur.id);
      if (!n || n.n === 0) fail(409, '管理者が1人もいなくなるため変更できません');
    }
    await run(db, 'UPDATE users SET name = ?, email = ?, role = ?, hire_date = ?, weekly_days = ?, weekly_hours = ?, daily_hours = ?, active = ? WHERE id = ?',
      u.name, u.email, u.role, u.hire_date, u.weekly_days, u.weekly_hours, u.daily_hours, active, cur.id);
    // 入社日・所定日数が変わったら自動付与を作り直す（手で削除したものは残す）
    if (cur.hire_date !== u.hire_date || cur.weekly_days !== u.weekly_days || cur.weekly_hours !== u.weekly_hours) {
      await run(db, "DELETE FROM grants WHERE user_id = ? AND source = 'auto' AND deleted = 0", cur.id);
    }
    if (!active) await run(db, 'UPDATE devices SET revoked = 1 WHERE user_id = ?', cur.id);
    await audit(db, me.id, cur.id, null, 'user.edit', { ...u, active });
    return json({ user: userOut(await one(db, 'SELECT * FROM users WHERE id = ?', cur.id), true) });
  }
  if ((m = path.match(/^\/api\/admin\/users\/([\w-]+)\/invite$/)) && method === 'POST') {
    requireAdmin(me);
    const u = await one(db, 'SELECT * FROM users WHERE id = ? AND active = 1', m[1]);
    if (!u) fail(404, '社員が見つかりません');
    const code = inviteCode();
    const expires = new Date(Date.now() + 7 * 86400e3).toISOString();
    await run(db, 'INSERT INTO invites (code_hash, user_id, created_by, expires_at) VALUES (?, ?, ?, ?)', await sha256(normCode(code)), u.id, me.id, expires);
    await audit(db, me.id, u.id, null, 'invite', { expires });
    return json({ code, expiresAt: expires });
  }
  if ((m = path.match(/^\/api\/admin\/users\/([\w-]+)\/devices$/)) && method === 'GET') {
    requireAdmin(me);
    const rows = await all(db, 'SELECT name, created_at, last_seen, revoked, substr(token_hash, 1, 12) AS id FROM devices WHERE user_id = ? ORDER BY created_at DESC', m[1]);
    return json({ devices: rows.map(r => ({ id: r.id, name: r.name, createdAt: r.created_at, lastSeen: r.last_seen, revoked: !!r.revoked })) });
  }
  if ((m = path.match(/^\/api\/admin\/users\/([\w-]+)\/revoke$/)) && method === 'POST') {
    requireAdmin(me);
    const b = await body();
    if (b.device) await run(db, 'UPDATE devices SET revoked = 1 WHERE user_id = ? AND substr(token_hash, 1, 12) = ?', m[1], String(b.device));
    else await run(db, 'UPDATE devices SET revoked = 1 WHERE user_id = ?', m[1]);
    await audit(db, me.id, m[1], null, 'device.revoke', { device: b.device || 'all' });
    return json({ ok: true });
  }
  if (path === '/api/admin/settings' && method === 'PUT') {
    requireAdmin(me);
    const b = await body();
    const allowed = {
      companyName: v => String(v || '').slice(0, 80),
      legalHolidayDow: v => Math.max(0, Math.min(6, Math.round(Number(v) || 0))),
      stdHoursPerDay: v => { const n = Number(v); if (!(n >= 1 && n <= 12)) fail(400, '1日の標準時間は1〜12時間で入れてください'); return n; },
      workDows: v => (Array.isArray(v) ? v : []).map(Number).filter(x => x >= 0 && x <= 6),
      useJpHolidays: v => !!v,
      holidays: v => (Array.isArray(v) ? v : []).filter(h => DATE.test(h.date || '')).slice(0, 400).map(h => ({ date: h.date, name: String(h.name || '').slice(0, 40) })),
      specialClause: v => !!v,
      agreementStartMonth: v => Math.max(1, Math.min(12, Math.round(Number(v) || 4))),
      fiscalStartMonth: v => Math.max(1, Math.min(12, Math.round(Number(v) || 4))),
      intervalHours: v => Math.max(0, Math.min(24, Number(v) || 0)),
      selfEdit: v => !!v,
      leaveMode: v => (v === 'fixed' ? 'fixed' : 'law'),
      leaveGrantMonth: v => Math.max(1, Math.min(12, Math.round(Number(v) || 7))),
      leaveGrantDay: v => Math.max(1, Math.min(28, Math.round(Number(v) || 1))),
      leaveGrantDays: v => { const n = Number(v); if (!(n >= 10 && n <= 40)) fail(400, '付与日数は10〜40日で入れてください'); return n; },
      leaveExpireMonths: v => { const n = Math.round(Number(v)); if (!(n >= 24 && n <= 120)) fail(400, '有給が消えるまでの期間は24か月以上にしてください（法律の時効は2年）'); return n; },
      fiveDayWarnMonths: v => Math.max(1, Math.min(11, Math.round(Number(v) || 3)))
    };
    const stmts = [];
    for (const [k, fn] of Object.entries(allowed)) if (k in b) stmts.push(db.prepare('INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)').bind(k, JSON.stringify(fn(b[k]))));
    if (stmts.length) await db.batch(stmts);
    // 有給の付与ルールが変わったら、自動の付与を作り直す（手で取り消したもの・手動の付与は残す）
    const before = settings, after = await getSettings(db);
    if (['leaveMode', 'leaveGrantMonth', 'leaveGrantDay', 'leaveGrantDays'].some(k => before[k] !== after[k])) {
      await run(db, "DELETE FROM grants WHERE source = 'auto' AND deleted = 0");
    }
    await audit(db, me.id, null, null, 'settings', b);
    return json({ settings: await getSettings(db) });
  }
  if (path === '/api/admin/audit' && method === 'GET') {
    requireAdmin(me);
    const user = q('user'), date = q('date');
    const rows = user && date
      ? await all(db, 'SELECT * FROM audit WHERE target_user = ? AND date = ? ORDER BY id DESC LIMIT 100', user, date)
      : user
        ? await all(db, 'SELECT * FROM audit WHERE target_user = ? ORDER BY id DESC LIMIT 300', user)
        : await all(db, 'SELECT * FROM audit ORDER BY id DESC LIMIT 300');
    return json({ audit: rows.map(r => ({ id: r.id, actorId: r.actor_id, targetUser: r.target_user, date: r.date, action: r.action, detail: JSON.parse(r.detail || '{}'), at: r.at })) });
  }

  // ----- Todo&Memo（社員ひとりずつ別々。ほかの人のものは見えない） -----
  if (path.startsWith('/api/todo/')) return todoRoute(req, db, me, path.slice('/api/todo'.length), method, url);

  // ----- Googleカレンダーの接続設定（管理者が登録 → 社員のアプリが受け取り、各自の Google アカウントでログイン） -----
  if (path === '/api/google-client' && method === 'GET') {
    const r = await one(db, "SELECT v FROM settings WHERE k = 'secret.googleClient'");
    if (!r) fail(404, '会社のGoogle連携はまだ設定されていません。管理者に伝えてください');
    return json(JSON.parse(r.v));
  }
  if (path === '/api/google-client/status' && method === 'GET') {
    const r = await one(db, "SELECT v FROM settings WHERE k = 'secret.googleClient'");
    return json(r ? { shared: true, clientId: JSON.parse(r.v).clientId } : { shared: false });
  }
  if (path === '/api/admin/google-client' && method === 'PUT') {
    requireAdmin(me);
    const b = await body();
    const clientId = String(b.clientId || '').trim(), clientSecret = String(b.clientSecret || '').trim();
    if (!/\.apps\.googleusercontent\.com$/.test(clientId) || !clientSecret) fail(400, 'Google のクライアントIDとシークレットが正しくありません');
    await run(db, "INSERT OR REPLACE INTO settings (k, v) VALUES ('secret.googleClient', ?)", JSON.stringify({ clientId, clientSecret }));
    await audit(db, me.id, null, null, 'google.share', { clientId });
    return json({ shared: true, clientId });
  }
  if (path === '/api/admin/google-client' && method === 'DELETE') {
    requireAdmin(me);
    await run(db, "DELETE FROM settings WHERE k = 'secret.googleClient'");
    return json({ shared: false });
  }

  // ----- 案件（全員が見て編集できる。削除は作成者か管理者） -----
  if (path === '/api/projects' && method === 'GET') {
    const rows = await all(db, 'SELECT * FROM projects WHERE deleted = 0 ORDER BY updated_at DESC');
    const ents = await all(db, 'SELECT * FROM project_entries WHERE deleted = 0 ORDER BY date, created_at');
    const by = {};
    for (const e of ents) (by[e.project_id] = by[e.project_id] || []).push(entryOut(e));
    return json({ projects: rows.map(r => ({ ...projOut(r), entries: by[r.id] || [] })), settings: { fiscalStartMonth: settings.fiscalStartMonth } });
  }
  if ((m = path.match(/^\/api\/projects\/([\w-]+)$/)) && method === 'PUT') {
    const b = await body();
    const data = validProject(b);
    const cur = await one(db, 'SELECT * FROM projects WHERE id = ?', m[1]);
    const now = nowIso();
    if (!cur) {
      await run(db, 'INSERT INTO projects (id, data, rev, created_by, created_at, updated_by, updated_at) VALUES (?, ?, 1, ?, ?, ?, ?)', m[1], JSON.stringify(data), me.id, now, me.id, now);
    } else {
      if (cur.deleted) fail(410, 'この案件は削除されています');
      if (Number(b.rev) !== cur.rev) return json({ error: 'ほかの人が先に更新しました。最新の内容を読み込み直してください', project: await projWithEntries(db, cur.id) }, 409);
      const r = await run(db, 'UPDATE projects SET data = ?, rev = rev + 1, updated_by = ?, updated_at = ? WHERE id = ? AND rev = ?', JSON.stringify(data), me.id, now, cur.id, cur.rev);
      if (!r.meta || r.meta.changes !== 1) return json({ error: 'ほかの人が先に更新しました', project: await projWithEntries(db, cur.id) }, 409);
    }
    return json({ project: await projWithEntries(db, m[1]) });
  }
  // 細かな原価・売上のメモ（案件ごと。だれでも追加、削除は書いた人か管理者）
  if ((m = path.match(/^\/api\/projects\/([\w-]+)\/entries$/)) && method === 'POST') {
    const p = await one(db, 'SELECT id FROM projects WHERE id = ? AND deleted = 0', m[1]);
    if (!p) fail(404, '案件が見つかりません');
    const e = validEntry(await body());
    const id = uid();
    await run(db, 'INSERT INTO project_entries (id, project_id, date, kind, item, amount, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, p.id, e.date, e.kind, e.item, e.amount, me.id, nowIso());
    return json({ entry: entryOut(await one(db, 'SELECT * FROM project_entries WHERE id = ?', id)) });
  }
  if ((m = path.match(/^\/api\/projects\/([\w-]+)\/entries\/([\w-]+)$/)) && (method === 'DELETE' || method === 'PUT')) {
    const e = await one(db, 'SELECT * FROM project_entries WHERE id = ? AND project_id = ? AND deleted = 0', m[2], m[1]);
    if (!e) fail(404, 'メモが見つかりません');
    if (e.created_by !== me.id && !admin) fail(403, '変更できるのは書いた人か管理者だけです');
    if (method === 'DELETE') { await run(db, 'UPDATE project_entries SET deleted = 1 WHERE id = ?', e.id); return json({ ok: true }); }
    const v = validEntry(await body());
    await run(db, 'UPDATE project_entries SET date = ?, kind = ?, item = ?, amount = ? WHERE id = ?', v.date, v.kind, v.item, v.amount, e.id);
    return json({ entry: entryOut(await one(db, 'SELECT * FROM project_entries WHERE id = ?', e.id)) });
  }
  if ((m = path.match(/^\/api\/projects\/([\w-]+)$/)) && method === 'DELETE') {
    const cur = await one(db, 'SELECT * FROM projects WHERE id = ?', m[1]);
    if (!cur) fail(404, '案件が見つかりません');
    if (cur.created_by !== me.id && !admin) fail(403, '削除できるのは作った人か管理者だけです');
    await run(db, 'UPDATE projects SET deleted = 1, updated_by = ?, updated_at = ? WHERE id = ?', me.id, nowIso(), cur.id);
    await audit(db, me.id, null, null, 'project.delete', { id: cur.id, name: JSON.parse(cur.data).name });
    return json({ ok: true });
  }

  return err(404, 'Not found');
}

// ---------- Todo&Memo（Web版 todo-memo と同じAPIの形。user_id で分ける） ----------
// 守っていること：更新は1件ずつの条件付き（rev）、時刻はサーバー、削除は論理削除、再送は冪等
const TODO_KINDS = {
  projects: { table: 'todo_projects', fields: ['scope', 'name', 'color', 'sort_order'] },
  tasks: { table: 'todo_tasks', fields: ['scope', 'project_id', 'title', 'due', 'completed_at', 'sort_order'] },
  memos: { table: 'todo_memos', fields: ['scope', 'title', 'blocks', 'pinned', 'on_dashboard', 'sort_order'] }
};
const TODO_COL = { projectId: 'project_id', completedAt: 'completed_at', sortOrder: 'sort_order', onDashboard: 'on_dashboard' };
const IMG_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const IMG_PART = 900 * 1024;

function todoShape(kind, r) {
  const o = { id: r.id, scope: r.scope, sortOrder: r.sort_order, deletedAt: r.deleted_at, rev: r.rev, seq: r.seq, updatedAt: r.updated_at };
  if (kind === 'projects') return { ...o, name: r.name, color: r.color };
  if (kind === 'tasks') return { ...o, projectId: r.project_id, title: r.title, due: r.due, completedAt: r.completed_at };
  let blocks = [];
  try { blocks = JSON.parse(r.blocks); } catch (e) { /* noop */ }
  return { ...o, title: r.title, blocks, pinned: !!r.pinned, onDashboard: !!r.on_dashboard };
}
function todoCols(kind, b) {
  const allowed = new Set(TODO_KINDS[kind].fields); const out = {};
  for (const [k, v] of Object.entries(b || {})) {
    const col = TODO_COL[k] || k;
    if (!allowed.has(col)) continue;
    if (col === 'blocks') { const t = JSON.stringify(v ?? []); if (t.length > 200000) fail(413, 'メモが長すぎます'); out[col] = t; }
    else if (col === 'pinned' || col === 'on_dashboard') out[col] = v ? 1 : 0;
    else if (typeof v === 'string') out[col] = v.slice(0, 2000);
    else out[col] = v === undefined ? null : v;
  }
  return out;
}
const todoSeq = async db => (await run(db, "INSERT INTO todo_seq (at) VALUES (datetime('now'))")).meta.last_row_id;
const todoOne = async (db, kind, uidv, id) => { const r = await one(db, `SELECT * FROM ${TODO_KINDS[kind].table} WHERE user_id = ? AND id = ?`, uidv, id); return r ? todoShape(kind, r) : null; };

async function todoRoute(req, db, me, sub, method, url) {
  const U = me.id;
  if (sub === '/sync' && method === 'GET') {
    const since = Number(url.searchParams.get('since') || 0);
    // はじめて使う人には最初のリストを用意する
    if (since === 0) {
      const n = await one(db, 'SELECT COUNT(*) AS n FROM todo_projects WHERE user_id = ?', U);
      if (!n || n.n === 0) {
        for (const [id, scope, name, color, order] of [['p_work', 'business', '仕事', 'slate', 1], ['p_life', 'private', 'プライベート', 'olive', 1]]) {
          const q = await todoSeq(db);
          await run(db, "INSERT OR IGNORE INTO todo_projects (user_id, id, scope, name, color, sort_order, rev, seq, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, datetime('now'))", U, id, scope, name, color, order, q);
        }
      }
    }
    const out = {}; let max = since;
    for (const kind of Object.keys(TODO_KINDS)) {
      const rows = await all(db, `SELECT * FROM ${TODO_KINDS[kind].table} WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT 2000`, U, since);
      out[kind] = rows.map(r => todoShape(kind, r));
      for (const r of rows) if (r.seq > max) max = r.seq;
    }
    return json({ seq: max, serverTime: nowIso(), ...out });
  }
  if (sub === '/images' && method === 'POST') {
    const type = (req.headers.get('content-type') || '').split(';')[0];
    const ext = IMG_EXT[type];
    if (!ext) fail(415, '対応していない画像形式です');
    const buf = new Uint8Array(await req.arrayBuffer());
    if (buf.byteLength > 10 * 1024 * 1024) fail(413, '画像は10MBまでです');
    const key = `${crypto.randomUUID()}.${ext}`;
    const stmts = [];
    for (let i = 0, part = 0; i < buf.byteLength; i += IMG_PART, part++) {
      stmts.push(db.prepare('INSERT INTO todo_images (key, part, user_id, type, data, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(key, part, U, type, buf.slice(i, i + IMG_PART), nowIso()));
    }
    await db.batch(stmts);
    return json({ key, url: `/img/${key}` });
  }
  const m = sub.match(/^\/(projects|tasks|memos)\/([A-Za-z0-9_-]{1,64})$/);
  if (!m) return err(404, 'not found');
  const [, kind, id] = m;
  const T = TODO_KINDS[kind].table;
  if (method === 'PUT') {
    const b = await req.json().catch(() => ({}));
    const cols = todoCols(kind, b);
    const rev = Number(b.rev ?? 0);
    const q = await todoSeq(db);
    const names = Object.keys(cols);
    if (rev === 0) {
      await run(db, `INSERT OR IGNORE INTO ${T} (user_id, id, ${names.join(',')}, deleted_at, rev, seq, updated_at) VALUES (?, ?, ${names.map(() => '?').join(',')}, NULL, 1, ?, datetime('now'))`, U, id, ...names.map(n => cols[n]), q);
      return json(await todoOne(db, kind, U, id));
    }
    if (!names.length) fail(400, 'no fields');
    const r = await run(db, `UPDATE ${T} SET ${names.map(n => `${n} = ?`).join(',')}, rev = rev + 1, seq = ?, updated_at = datetime('now') WHERE user_id = ? AND id = ? AND rev = ? AND deleted_at IS NULL`, ...names.map(n => cols[n]), q, U, id, rev);
    if (!r.meta || r.meta.changes === 0) {
      const cur = await todoOne(db, kind, U, id);
      if (!cur) return err(404, 'not found');
      return json({ conflict: true, current: cur }, 409);
    }
    return json(await todoOne(db, kind, U, id));
  }
  if (method === 'DELETE') {
    const rev = Number(url.searchParams.get('rev') || 0);
    const q = await todoSeq(db);
    const r = await run(db, `UPDATE ${T} SET deleted_at = datetime('now'), rev = rev + 1, seq = ?, updated_at = datetime('now') WHERE user_id = ? AND id = ? AND rev = ? AND deleted_at IS NULL`, q, U, id, rev);
    if (!r.meta || r.meta.changes === 0) {
      const cur = await todoOne(db, kind, U, id);
      if (!cur) return err(404, 'not found');
      if (cur.deletedAt) return json(cur);
      return json({ conflict: true, current: cur }, 409);
    }
    return json(await todoOne(db, kind, U, id));
  }
  return err(404, 'not found');
}

function userFields(b) {
  const name = String(b.name || '').trim().slice(0, 60);
  if (!name) fail(400, '名前を入れてください');
  const num = (v, lo, hi, def) => { if (v === '' || v == null) return def; const n = Number(v); if (!(n >= lo && n <= hi)) fail(400, '数値の範囲が正しくありません'); return n; };
  return {
    name,
    email: String(b.email || '').trim().slice(0, 120),
    role: b.role === 'admin' ? 'admin' : 'member',
    hire_date: DATE.test(b.hireDate || '') ? b.hireDate : null,
    weekly_days: num(b.weeklyDays, 1, 7, 5),
    weekly_hours: num(b.weeklyHours, 1, 60, 40),
    daily_hours: num(b.dailyHours, 1, 12, null)
  };
}

export default {
  async fetch(req, env) {
    try {
      return await handle(req, env);
    } catch (e) {
      if (e instanceof HttpError) return err(e.status, e.message, e.extra);
      console.error(e && e.stack || e);
      return err(500, 'サーバーでエラーが起きました');
    }
  }
};

// テスト用
export { leaveDays };
