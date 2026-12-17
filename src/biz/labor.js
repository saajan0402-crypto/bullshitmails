// BullShitTimecards の計算（画面とサーバーの両方で使う。外部ライブラリなし・純粋な関数だけ）
//
// 前提（労働基準法・厚生労働省の解説に沿う）
// - 日付は日本時間（JST）で数える。打刻は ISO 文字列（UTC）で保存する
// - フレックスタイム制・清算期間1か月（暦月）。時間外（法定外）＝ 実労働 − 法定労働時間の総枠（40h × 暦日数 ÷ 7）
// - 法定休日（既定は日曜）の労働は「休日労働」として別に数え、フレックスの総枠計算には入れない
// - 時間外の上限：原則 月45h・年360h。特別条項でも 年720h・単月（時間外＋休日）100h未満・
//   2〜6か月平均（時間外＋休日）80h以内・45h超は年6か月まで
// - 休憩：労働6時間超で45分、8時間超で60分
// - 有給：入社6か月で付与し、以後1年ごと。週30時間以上または週5日以上は 10,11,12,14,16,18,20日、
//   それ未満は所定日数に応じて比例付与。時効2年。古い付与分から使う
// - 年5日の取得義務：10日以上付与された人は、付与日（基準日）から1年以内に5日。時間単位の有給は数えない

const MIN = 60e3, HOUR = 3600e3, JST = 9 * HOUR;
export const pad = n => String(n).padStart(2, '0');
const fmtUTC = t => `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
const parse = s => s.split('-').map(Number);

export const DEFAULT_SETTINGS = {
  companyName: '',
  legalHolidayDow: 0,          // 法定休日の曜日（0=日）
  stdHoursPerDay: 8,           // 1日の標準労働時間（所定総労働時間・有給1日分の時間）
  workDows: [1, 2, 3, 4, 5],   // 所定労働日の曜日
  useJpHolidays: true,         // 祝日を休みにする
  holidays: [],                // 会社の休日 [{date, name}]
  specialClause: false,        // 36協定の特別条項あり
  agreementStartMonth: 4,      // 36協定の起算月
  fiscalStartMonth: 4,         // 決算期の始まり（案件の年度集計）
  intervalHours: 11,           // 勤務間インターバル（努力義務）の目安
  selfEdit: true,              // 社員が自分で出退勤・休憩を直せる（変更は記録に残る）
  // 有給の付与ルール：law＝法定どおり（入社6か月後から毎年・勤続年数で日数が増える）
  //                   fixed＝毎年決まった日に全員へ同じ日数（入社6か月までに付与日が来ない人には法定の日数を先に付与）
  leaveMode: 'law',
  leaveGrantMonth: 7, leaveGrantDay: 1, leaveGrantDays: 20,
  leaveExpireMonths: 24,       // 使わなかった有給が消えるまで（法律では2年）
  fiveDayWarnMonths: 3         // 年5日の取得義務：期限の何か月前からアラートを出すか
};
export const withDefaults = s => ({ ...DEFAULT_SETTINGS, ...(s || {}) });

// ---------- 日付（JST） ----------
export function jstDate(t = Date.now()) { return fmtUTC(new Date(new Date(t).getTime() + JST)); }
export function jstHM(t) { const d = new Date(new Date(t).getTime() + JST); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; }
export function dateStartMs(s) { const [y, m, d] = parse(s); return Date.UTC(y, m - 1, d) - JST; }
/** JSTの日付＋時刻（"HH:MM"）を ISO に。plusDays=1 で翌日の時刻（深夜退勤など） */
export function isoAt(date, hm, plusDays = 0) {
  const [y, m, d] = parse(date); const [h, mi] = hm.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d + plusDays, h, mi) - JST).toISOString();
}
export function addDays(s, n) { const [y, m, d] = parse(s); return fmtUTC(new Date(Date.UTC(y, m - 1, d + n))); }
export function addMonths(s, n) {
  const [y, m, d] = parse(s);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return fmtUTC(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))));
}
export const addYears = (s, n) => addMonths(s, 12 * n);
export function dowOf(s) { const [y, m, d] = parse(s); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }
export function daysInMonth(ym) { const [y, m] = parse(ym); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
export function addYm(ym, n) { const [y, m] = parse(ym); const t = new Date(Date.UTC(y, m - 1 + n, 1)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}`; }
export function monthDates(ym) { const n = daysInMonth(ym); return Array.from({ length: n }, (_, i) => `${ym}-${pad(i + 1)}`); }
export function daysBetween(a, b) { return Math.round((dateStartMs(b) - dateStartMs(a)) / (24 * HOUR)); }
export const fmtHM = min => { const s = min < 0 ? '-' : ''; const a = Math.abs(Math.round(min)); return `${s}${Math.floor(a / 60)}:${pad(a % 60)}`; };
export const fmtH = min => { const v = Math.round(min / 6) / 10; return `${v}h`; };

