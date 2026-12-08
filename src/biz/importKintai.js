// これまでの勤怠表（Excel）の行を、BullShitTimecards の記録に変える
// 行：{ date, inMin, outMin, breakMin, note }（時刻は 0時からの分。24時を超えると 1440 以上）
import { isoAt, isWorkday, pad } from './labor.js';

const OFF = /公休|祝日|振替休日|振休|代休|お盆|夏季休|夏休|年末|年始|休日出勤|休出|休み$|^休日$|^休$/;
const hm = m => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
function leaveOf(note, worked) {
  if (/午前休|午前半休|AM休/.test(note)) return { kind: 'paid', unit: 'am' };
  if (/午後休|午後半休|PM休/.test(note)) return { kind: 'paid', unit: 'pm' };
  if (!worked && /有給|有休|年休/.test(note)) return { kind: 'paid', unit: 'full' };
  if (!worked && /誕生日|特別休暇|慶弔|忌引/.test(note)) return { kind: 'special', unit: 'full' };
  return null;
}

/** rows → { days, leaves, holidays, stats, warnings }。today 以降の行は入れない */
export function buildImport(rows, settings, today) {
  const days = [], leaves = [], holidays = [], warnings = [];
  const stats = { worked: 0, paidFull: 0, paidHalf: 0, special: 0, off: 0, work: 0, empty: 0, missingOut: 0, from: null, to: null };
  for (const r of rows) {
    if (r.date >= today) continue;
    const worked = r.inMin != null;
    const note = r.note || '';
    if (!worked && !note) { if (isWorkday(r.date, settings)) stats.empty++; continue; }
    stats.from = stats.from || r.date; stats.to = r.date;
    if (worked) {
      const inIso = isoAt(r.date, hm(r.inMin));
      let outIso = null;
      if (r.outMin != null) {
        const plus = r.outMin >= 1440 || r.outMin <= r.inMin ? 1 : 0;
        outIso = isoAt(r.date, hm(r.outMin), plus);
      } else { stats.missingOut++; warnings.push(`${r.date}：退勤の時刻がありません`); }
      const breaks = [];
      if (outIso && r.breakMin > 0) {
        // 休憩は合計時間しか分からないので、勤務のまん中に1回分として入れる（5分単位）
        const a = Date.parse(inIso), b = Date.parse(outIso), len = r.breakMin * 60000;
        if (len < b - a) {
          const s = a + Math.round((b - a - len) / 2 / 300000) * 300000;
          breaks.push({ s: new Date(s).toISOString(), e: new Date(s + len).toISOString() });
        } else warnings.push(`${r.date}：休憩が勤務時間より長いので入れませんでした`);
      }
      days.push({ date: r.date, in: inIso, out: outIso, breaks, note: note.slice(0, 200) });
      stats.worked++;
    }
    const lv = leaveOf(note, worked);
    if (lv) {
      leaves.push({ date: r.date, ...lv });
      if (lv.kind === 'special') stats.special++; else if (lv.unit === 'full') stats.paidFull++; else stats.paidHalf++;
    }
    // 休日：会社の所定労働日に「公休・振替休日・代休…」→ その人の休日。会社の休みの日にふつうに働いた → その人の出勤日
    const companyWork = isWorkday(r.date, settings);
    if (OFF.test(note) && companyWork) { holidays.push({ date: r.date, kind: 'off', note: note.slice(0, 40) }); stats.off++; }
    else if (worked && !OFF.test(note) && !companyWork) { holidays.push({ date: r.date, kind: 'work', note: '出勤日' }); stats.work++; }
  }
  return { days, leaves, holidays, stats, warnings };
}
