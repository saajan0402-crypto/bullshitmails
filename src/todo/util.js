/* ---------------- 案件カラーパレット ------------------------------
 * 自由なHEX入力は許していません。どの色を選んでも文字が読める組み合わせ
 * だけを用意しておくほうが、結果的に色分けが機能します。
 * ---------------------------------------------------------------- */
export const PALETTE = [
  { id: "clay", name: "クレイ", accent: "#B0553B" },
  { id: "amber", name: "アンバー", accent: "#A17518" },
  { id: "olive", name: "オリーブ", accent: "#67762C" },
  { id: "forest", name: "フォレスト", accent: "#2E6B4C" },
  { id: "teal", name: "ティール", accent: "#20746C" },
  { id: "petrol", name: "ペトロール", accent: "#286084" },
  { id: "indigo", name: "インディゴ", accent: "#4A4F9E" },
  { id: "plum", name: "プラム", accent: "#764285" },
  { id: "rose", name: "ローズ", accent: "#A03D5C" },
  { id: "slate", name: "スレート", accent: "#57646F" },
];

export const accentOf = (id) => (PALETTE.find((p) => p.id === id) || PALETTE[9]).accent;

export const tint = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

export const projectVars = (colorId) => {
  const a = accentOf(colorId);
  return { "--a": a, "--a-bg": tint(a, 0.08), "--a-line": tint(a, 0.28) };
};

/* ---------------- 日付 -------------------------------------------- */
export const iso = (d) => {
  const x = new Date(d);
  const p = (n) => String(n).padStart(2, "0");
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
};
export const today = () => iso(new Date());
export const addDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return iso(d);
};
export const fmtShort = (s) => (s ? `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}` : "");
export const fmtLong = (s) => {
  const d = new Date(s + "T00:00:00");
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日(${"日月火水木金土"[d.getDay()]})`;
};
export const monthOf = (s) => (s ? s.slice(0, 7) : "");
export const fmtMonth = (m) => `${m.slice(0, 4)}年${Number(m.slice(5, 7))}月`;

export const uid = () =>
  crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "").slice(0, 20) : Math.random().toString(36).slice(2, 14);

export const SCOPE_LABEL = { private: "プライベート", business: "ビジネス" };

/* ---------------- 並び順（小数インデックス） -----------------------
 * 1行動かしたときに更新するのはその1行だけ。連番の振り直しをしないので、
 * 他端末が同時に並べ替えても互いを潰しません。
 * ---------------------------------------------------------------- */
export function orderBetween(prev, next) {
  if (prev == null && next == null) return 1;
  if (prev == null) return next - 1;
  if (next == null) return prev + 1;
  return (prev + next) / 2;
}

/** 並べ替え後の「動かした1件」の新しい sort_order を返す */
export function moveOrder(list, from, to) {
  const arr = list.slice();
  const [moved] = arr.splice(from, 1);
  arr.splice(to, 0, moved);
  const prev = to > 0 ? arr[to - 1].sortOrder : null;
  const next = to < arr.length - 1 ? arr[to + 1].sortOrder : null;
  let value = orderBetween(prev, next);
  // 小数が潰れきったときだけ整数に振り直す（実用上ほぼ起きない）
  if (prev != null && next != null && Math.abs(next - prev) < 1e-9) {
    return { id: moved.id, sortOrder: null, rebalance: arr.map((x, i) => ({ id: x.id, sortOrder: i + 1 })) };
  }
  return { id: moved.id, sortOrder: value, rebalance: null };
}

export const bySortOrder = (a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1);

/* ---------------- 画像の場所 ----------------------------------------
 * メモの画像は Webアプリ版と同じく "/img/xxxx" の相対パスで保存している。
 * アプリでは接続先のURLを前につけて表示する。
 * ---------------------------------------------------------------- */
let BASE = "";
export const setTodoBase = (b) => { BASE = b || ""; };
export const imgSrc = (src) => (src && src.startsWith("/") ? BASE + src : src);
