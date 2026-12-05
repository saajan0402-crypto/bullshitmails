// 会社用サーバー（BullShitTimecards / BullShitProjects）との通信と、接続状態の共有
import { useEffect, useSyncExternalStore } from 'react';

const bridge = () => window.bsm.biz;

export async function biz(method, path, body) {
  const r = await bridge().request(method, path, body ?? null);
  if (r.status >= 200 && r.status < 300) return r.data;
  if (r.status === 401) setState({ lost: true });
  const e = new Error((r.data && r.data.error) || `エラーが起きました（HTTP ${r.status}）`);
  e.status = r.status; e.data = r.data;
  throw e;
}

// ---------- 接続状態（メール・Todo を切り替えても保つ） ----------
let state = { loading: true, status: null, me: null, error: null, lost: false };
const subs = new Set();
function setState(patch) { state = { ...state, ...patch }; subs.forEach(f => f()); }
let started = false;

export async function refreshSession() {
  try {
    const status = await bridge().status();
    if (!status.connected) { setState({ loading: false, status, me: null, error: null, lost: false }); return; }
    const me = await biz('GET', '/api/me');
    setState({ loading: false, status, me, error: null, lost: false });
  } catch (e) {
    setState({ loading: false, error: e.message, lost: e.status === 401 || e.status === 403 });
  }
}
export function setMe(me) { setState({ me }); }

export function useBizSession() {
  const s = useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f); }, () => state);
  useEffect(() => { if (!started) { started = true; refreshSession(); } }, []);
  return s;
}

// ---------- 表示用 ----------
export const yen = n => (n < 0 ? '−' : '') + '¥' + Math.abs(Math.round(n || 0)).toLocaleString('ja-JP');
export const man = n => { const v = Math.round((n || 0) / 1000) / 10; return `${v.toLocaleString('ja-JP')}万`; };
export const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '—');
export const DOW = ['日', '月', '火', '水', '木', '金', '土'];

export function downloadCsv(name, rows) {
  const esc = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const text = '﻿' + rows.map(r => r.map(esc).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
