// これまでの勤怠表（Excel）の読み取りと、取り込み内容への変換のテスト
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { readKintaiFile } = require('../app/core/kintai-file.js');
const { buildImport } = await import('../src/biz/importKintai.js');
const L = await import('../src/biz/labor.js');

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); console.log('✓ ' + name); pass++; } catch (e) { console.log('✗ ' + name + '\n  ' + e.message); fail++; } };
const file = new URL('./fixtures/kintai-sample.xlsx', import.meta.url).pathname;

t('Excel を読む（月ごとのシート・24時超えの退勤）', () => {
  const r = readKintaiFile(file);
  assert.deepEqual(r.sheets, ['11.2026', '12.2026']);
  const d4 = r.rows.find(x => x.date === '2026-11-04');
  assert.equal(d4.inMin, 600); assert.equal(d4.outMin, 1530); assert.equal(d4.breakMin, 120);
  assert.equal(r.rows.find(x => x.date === '2026-11-05').note, '有給');
});
t('取り込み内容：勤務・有給・半休・特別休暇・休日・打刻漏れ', () => {
  const r = readKintaiFile(file);
  const b = buildImport(r.rows, {}, '2026-12-08');
  const d2 = b.days.find(d => d.date === '2026-11-02');
  assert.equal(d2.in, L.isoAt('2026-11-02', '10:00')); assert.equal(d2.out, L.isoAt('2026-11-02', '19:00'));
  assert.equal(d2.breaks.length, 1);
  assert.equal(Date.parse(d2.breaks[0].e) - Date.parse(d2.breaks[0].s), 60 * 60000);
  assert.equal(b.days.find(d => d.date === '2026-11-04').out, L.isoAt('2026-11-04', '01:30', 1)); // 翌1:30
  assert.deepEqual(b.leaves.map(l => [l.date, l.kind, l.unit]), [['2026-11-05', 'paid', 'full'], ['2026-11-09', 'paid', 'pm'], ['2026-11-11', 'special', 'full']]);
  assert.deepEqual(b.holidays.map(h => [h.date, h.kind]), [['2026-11-06', 'off'], ['2026-11-07', 'work']]); // 振替休日・土曜出勤
  assert.equal(b.stats.missingOut, 1);
  assert.ok(b.days.every(d => d.date < '2026-12-08'));
});
t('休日の設定が所定日数に反映される', () => {
  const hol = [{ date: '2026-11-06', kind: 'off', note: '振替休日' }, { date: '2026-11-07', kind: 'work' }];
  const base = L.monthSummary({ settings: {}, ym: '2026-11', now: Date.parse('2026-12-08T00:00:00Z') });
  const m = L.monthSummary({ holidays: hol, settings: {}, ym: '2026-11', now: Date.parse('2026-12-08T00:00:00Z') });
  assert.equal(m.scheduledDays, base.scheduledDays); // 1日休んで1日出勤＝同じ
  const r6 = m.rows.find(r => r.date === '2026-11-06'), r7 = m.rows.find(r => r.date === '2026-11-07');
  assert.equal(r6.workday, false); assert.equal(r6.holiday, '振替休日'); assert.equal(r7.workday, true);
  const off = L.monthSummary({ holidays: [hol[0]], settings: {}, ym: '2026-11', now: Date.parse('2026-12-08T00:00:00Z') });
  assert.equal(off.scheduledDays, base.scheduledDays - 1);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