// ---------- 祝日（内閣府の規則に沿って計算。2022年以降を想定） ----------
const holidayCache = {};
export function jpHolidays(year) {
  if (holidayCache[year]) return holidayCache[year];
  const h = {};
  const set = (m, d, name) => { h[`${year}-${pad(m)}-${pad(d)}`] = name; };
  const nthMonday = (m, n) => { const first = new Date(Date.UTC(year, m - 1, 1)).getUTCDay(); return 1 + ((8 - first) % 7) + (n - 1) * 7; };
  const k = year - 1980, leap = Math.floor(k / 4);
  set(1, 1, '元日'); set(1, nthMonday(1, 2), '成人の日'); set(2, 11, '建国記念の日'); set(2, 23, '天皇誕生日');
  set(3, Math.floor(20.8431 + 0.242194 * k - leap), '春分の日');
  set(4, 29, '昭和の日'); set(5, 3, '憲法記念日'); set(5, 4, 'みどりの日'); set(5, 5, 'こどもの日');
  set(7, nthMonday(7, 3), '海の日'); set(8, 11, '山の日'); set(9, nthMonday(9, 3), '敬老の日');
  set(9, Math.floor(23.2488 + 0.242194 * k - leap), '秋分の日');
  set(10, nthMonday(10, 2), 'スポーツの日'); set(11, 3, '文化の日'); set(11, 23, '勤労感謝の日');
  const base = Object.keys(h).sort();
  for (const d of base) { const mid = addDays(d, 1); if (!h[mid] && h[addDays(d, 2)] && dowOf(mid) !== 0) h[mid] = '国民の休日'; }
  for (const d of base) if (dowOf(d) === 0) { let n = addDays(d, 1); while (h[n]) n = addDays(n, 1); if (n.startsWith(String(year))) h[n] = '振替休日'; }
  return (holidayCache[year] = h);
}
// 社員ごとの休日の設定（振替休日など）：{ date, kind: 'off'（休日にする） | 'work'（出勤日にする）, note }
export const holidayMap = list => { const m = {}; for (const h of list || []) m[h.date] = h; return m; };

export function holidayName(date, settings, hol) {
  const s = withDefaults(settings);
  const own = hol && hol[date];
  if (own) return own.kind === 'off' ? (own.note || '休日') : null;
  const c = (s.holidays || []).find(x => x.date === date);
  if (c) return c.name || '会社の休日';
  if (s.useJpHolidays) return jpHolidays(+date.slice(0, 4))[date] || null;
  return null;
}
export function isWorkday(date, settings, hol) {
  const s = withDefaults(settings);
  const own = hol && hol[date];
  if (own) return own.kind === 'work';
  if (holidayName(date, s)) return false;
  return s.workDows.includes(dowOf(date));
}

// ---------- 1日の労働時間 ----------
function mergeIntervals(list) {
  const a = list.filter(([s, e]) => e > s).sort((x, y) => x[0] - y[0]); const out = [];
  for (const iv of a) { const last = out[out.length - 1]; if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]); else out.push([...iv]); }
  return out;
}
function minus([s, e], cuts) {
  const out = []; let cur = s;
  for (const [a, b] of mergeIntervals(cuts)) { if (b <= cur) continue; if (a >= e) break; if (a > cur) out.push([cur, Math.min(a, e)]); cur = Math.max(cur, b); }
  if (cur < e) out.push([cur, e]);
  return out;
}
const sumMin = list => Math.floor(list.reduce((n, [a, b]) => n + (b - a), 0) / MIN);
export const STALE_MS = 24 * HOUR; // 退勤なしで24時間たったら「打刻漏れ」とみなす

