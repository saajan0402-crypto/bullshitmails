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

/** 見込みの月の確度（確定の案件の中で「見込み」にした月）。0〜100、既定 100 */
export const rowProb = m => { const n = Math.round(Number(m.prob ?? 100)); return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 100; };

/**
 * 月ごとの売上・原価（案件に入れた月の金額 ＋ 細かな原価・売上メモ）。
 * revenue / cost は確定・見込みを合わせたそのままの金額。内訳：
 *  confRev / confCost … 確定（受注・進行中・完了の案件の「確定」の月と、メモ）
 *  fcRev / fcCost     … 見込み（見込みの案件の全部と、確定の案件の「見込み」の月）
 *  fcWRev / fcWProfit … 見込みを確度で加重したもの
 */
export function projMonths(p) {
  const lead = p.status === 'lead';
  const map = new Map();
  const at = ym => { if (!map.has(ym)) map.set(ym, { ym, revenue: 0, cost: 0, confRev: 0, confCost: 0, fcRev: 0, fcCost: 0, fcWRev: 0, fcWProfit: 0 }); return map.get(ym); };
  const add = (ym, rev, cost, fc, prob) => {
    const m = at(ym);
    m.revenue += rev; m.cost += cost;
    if (fc) { m.fcRev += rev; m.fcCost += cost; m.fcWRev += rev * prob / 100; m.fcWProfit += (rev - cost) * prob / 100; }
    else { m.confRev += rev; m.confCost += cost; }
  };
  for (const m of p.months || []) add(m.ym, m.revenue || 0, m.cost || 0, lead || !!m.fc, lead ? (p.probability ?? 50) : rowProb(m));
  for (const e of p.entries || []) add(e.date.slice(0, 7), e.kind === 'revenue' ? e.amount : 0, e.kind === 'revenue' ? 0 : e.amount, lead, p.probability ?? 50);
  return [...map.values()].sort((a, b) => a.ym.localeCompare(b.ym));
}

const KEYS = ['revenue', 'cost', 'confRev', 'confCost', 'fcRev', 'fcCost', 'fcWRev', 'fcWProfit'];
export const totals = (months, inMonths) => {
  const t = Object.fromEntries(KEYS.map(k => [k, 0]));
  for (const m of months || []) if (!inMonths || inMonths.has(m.ym)) for (const k of KEYS) t[k] += m[k] || 0;
  t.profit = t.revenue - t.cost; t.confProfit = t.confRev - t.confCost;
  return t;
};

export const fyOf = (ym, start) => { const [y, m] = ym.split('-').map(Number); return m >= start ? y : y - 1; };
export const fyMonths = (fy, start) => Array.from({ length: 12 }, (_, i) => addYm(`${fy}-${pad(start)}`, i));

/** 月別の集計：確定と見込み（確度で加重）。失注は数えない */
export function monthlyRows(list, months) {
  return months.map(ym => {
    const r = { ym, confRev: 0, confCost: 0, leadRev: 0, leadCost: 0, wRev: 0, wProfit: 0 };
    for (const p of list) {
      if (p.status === 'lost') continue;
      const m = (p.mm || projMonths(p)).find(x => x.ym === ym);
      if (!m) continue;
      r.confRev += m.confRev; r.confCost += m.confCost;
      r.leadRev += m.fcRev; r.leadCost += m.fcCost; r.wRev += m.fcWRev; r.wProfit += m.fcWProfit;
    }
    r.confProfit = r.confRev - r.confCost;
    return r;
  });
}
