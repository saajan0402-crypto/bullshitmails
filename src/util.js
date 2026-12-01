export const COLORS = ['#D9480F', '#1C7ED6', '#2B8A3E', '#7048E8', '#C2255C', '#E67700', '#0C8599', '#495057'];
export const FOLDER_COLORS = ['#1C7ED6', '#E67700', '#7048E8', '#2B8A3E', '#C2255C', '#0C8599', '#868E96'];

export function folderColor(name) {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return FOLDER_COLORS[h % FOLDER_COLORS.length];
}

const SPECIAL_LABELS = {
  '\\Inbox': '受信トレイ',
  '\\Flagged': 'スター付き',
  '\\Sent': '送信済み',
  '\\Drafts': '下書き',
  '\\Junk': '迷惑メール',
  '\\Trash': 'ゴミ箱',
  '\\Archive': 'アーカイブ',
  '\\All': 'すべてのメール'
};
export const SPECIAL_ORDER = ['\\Flagged', '\\Sent', '\\Drafts', '\\Archive', '\\Junk', '\\Trash'];

export function mailboxLabel(mb) {
  if (!mb) return '';
  if (mb.path === 'INBOX') return '受信トレイ';
  if (mb.specialUse && SPECIAL_LABELS[mb.specialUse]) return SPECIAL_LABELS[mb.specialUse];
  return mb.path.replace(/^INBOX[./]/, '');
}

export function folderDisplay(path) {
  if (path === 'INBOX') return '受信トレイ';
  return String(path).replace(/^INBOX[./]/, '');
}

export function formatTime(iso) {
  const d = new Date(iso);
  const now = new Date();
  const diff = (now - d) / 1000;
  if (diff < 90) return 'たった今';
  if (diff < 3600) return `${Math.floor(diff / 60)}分前`;
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return '昨日';
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}/${d.getDate()}`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

export function formatFull(iso) {
  const d = new Date(iso);
  return d.toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

export function sinceText(iso) {
  if (!iso) return '';
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 1000));
  if (s < 60) return `${s}秒前`;
  if (s < 3600) return `${Math.floor(s / 60)}分前`;
  return `${Math.floor(s / 3600)}時間前`;
}

export function initial(m) {
  const n = (m && (m.name || m.address)) || '?';
  return n.trim().charAt(0).toUpperCase();
}

export function fmtSize(n) {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

export function fmtAddr(a) {
  if (!a) return '';
  return a.name ? `${a.name} <${a.address}>` : a.address;
}

export const msgKey = m => `${m.accountId}|${m.mailbox}|${m.uid}`;

export function stripRe(subject) {
  return String(subject || '').replace(/^\s*((re|fw|fwd|返信|転送)\s*[:：]\s*)+/i, '').trim();
}