/** day = {date, in, out, breaks:[{s,e}]} */
export function dayWork(day, { now = Date.now(), legalHolidayDow = 0 } = {}) {
  if (!day || !day.in) return null;
  const s = Date.parse(day.in);
  const open = !day.out;
  const stale = open && now - s > STALE_MS;
  const e = day.out ? Date.parse(day.out) : stale ? s : Math.max(s, now);
  const brs = mergeIntervals((day.breaks || []).map(b => [Math.max(Date.parse(b.s), s), Math.min(b.e ? Date.parse(b.e) : e, e)]));
  const work = minus([s, e], brs);
  const workMin = sumMin(work);
  const breakMin = sumMin(brs);
  let night = [];
  for (let i = -1; i <= 1; i++) {
    const d0 = dateStartMs(addDays(day.date, i));
    const win = [d0 + 22 * HOUR, d0 + 29 * HOUR];
    for (const [a, b] of work) { const x = Math.max(a, win[0]), y = Math.min(b, win[1]); if (y > x) night.push([x, y]); }
  }
  const requiredBreak = workMin > 480 ? 60 : workMin > 360 ? 45 : 0;
  const onBreak = open && !stale && (day.breaks || []).some(b => !b.e);
  return {
    workMin, breakMin, nightMin: sumMin(night), open, stale, onBreak,
    breakShort: !open && breakMin < requiredBreak, requiredBreak,
    legalHoliday: dowOf(day.date) === legalHolidayDow, inMs: s, outMs: day.out ? e : null
  };
}

// ---------- 休暇 ----------
export const LEAVE_UNITS = { full: '全日', am: '午前半休', pm: '午後半休', hour: '時間' };
export const LEAVE_KINDS = { paid: '有給休暇', special: '特別休暇' };
/**
 * 退勤するときの休憩チェック（労基法34条：6時間超は45分、8時間超は60分）。
 * 足りなければ { workMin, breakMin, required, need } を返す。need は「あと何分休憩を足せば足りるか」
 * （休憩を足すと労働時間も減るので、6時間以下に収まる場合はそれも考える）
 */
export function breakShortfall(day, outMs) {
  const w = dayWork({ ...day, out: new Date(outMs).toISOString() }, { now: outMs });
  if (!w || w.breakMin >= w.requiredBreak) return null;
  const work = w.workMin, brk = w.breakMin;
  const need = Math.min(
    Math.max(0, work - 360),                        // 労働を6時間以下にする
    Math.max(0, 45 - brk, work - 480),              // 45分（労働8時間以下のまま）
    Math.max(0, 60 - brk)                           // 60分
  );
  return { workMin: work, breakMin: brk, required: w.requiredBreak, need: Math.max(1, need) };
}

export function leaveDays(l, dailyHours = 8) {
  if (l.unit === 'full') return 1;
  if (l.unit === 'am' || l.unit === 'pm') return 0.5;
  return (Number(l.hours) || 0) / dailyHours;
}
export const leaveLabel = l => `${LEAVE_KINDS[l.kind] || '休暇'}（${l.unit === 'hour' ? `${l.hours}時間` : LEAVE_UNITS[l.unit]}）`;

