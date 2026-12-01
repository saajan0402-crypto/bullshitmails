// カレンダー用の日付ユーティリティ（すべて端末のローカル時刻で扱う）
export const DOW = ['日', '月', '火', '水', '木', '金', '土'];

export const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const addMinutes = (d, n) => new Date(new Date(d).getTime() + n * 60000);
export const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
export const startOfWeek = (d, weekStart = 0) => { const x = startOfDay(d); return addDays(x, -((x.getDay() - weekStart + 7) % 7)); };
export const startOfMonth = d => { const x = startOfDay(d); x.setDate(1); return x; };
const p2 = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const hm = d => `${p2(d.getHours())}:${p2(d.getMinutes())}`;

/** 端末のタイムゾーン付き ISO 文字列（例 2026-12-01T10:00:00+09:00） */
export function toLocalISO(d) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${ymd(d)}T${hm(d)}:00${sign}${p2(Math.floor(Math.abs(off) / 60))}:${p2(Math.abs(off) % 60)}`;
}

export const parseDate = s => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00') : new Date(s));

export function viewRange(view, anchor, weekStart) {
  if (view === 'day') { const s = startOfDay(anchor); return [s, addDays(s, 1)]; }
  if (view === 'month') { const s = startOfWeek(startOfMonth(anchor), weekStart); return [s, addDays(s, 42)]; }
  if (view === '3day') { const s = startOfDay(anchor); return [s, addDays(s, 3)]; }
  const s = startOfWeek(anchor, weekStart); return [s, addDays(s, 7)];
}

export function rangeTitle(view, anchor, weekStart) {
  const [s, e] = viewRange(view, anchor, weekStart);
  if (view === 'day') return `${anchor.getFullYear()}年${anchor.getMonth() + 1}月${anchor.getDate()}日（${DOW[anchor.getDay()]}）`;
  if (view === 'month') return `${anchor.getFullYear()}年${anchor.getMonth() + 1}月`;
  const last = addDays(e, -1);
  return s.getMonth() === last.getMonth()
    ? `${s.getFullYear()}年${s.getMonth() + 1}月 ${s.getDate()}〜${last.getDate()}日`
    : `${s.getFullYear()}年${s.getMonth() + 1}月${s.getDate()}日〜${last.getMonth() + 1}月${last.getDate()}日`;
}

/** 文字色：背景色の明るさで白／黒を選ぶ */
export function textOn(hex) {
  const h = String(hex || '#1C7ED6').replace('#', '');
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return L > 0.36 ? '#16181B' : '#FFFFFF';
}

/** その日の時間指定の予定を、重なりを考慮して横に並べる */
export function layoutDay(events, day) {
  const s0 = startOfDay(day), e0 = addDays(s0, 1);
  const items = events
    .filter(ev => !ev.allDay && parseDate(ev.end) > s0 && parseDate(ev.start) < e0)
    .map(ev => {
      const s = Math.max(parseDate(ev.start), s0), e = Math.min(parseDate(ev.end), e0);
      return { ev, top: (s - s0) / 60000, bottom: Math.max((e - s0) / 60000, (s - s0) / 60000 + 15) };
    })
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  const out = [];
  let cluster = [], clusterEnd = -1;
  const flush = () => {
    const cols = [];
    for (const it of cluster) {
      let c = cols.findIndex(end => end <= it.top);
      if (c < 0) { c = cols.length; cols.push(0); }
      cols[c] = it.bottom; it.col = c;
    }
    cluster.forEach(it => { it.cols = cols.length; out.push(it); });
    cluster = []; clusterEnd = -1;
  };
  for (const it of items) {
    if (cluster.length && it.top >= clusterEnd) flush();
    cluster.push(it); clusterEnd = Math.max(clusterEnd, it.bottom);
  }
  if (cluster.length) flush();
  return out;
}

export function allDayOn(events, day) {
  const s0 = startOfDay(day), e0 = addDays(s0, 1);
  return events.filter(ev => ev.allDay && parseDate(ev.end) > s0 && parseDate(ev.start) < e0);
}

export function eventsOnDay(events, day) {
  const s0 = startOfDay(day), e0 = addDays(s0, 1);
  return events.filter(ev => parseDate(ev.end) > s0 && parseDate(ev.start) < e0)
    .sort((a, b) => (b.allDay - a.allDay) || parseDate(a.start) - parseDate(b.start));
}

/** Google カレンダーの予定の色（colorId → 色・名前） */
export const EVENT_COLORS = {
  '1': ['#7986CB', 'ラベンダー'], '2': ['#33B679', 'セージ'], '3': ['#8E24AA', 'ブドウ'], '4': ['#E67C73', 'フラミンゴ'],
  '5': ['#F6BF26', 'バナナ'], '6': ['#F4511E', 'ミカン'], '7': ['#039BE5', 'ピーコック'], '8': ['#616161', 'グラファイト'],
  '9': ['#3F51B5', 'ブルーベリー'], '10': ['#0B8043', 'バジル'], '11': ['#D50000', 'トマト']
};
export const COLOR_ORDER = ['11', '4', '6', '5', '2', '10', '7', '9', '1', '3', '8'];
