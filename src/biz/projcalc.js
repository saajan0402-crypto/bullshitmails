// BullShitProjects の損益計算（アプリの画面と会社サーバーの Claude 連携で同じものを使う）
import { addYm, pad } from './labor.js';

export const STATUS = { lead: '見込み', won: '受注', active: '進行中', done: '完了', lost: '失注' };
export const CONFIRMED = new Set(['won', 'active', 'done']);
export const CATEGORIES = ['自社事業', '広告事業', '制作案件'];

/** 確度：受注・進行中・完了は100%、失注は0%。見込みのときだけ入れた値を使う（見込みから進めたときに古い値が残らないように） */
export function normProb(status, prob) {
  if (CONFIRMED.has(status)) return 100;
  if (status === 'lost') return 0;
  const n = Math.round(Number(prob ?? 50));
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 50;
}

// 月ごとの売上・原価（案件に入れた月の金額 ＋ 細かな原価・売上メモ）
export function projMonths(p) {
  const map = new Map((p.months || []).map(m => [m.ym, { ym: m.ym, revenue: m.revenue || 0, cost: m.cost || 0 }]));
  for (const e of p.entries || []) {
    const ym = e.date.slice(0, 7);
    const m = map.get(ym) || { ym, revenue: 0, cost: 0 };
    if (e.kind === 'revenue') m.revenue += e.amount; else m.cost += e.amount;
    map.set(ym, m);
  }
  return [...map.values()].sort((a, b) => a.ym.localeCompare(b.ym));
}

export const totals = (months, inMonths) => {
  let revenue = 0, cost = 0;
  for (const m of months || []) if (!inMonths || inMonths.has(m.ym)) { revenue += m.revenue || 0; cost += m.cost || 0; }
  return { revenue, cost, profit: revenue - cost };
};

export const fyOf = (ym, start) => { const [y, m] = ym.split('-').map(Number); return m >= start ? y : y - 1; };
export const fyMonths = (fy, start) => Array.from({ length: 12 }, (_, i) => addYm(`${fy}-${pad(start)}`, i));

/** 月別の集計：確定（受注・進行中・完了）と見込み（確度で加重）。失注は数えない */
export function monthlyRows(list, months) {
  return months.map(ym => {
    const r = { ym, confRev: 0, confCost: 0, leadRev: 0, leadCost: 0, wRev: 0, wProfit: 0 };
    for (const p of list) {
      if (p.status === 'lost') continue;
      const m = (p.mm || projMonths(p)).find(x => x.ym === ym);
      if (!m) continue;
      if (CONFIRMED.has(p.status)) { r.confRev += m.revenue; r.confCost += m.cost; }
      else { r.leadRev += m.revenue; r.leadCost += m.cost; r.wRev += m.revenue * p.probability / 100; r.wProfit += (m.revenue - m.cost) * p.probability / 100; }
    }
    r.confProfit = r.confRev - r.confCost;
    return r;
  });
}