// ---------- 有給の自動付与 ----------
const GRANT_TABLE = {
  5: [10, 11, 12, 14, 16, 18, 20],
  4: [7, 8, 9, 10, 12, 13, 15],
  3: [5, 6, 6, 8, 9, 10, 11],
  2: [3, 4, 4, 5, 6, 6, 7],
  1: [1, 2, 2, 2, 3, 3, 3]
};
export function grantDaysFor(weeklyDays = 5, weeklyHours = 40, index = 0) {
  const key = (weeklyHours >= 30 || weeklyDays >= 5) ? 5 : Math.max(1, Math.min(4, Math.round(weeklyDays)));
  return GRANT_TABLE[key][Math.min(index, 6)];
}
/** 入社日から until までに発生する付与（出勤率8割以上を前提）。policy は会社設定（leaveMode など） */
export function autoGrants(hireDate, weeklyDays, weeklyHours, until, policy) {
  if (!hireDate) return [];
  const out = [];
  if (policy && policy.leaveMode === 'fixed') {
    const mm = pad(policy.leaveGrantMonth || 7), dd = pad(Math.min(28, policy.leaveGrantDay || 1));
    let first = `${hireDate.slice(0, 4)}-${mm}-${dd}`;
    if (first < hireDate) first = `${+hireDate.slice(0, 4) + 1}-${mm}-${dd}`;
    // 法律の最低限：入社6か月までに会社の付与日が来ない人には、6か月の時点で法定の日数を付与する
    const legal = addMonths(hireDate, 6);
    if (legal < first && legal <= until) out.push({ date: legal, days: grantDaysFor(weeklyDays, weeklyHours, 0), legal: true });
    for (let date = first, i = 0; date <= until && i < 60; date = addYears(date, 1), i++) out.push({ date, days: Number(policy.leaveGrantDays) || 20 });
    return out;
  }
  for (let i = 0; i < 60; i++) {
    const date = addMonths(hireDate, 6 + 12 * i);
    if (date > until) break;
    out.push({ date, days: grantDaysFor(weeklyDays, weeklyHours, i) });
  }
  return out;
}

