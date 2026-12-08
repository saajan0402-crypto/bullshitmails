'use strict';
// これまでの勤怠表（Excel：月ごとのシートに 日付・出勤・退勤・休憩・備考）を読む
const fs = require('fs');
const { readXlsx } = require('./xlsx-lite');

const pad = n => String(n).padStart(2, '0');
// Excel のシリアル値（1899-12-30 起点）→ YYYY-MM-DD
function serialDate(v) {
  if (typeof v !== 'number' || v < 20000 || v > 80000) return null;
  const d = new Date(Math.round((Math.floor(v) - 25569) * 86400000));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
// 時刻（1日の割合。24時を超えると 1 以上）→ 分
const serialMin = v => (typeof v === 'number' && v >= 0 && v < 3 ? Math.round(v * 1440) : null);

const HEAD = { date: /日付|日にち/, in: /出勤|開始/, out: /退勤|終了/, brk: /休憩/, note: /備考|メモ|区分/ };

function readKintaiFile(input) {
  const buf = typeof input === 'string' ? fs.readFileSync(input) : input.base64 ? Buffer.from(input.base64, 'base64') : fs.readFileSync(input.path);
  if (buf.length > 20 * 1024 * 1024) throw new Error('ファイルが大きすぎます（20MBまで）');
  const sheets = readXlsx(buf);
  const rows = [];
  const used = [];
  for (const sh of sheets) {
    let cols = null;
    for (const r of sh.rows) {
      if (!r) continue;
      if (!cols) {
        const c = {};
        r.forEach((v, i) => { if (typeof v !== 'string') return; for (const [k, re] of Object.entries(HEAD)) if (c[k] == null && re.test(v)) c[k] = i; });
        if (c.date != null && c.in != null && c.out != null) cols = c;
        continue;
      }
      const date = serialDate(r[cols.date]);
      if (!date) continue;
      const note = cols.note != null && typeof r[cols.note] === 'string' ? r[cols.note].replace(/[\s　]+/g, ' ').trim() : '';
      rows.push({ date, inMin: serialMin(r[cols.in]), outMin: serialMin(r[cols.out]), breakMin: cols.brk != null ? serialMin(r[cols.brk]) : null, note, sheet: sh.name.trim() });
    }
    if (cols) used.push(sh.name.trim());
  }
  if (!rows.length) throw new Error('勤怠の行が見つかりませんでした（「日付」「出勤」「退勤」の見出しがあるシートを読みます）');
  // 同じ日付が2つのシートにあるとき（翌月シートの1行目など）は、時刻が入っている方を使う
  const byDate = new Map();
  for (const r of rows) {
    const cur = byDate.get(r.date);
    const filled = x => (x.inMin != null ? 2 : 0) + (x.note ? 1 : 0);
    if (!cur || filled(r) > filled(cur)) byDate.set(r.date, r);
  }
  return { sheets: used, rows: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)) };
}

module.exports = { readKintaiFile };
