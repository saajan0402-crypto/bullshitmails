// BullShitTimecards の計算のテスト
import assert from 'node:assert/strict';
import * as L from '../src/biz/labor.js';

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); console.log('✓ ' + name); pass++; } catch (e) { console.log('✗ ' + name + '\n  ' + e.message); fail++; } };
const day = (date, inHM, outHM, breaks = [], outNext = 0) => ({
  date, in: L.isoAt(date, inHM), out: outHM ? L.isoAt(date, outHM, outNext) : null,
  breaks: breaks.map(([s, e]) => ({ s: L.isoAt(date, s), e: e ? L.isoAt(date, e) : null }))
});

t('日本時間の日付', () => {
  assert.equal(L.jstDate('2026-12-05T15:30:00Z'), '2026-12-06');
  assert.equal(L.jstDate('2026-12-05T14:59:00Z'), '2026-12-05');
  assert.equal(L.isoAt('2026-12-05', '09:00'), '2026-12-05T00:00:00.000Z');
});
t('月末をまたぐ月の足し算', () => {
  assert.equal(L.addMonths('2026-08-31', 6), '2027-02-28');
  assert.equal(L.addMonths('2026-04-01', 6), '2026-10-01');
  assert.equal(L.addYm('2026-12', 1), '2027-01');
});
t('祝日（2026年）', () => {
  const h = L.jpHolidays(2026);
  assert.equal(h['2026-01-12'], '成人の日');
  assert.equal(h['2026-03-20'], '春分の日');
  assert.equal(h['2026-05-06'], '振替休日');      // 5/3 が日曜
  assert.equal(h['2026-09-21'], '敬老の日');
  assert.equal(h['2026-09-22'], '国民の休日');     // 敬老の日と秋分の日にはさまれる
  assert.equal(h['2026-09-23'], '秋分の日');
  assert.equal(h['2026-10-12'], 'スポーツの日');
  assert.equal(h['2026-11-23'], '勤労感謝の日');
  assert.equal(L.jpHolidays(2027)['2027-03-21'], '春分の日');
  assert.equal(L.jpHolidays(2027)['2027-03-22'], '振替休日');
});
t('1日の労働時間・休憩・深夜', () => {
  const w = L.dayWork(day('2026-12-01', '09:00', '18:00', [['12:00', '13:00']]), { now: Date.parse('2026-12-02T00:00:00Z') });
  assert.equal(w.workMin, 480); assert.equal(w.breakMin, 60); assert.equal(w.breakShort, false); assert.equal(w.nightMin, 0);
  const n = L.dayWork(day('2026-12-01', '13:00', '01:00', [['18:00', '18:30']], 1), { now: Date.parse('2026-12-03T00:00:00Z') });
  assert.equal(n.workMin, 690); assert.equal(n.nightMin, 180); assert.equal(n.breakShort, true); // 8時間超は60分必要
  const six = L.dayWork(day('2026-12-01', '09:00', '15:30'), { now: Date.parse('2026-12-03T00:00:00Z') });
  assert.equal(six.workMin, 390); assert.equal(six.requiredBreak, 45); assert.equal(six.breakShort, true);
  const exact6 = L.dayWork(day('2026-12-01', '09:00', '15:00'), { now: Date.parse('2026-12-03T00:00:00Z') });
  assert.equal(exact6.breakShort, false); // ちょうど6時間は休憩義務なし
});
t('勤務中・休憩中・打刻漏れ', () => {
  const d = day('2026-12-01', '09:00', null, [['12:00', null]]);
  const live = L.dayWork(d, { now: Date.parse(L.isoAt('2026-12-01', '12:30')) });
  assert.equal(live.open, true); assert.equal(live.onBreak, true); assert.equal(live.workMin, 180);
  const stale = L.dayWork(day('2026-12-01', '09:00', null), { now: Date.parse(L.isoAt('2026-12-03', '09:00')) });
  assert.equal(stale.stale, true); assert.equal(stale.workMin, 0);
});
t('有給の付与日数（法定の表）', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 9].map(i => L.grantDaysFor(5, 40, i)), [10, 11, 12, 14, 16, 18, 20, 20]);
  assert.deepEqual([0, 6].map(i => L.grantDaysFor(4, 28, i)), [7, 15]);
  assert.deepEqual([0, 6].map(i => L.grantDaysFor(3, 20, i)), [5, 11]);
  assert.equal(L.grantDaysFor(4, 32, 0), 10); // 週30時間以上は通常の表
  const g = L.autoGrants('2024-04-01', 5, 40, '2026-12-05');
  assert.deepEqual(g, [{ date: '2024-10-01', days: 10 }, { date: '2025-10-01', days: 11 }, { date: '2026-10-01', days: 12 }]);
});
t('会社の定め：毎年7/1に全員20日・入社6か月までに付与日が来ない人は法定の付与を先に', () => {
  const P = { leaveMode: 'fixed', leaveGrantMonth: 7, leaveGrantDay: 1, leaveGrantDays: 20 };
  assert.deepEqual(L.autoGrants('2024-04-01', 5, 40, '2026-12-08', P), [{ date: '2024-07-01', days: 20 }, { date: '2025-07-01', days: 20 }, { date: '2026-07-01', days: 20 }]);
  // 8月入社：次の7/1は11か月後なので、入社6か月（2月）で法定10日 → 7/1に20日
  assert.deepEqual(L.autoGrants('2025-08-01', 5, 40, '2026-12-08', P), [{ date: '2026-02-01', days: 10, legal: true }, { date: '2026-07-01', days: 20 }]);
  assert.deepEqual(L.autoGrants('2026-07-01', 5, 40, '2026-12-08', P), [{ date: '2026-07-01', days: 20 }]);
});
t('年5日：期限（6月末）の4か月前＝3月からアラート', () => {
  const grants = [{ date: '2026-07-01', days: 20 }];
  const leaves = [{ date: '2026-08-10', kind: 'paid', unit: 'full' }, { date: '2026-09-01', kind: 'paid', unit: 'full' }];
  assert.equal(L.fiveDayStatus({ grants, leaves, today: '2027-02-28', warnMonths: 4 })[0].state, 'progress');
  const m = L.fiveDayStatus({ grants, leaves, today: '2027-03-01', warnMonths: 4 })[0];
  assert.equal(m.state, 'warn'); assert.equal(m.need, 3);
  assert.equal(L.fiveDayStatus({ grants, leaves, today: '2027-06-05', warnMonths: 4 })[0].state, 'danger');
  const a = L.computeAlerts({ grants, leaves, settings: { fiveDayWarnMonths: 4 }, now: Date.parse('2027-03-02T03:00:00Z') });
  assert.equal(a.find(x => x.code === 'paid5').title, '6/30までに有給をあと3日取ってください（年5日の取得義務）');
});
t('有給の消える期間（24か月）', () => {
  const r = L.leaveLedger({ grants: [{ date: '2024-07-01', days: 20 }], leaves: [], today: '2026-06-30', expireMonths: 24 });
  assert.equal(r.balance, 20);
  assert.equal(L.leaveLedger({ grants: [{ date: '2024-07-01', days: 20 }], leaves: [], today: '2026-07-01', expireMonths: 24 }).balance, 0);
});
t('有給の残日数：古い付与から使い、2年で時効', () => {
  const grants = [{ date: '2024-10-01', days: 10 }, { date: '2025-10-01', days: 11 }];
  const leaves = [
    { date: '2025-03-03', kind: 'paid', unit: 'full' },
    { date: '2025-11-04', kind: 'paid', unit: 'am' },
    { date: '2025-11-05', kind: 'special', unit: 'full' } // 特別休暇は有給を減らさない
  ];
  const r = L.leaveLedger({ grants, leaves, today: '2026-12-05' });
  assert.equal(r.grants[0].used, 1.5); assert.equal(r.grants[0].state, 'expired');
  assert.equal(r.balance, 11);
  const r2 = L.leaveLedger({ grants, leaves, today: '2026-01-10' });
  assert.equal(r2.balance, 8.5 + 11);
});
t('年5日の取得義務', () => {
  const grants = [{ date: '2026-04-01', days: 10 }];
  const two = [{ date: '2026-05-01', kind: 'paid', unit: 'full' }, { date: '2026-06-01', kind: 'paid', unit: 'pm' }, { date: '2026-07-01', kind: 'paid', unit: 'hour', hours: 8 }];
  const s1 = L.fiveDayStatus({ grants, leaves: two, today: '2026-12-05' })[0];
  assert.equal(s1.taken, 1.5); assert.equal(s1.need, 3.5); assert.equal(s1.state, 'progress'); // 時間単位は数えない・残り117日
  assert.equal(L.fiveDayStatus({ grants, leaves: two, today: '2027-01-15' })[0].state, 'warn'); // 残り76日
  assert.equal(L.fiveDayStatus({ grants, leaves: two, today: '2027-03-15' })[0].state, 'danger');
  assert.equal(L.fiveDayStatus({ grants, leaves: two, today: '2027-04-02' })[0].state, 'violated');
  assert.equal(L.fiveDayStatus({ grants: [{ date: '2026-04-01', days: 7 }], leaves: [], today: '2027-03-15' }).length, 0); // 10日未満は対象外
});
t('月のまとめ：フレックスの総枠・時間外・休日労働', () => {
  const settings = { legalHolidayDow: 0 };
  const days = [];
  // 2026年11月：所定日（平日・祝日除く）に 9:00-21:00（休憩1h）＝ 11h
  for (const date of L.monthDates('2026-11')) if (L.isWorkday(date, settings)) days.push(day(date, '09:00', '21:00', [['12:00', '13:00']]));
  days.push(day('2026-11-08', '10:00', '15:00')); // 日曜（法定休日）に5h
  const m = L.monthSummary({ days, leaves: [{ date: '2026-11-30', kind: 'paid', unit: 'pm' }], settings, ym: '2026-11', now: Date.parse('2026-12-05T00:00:00Z') });
  assert.equal(m.scheduledDays, 19); // 30日−土日9日−祝日2日（11/3・11/23）
  assert.equal(m.frameMin, Math.floor(40 * 60 * 30 / 7)); // 171.4h
  assert.equal(m.actualMin, 19 * 660);
  assert.equal(m.holidayMin, 300);
  assert.equal(m.overtimeMin, 19 * 660 - m.frameMin);
  assert.equal(m.creditMin, 240);
  assert.equal(m.balanceMin, 19 * 660 + 240 - 19 * 480);
});
t('パートは所定日数を週の日数で割合計算・月の途中は今日までの過不足', () => {
  const m = L.monthSummary({ user: { weeklyDays: 3, dailyHours: 6 }, days: [], settings: {}, ym: '2026-11', now: Date.parse('2026-12-05T00:00:00Z') });
  assert.equal(m.scheduledMin, Math.round(19 * 3 / 5 * 6 * 60));
  const days = [day('2026-12-01', '09:00', '18:00', [['12:00', '13:00']]), day('2026-12-02', '09:00', '18:00', [['12:00', '13:00']])];
  const cur = L.monthSummary({ days, settings: {}, ym: '2026-12', now: Date.parse(L.isoAt('2026-12-02', '20:00')) });
  assert.equal(cur.scheduledToDateMin, 2 * 480); assert.equal(cur.balanceToDateMin, 0);
  assert.ok(cur.balanceMin < 0); // 月全体ではまだ足りない
});
t('アラート：45時間超・年5日・打刻漏れ・休憩', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  const days = [];
  for (const date of L.monthDates('2026-11')) if (L.isWorkday(date, {}) && date < '2026-11-30') days.push(day(date, '09:00', '23:00', [['12:00', '13:00']]));
  days.push(day('2026-10-30', '09:00', null));       // 先月の打刻漏れ
  days.push(day('2026-10-29', '09:00', '18:00'));     // 休憩なし
  const grants = [{ date: '2026-01-15', days: 10 }];
  const a = L.computeAlerts({ days, leaves: [], grants, settings: { specialClause: false }, now });
  const codes = a.map(x => x.code);
  assert.ok(codes.includes('month45'), codes.join(','));
  assert.equal(a.find(x => x.code === 'month45').level, 'danger');
  assert.ok(codes.includes('paid5'));
  assert.equal(a.find(x => x.code === 'paid5').level, 'warn'); // 期限 2027/1/14 まで残り約45日
  assert.ok(codes.includes('missing'));
  assert.ok(codes.includes('break'));
  const dec = L.computeAlerts({ days, leaves: [], grants: [], settings: {}, now: Date.parse('2026-12-03T03:00:00Z') });
  assert.equal((dec.find(x => x.code === 'prev45') || {}).level, 'danger'); // 締めた月の45時間超えも知らせる
  const sp = L.computeAlerts({ days, leaves: [], grants: [], settings: { specialClause: true }, now });
  assert.equal(sp.find(x => x.code === 'month45').level, 'warn');
});
t('アラート：2〜6か月平均80時間・年間上限', () => {
  const days = [];
  // 6か月間、毎日（平日）13時間勤務＋休憩1h → 時間外が毎月約90h
  for (let i = 5; i >= 0; i--) {
    const ym = L.addYm('2026-11', -i);
    for (const date of L.monthDates(ym)) if (L.isWorkday(date, {})) days.push(day(date, '08:00', '23:00', [['12:00', '13:00'], ['18:00', '19:00']]));
  }
  const a = L.computeAlerts({ days, settings: { specialClause: true, agreementStartMonth: 4 }, now: Date.parse('2026-11-30T10:00:00Z') });
  const codes = a.map(x => x.code);
  assert.ok(codes.includes('avg80'), codes.join(','));
  assert.ok(codes.includes('over45count')); // 45h超が6か月目（特別条項）
});