/** 付与と取得から残日数を出す（古い付与分から消化、2年で時効） */
export function leaveLedger({ grants = [], leaves = [], dailyHours = 8, today = jstDate(), expireMonths = 24 }) {
  const gs = grants.filter(g => !g.deleted)
    .map(g => ({ ...g, expires: addMonths(g.date, Number(expireMonths) || 24), used: 0 }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const uses = leaves.filter(l => l.kind === 'paid' && !l.deleted).sort((a, b) => a.date.localeCompare(b.date));
  const uncovered = [], usesOut = [];
  for (const u of uses) {
    const total = leaveDays(u, dailyHours);
    let amt = total;
    const alloc = [];
    for (const g of gs) {
      if (amt <= 1e-9) break;
      if (g.date <= u.date && u.date < g.expires) { const take = Math.min(amt, g.days - g.used); if (take > 0) { g.used += take; amt -= take; alloc.push({ grant: g.date, take }); } }
    }
    const short = amt > 1e-9 ? Math.round(amt * 1000) / 1000 : 0;
    usesOut.push({ ...u, days: total, alloc, short });
    if (short) uncovered.push({ ...u, short });
  }
  let balance = 0;
  for (const g of gs) {
    g.remaining = Math.max(0, g.days - g.used);
    g.state = today >= g.expires ? 'expired' : today < g.date ? 'future' : 'active';
    if (g.state === 'active') balance += g.remaining;
  }
  return { grants: gs, balance, uncovered, uses: usesOut };
}

/** 年5日の取得義務の進み具合（10日以上の付与ごと） */
export function fiveDayStatus({ grants = [], leaves = [], today = jstDate(), warnMonths = 3 }) {
  const out = [];
  for (const g of grants.filter(x => !x.deleted && x.days >= 10).sort((a, b) => a.date.localeCompare(b.date))) {
    const end = addYears(g.date, 1);
    if (g.date > today) continue;
    if (end <= addDays(today, -60)) continue; // 終わって60日以上たったものは出さない
    const taken = leaves.filter(l => l.kind === 'paid' && !l.deleted && l.unit !== 'hour' && l.date >= g.date && l.date < end)
      .reduce((n, l) => n + leaveDays(l), 0);
    const need = Math.max(0, 5 - taken);
    const daysLeft = daysBetween(today, end);
    const warnFrom = addMonths(end, -(Number(warnMonths) || 3));
    const state = need === 0 ? 'ok' : daysLeft <= 0 ? 'violated' : daysLeft <= 30 ? 'danger' : today >= warnFrom ? 'warn' : 'progress';
    out.push({ grantDate: g.date, windowEnd: end, taken, need, daysLeft, state });
  }
  return out;
}

// ---------- 月のまとめ（フレックス・清算期間1か月） ----------
export function monthSummary({ user = {}, days = [], leaves = [], holidays = [], settings, ym, now = Date.now() }) {
  const s = withDefaults(settings);
  const today = jstDate(now);
  const daily = Number(user.dailyHours) || s.stdHoursPerDay;
  // 週の所定日数が会社の所定労働日より少ない人（パートなど）は、所定日数をその割合で数える
  const factor = Math.min(1, (Number(user.weeklyDays) || s.workDows.length) / Math.max(1, s.workDows.length));
  const hol = holidayMap(holidays);
  const byDate = {};
  for (const d of days) if (d.date.startsWith(ym)) byDate[d.date] = d;
  let actual = 0, holiday = 0, night = 0, workDays = 0, scheduledDays = 0, remainingSched = 0, creditMin = 0, paidDays = 0, schedToDate = 0;
  const breakShort = [], missingOut = [], rows = [];
  for (const date of monthDates(ym)) {
    const wd = isWorkday(date, s, hol);
    const d = byDate[date];
    const w = d ? dayWork(d, { now, legalHolidayDow: s.legalHolidayDow }) : null;
    const dl = leaves.filter(l => l.date === date && !l.deleted);
    if (wd) { scheduledDays++; if (date > today || (date === today && !d)) remainingSched++; if (date <= today) schedToDate++; }
    if (w) {
      if (w.workMin > 0) workDays++;
      if (w.legalHoliday) holiday += w.workMin; else actual += w.workMin;
      night += w.nightMin;
      if (w.breakShort) breakShort.push(date);
      if (w.stale) missingOut.push(date);
    }
    for (const l of dl) { const ld = leaveDays(l, daily); creditMin += ld * daily * 60; if (l.kind === 'paid') paidDays += ld; }
    rows.push({ date, workday: wd, holiday: holidayName(date, s, hol), own: hol[date] || null, day: d || null, work: w, leaves: dl });
  }
  const frameMin = Math.floor(40 * 60 * daysInMonth(ym) / 7);
  const scheduledDaysUser = Math.round(scheduledDays * factor * 10) / 10;
  const scheduledMin = Math.round(scheduledDays * factor * daily * 60);
  const scheduledToDateMin = Math.round(schedToDate * factor * daily * 60);
  const overtimeMin = Math.max(0, actual - frameMin);
  const avg = workDays ? actual / workDays : daily * 60;
  const projected = actual + remainingSched * factor * avg;
  return {
    ym, rows, actualMin: actual, holidayMin: holiday, nightMin: night, workDays, scheduledDays: scheduledDaysUser, scheduledMin,
    creditMin, paidDays, frameMin, overtimeMin, balanceMin: actual + creditMin - scheduledMin,
    // 今日までの過不足（月の途中で見る用。今日の分も所定に入れる）
    balanceToDateMin: actual + creditMin - scheduledToDateMin, scheduledToDateMin,
    projectedOvertimeMin: Math.max(0, projected - frameMin), breakShort, missingOut,
    current: ym === today.slice(0, 7)
  };
}

/** 36協定の対象年（起算月から12か月） */
export function agreementMonths(ym, startMonth = 4) {
  const [y, m] = parse(ym);
  const startY = m >= startMonth ? y : y - 1;
  const first = `${startY}-${pad(startMonth)}`;
  return Array.from({ length: 12 }, (_, i) => addYm(first, i)).filter(x => x <= ym);
}

// ---------- アラート ----------
const A = (level, code, title, detail, extra) => ({ level, code, title, detail, ...extra });

/** 1人分のアラート。days/leaves は少なくとも直近12か月分を渡す */
export function computeAlerts({ user = {}, days = [], leaves = [], grants = [], holidays = [], settings, now = Date.now() }) {
  const s = withDefaults(settings);
  const today = jstDate(now), ym = today.slice(0, 7);
  const out = [];
  const months = Array.from({ length: 12 }, (_, i) => addYm(ym, i - 11));
  const sums = Object.fromEntries(months.map(m => [m, monthSummary({ user, days, leaves, holidays, settings: s, ym: m, now })]));
  const cur = sums[ym];
  const h = m => Math.round(m / 6) / 10;

  // 単月の時間外・休日
  const ot = cur.overtimeMin, both = cur.overtimeMin + cur.holidayMin;
  if (both >= 100 * 60) out.push(A('danger', 'month100', '時間外＋休日労働が今月100時間以上', `今月 ${h(both)}時間。法律の上限（100時間未満）を超えています。`));
  else if (both >= 80 * 60) out.push(A('warn', 'month80', '時間外＋休日労働が今月80時間を超えました', `今月 ${h(both)}時間。単月100時間未満・複数月平均80時間以内の上限に注意してください。`));
  if (ot > 45 * 60) {
    if (!s.specialClause) out.push(A('danger', 'month45', '時間外労働が月45時間を超えました', `今月 ${h(ot)}時間。特別条項がない場合は上限超過です。`));
    else out.push(A('warn', 'month45', '時間外労働が月45時間を超えました（特別条項）', `今月 ${h(ot)}時間。45時間を超えられるのは年6か月までです。`));
  } else if (ot >= 36 * 60) out.push(A('warn', 'month45near', '時間外労働が月45時間に近づいています', `今月 ${h(ot)}時間（上限45時間）。`));
  else if (cur.projectedOvertimeMin > 45 * 60) out.push(A('warn', 'month45pace', 'このペースだと今月の時間外が45時間を超えます', `見込み ${h(cur.projectedOvertimeMin)}時間（いまの1日平均で計算）。`));

  // 先月（締めた月）
  const pm = sums[addYm(ym, -1)];
  const pOt = pm.overtimeMin, pBoth = pm.overtimeMin + pm.holidayMin, pLabel = `${+pm.ym.slice(5)}月`;
  if (pBoth >= 100 * 60) out.push(A('danger', 'prev100', `${pLabel}の時間外＋休日労働が100時間以上でした`, `${h(pBoth)}時間。法律の上限（100時間未満）を超えています。`));
  if (pOt > 45 * 60) {
    if (!s.specialClause) out.push(A('danger', 'prev45', `${pLabel}の時間外労働が45時間を超えていました`, `${h(pOt)}時間。特別条項がない場合は上限超過です。`));
    else out.push(A('info', 'prev45', `${pLabel}の時間外労働が45時間を超えました（特別条項）`, `${h(pOt)}時間。協定年度の45時間超えは ${agreementMonths(ym, s.agreementStartMonth).filter(m => sums[m] && sums[m].overtimeMin > 45 * 60).length}か月目です（年6か月まで）。`));
  }

  // 36協定の対象年
  const ay = agreementMonths(ym, s.agreementStartMonth).filter(m => sums[m]);
  const yearOt = ay.reduce((n, m) => n + sums[m].overtimeMin, 0);
  const over45 = ay.filter(m => sums[m].overtimeMin > 45 * 60).length;
  const yearLimit = s.specialClause ? 720 : 360;
  if (yearOt > yearLimit * 60) out.push(A('danger', 'year', `年間の時間外労働が${yearLimit}時間を超えました`, `協定年度で ${h(yearOt)}時間。`));
  else if (yearOt >= yearLimit * 60 * 0.8) out.push(A('warn', 'yearnear', `年間の時間外労働が${yearLimit}時間に近づいています`, `協定年度で ${h(yearOt)}時間（上限${yearLimit}時間）。`));
  if (over45 > 6) out.push(A('danger', 'over45count', '月45時間超えが年6か月を超えました', `協定年度で ${over45}か月。`));
  else if (s.specialClause && over45 === 6) out.push(A('warn', 'over45count', '月45時間超えが年6か月に達しました', 'この協定年度では、これ以上45時間を超えられません。'));

  // 2〜6か月平均
  for (let k = 2; k <= 6; k++) {
    const ms = months.slice(12 - k);
    const avg = ms.reduce((n, m) => n + sums[m].overtimeMin + sums[m].holidayMin, 0) / k;
    if (avg > 80 * 60) { out.push(A('danger', 'avg80', `${k}か月平均で時間外＋休日労働が80時間を超えています`, `${ms[0]}〜${ms[ms.length - 1]} の平均 ${h(avg)}時間。`)); break; }
  }

  // 打刻・休憩
  const prev = sums[addYm(ym, -1)];
  const missing = [...prev.missingOut, ...cur.missingOut];
  if (missing.length) out.push(A('warn', 'missing', '退勤の打刻漏れがあります', missing.map(d => d.slice(5).replace('-', '/')).join('・'), { dates: missing }));
  const shortB = [...prev.breakShort, ...cur.breakShort];
  if (shortB.length) out.push(A('warn', 'break', '休憩が足りない日があります', `6時間超は45分、8時間超は60分の休憩が必要です：${shortB.map(d => d.slice(5).replace('-', '/')).join('・')}`, { dates: shortB }));

  // 勤務間インターバル（努力義務）
  const sorted = days.filter(d => d.in && d.out && d.date >= `${ym}-01`).sort((a, b) => a.in.localeCompare(b.in));
  const shortRest = [];
  for (let i = 1; i < sorted.length; i++) {
    const rest = Date.parse(sorted[i].in) - Date.parse(sorted[i - 1].out);
    if (rest > 0 && rest < s.intervalHours * HOUR && sorted[i].date !== sorted[i - 1].date) shortRest.push(sorted[i].date);
  }
  if (shortRest.length) out.push(A('info', 'interval', `勤務の間隔が${s.intervalHours}時間未満の日があります`, `${shortRest.map(d => d.slice(5).replace('-', '/')).join('・')}（勤務間インターバルは努力義務です）`, { dates: shortRest }));

  // 有給
  for (const f of fiveDayStatus({ grants, leaves, today, warnMonths: s.fiveDayWarnMonths })) {
    const last = addDays(f.windowEnd, -1);
    const range = `${f.grantDate.replace(/-/g, '/')}〜${last.replace(/-/g, '/')}`;
    const by = `${+last.slice(5, 7)}/${+last.slice(8)}`;
    if (f.state === 'violated') out.push(A('danger', 'paid5', '年5日の有給取得ができていません', `${range} の取得は ${f.taken}日。義務の5日に足りません。`, { grantDate: f.grantDate }));
    else if (f.state === 'danger' || f.state === 'warn') out.push(A(f.state, 'paid5', `${by}までに有給をあと${f.need}日取ってください（年5日の取得義務）`, `${range} の取得は ${f.taken}日（期限まで残り${f.daysLeft}日）。`, { grantDate: f.grantDate }));
  }
  const ledger = leaveLedger({ grants, leaves, dailyHours: Number(user.dailyHours) || s.stdHoursPerDay, today, expireMonths: s.leaveExpireMonths });
  for (const g of ledger.grants) {
    if (g.state !== 'active' || g.remaining <= 0) continue;
    const left = daysBetween(today, g.expires);
    if (left <= 60) out.push(A('info', 'expire', `有給 ${g.remaining}日 がまもなく時効で消えます`, `${g.date.replace(/-/g, '/')} 付与分。${addDays(g.expires, -1).replace(/-/g, '/')} まで（あと${left}日）。`, { grantDate: g.date }));
  }
  if (ledger.uncovered.length) {
    const sum = Math.round(ledger.uncovered.reduce((n, u) => n + u.short, 0) * 10) / 10;
    out.push(A('warn', 'overdraw', `有給の残日数を超えて取得しています（合計${sum}日の不足）`, ledger.uncovered.map(u => `${u.date.slice(0, 4)}/${u.date.slice(5).replace('-', '/')}`).join('・'), { dates: ledger.uncovered.map(u => u.date) }));
  }
  const hourUsed = leaves.filter(l => l.kind === 'paid' && l.unit === 'hour' && !l.deleted && l.date > addYears(today, -1)).reduce((n, l) => n + (Number(l.hours) || 0), 0);
  const hourCap = 5 * (Number(user.dailyHours) || s.stdHoursPerDay);
  if (hourUsed > hourCap) out.push(A('warn', 'hourcap', '時間単位の有給が年5日分を超えています', `直近1年で ${hourUsed}時間（上限 ${hourCap}時間）。`));

  const order = { danger: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}