t('退勤時の休憩チェック（6時間超45分・8時間超60分、足りない分数）', () => {
  const end = (d, hm) => Date.parse(L.isoAt(d, hm));
  // 9:00〜16:00・休憩10分 → 労働6:50。あと35分（45分）
  let r = L.breakShortfall(day('2026-12-01', '09:00', null, [['12:00', '12:10']]), end('2026-12-01', '16:00'));
  assert.equal(r.required, 45); assert.equal(r.breakMin, 10); assert.equal(r.need, 35);
  // 9:00〜15:20・休憩なし → 労働6:20。20分休めば6時間以下になるので、あと20分
  r = L.breakShortfall(day('2026-12-01', '09:00', null), end('2026-12-01', '15:20'));
  assert.equal(r.need, 20);
  // 9:00〜18:30・休憩45分 → 労働8:45。あと15分（60分）
  r = L.breakShortfall(day('2026-12-01', '09:00', null, [['12:00', '12:45']]), end('2026-12-01', '18:30'));
  assert.equal(r.required, 60); assert.equal(r.need, 15);
  // 9:00〜17:50・休憩45分 → 労働8:05。あと5分で8時間以下（45分のまま）でもOK
  r = L.breakShortfall(day('2026-12-01', '09:00', null, [['12:00', '12:45']]), end('2026-12-01', '17:50'));
  assert.equal(r.need, 5);
  // 足りている・6時間以下
  assert.equal(L.breakShortfall(day('2026-12-01', '09:00', null, [['12:00', '13:00']]), end('2026-12-01', '18:00')), null);
  assert.equal(L.breakShortfall(day('2026-12-01', '09:00', null), end('2026-12-01', '15:00')), null);
  // 休憩中のまま退勤：その休憩も数える
  assert.equal(L.breakShortfall(day('2026-12-01', '09:00', null, [['17:00', null]]), end('2026-12-01', '18:00')), null);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
