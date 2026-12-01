'use strict';
// ワンタイムパスワード（認証コード）を件名・本文の冒頭から拾う

const KEYWORDS = /(認証|確認コード|確認番号|ワンタイム|パスコード|パスワード|コード|暗証|セキュリティ|ログイン|サインイン|本人確認|verification|verify|one[- ]?time|passcode|security code|login code|sign[- ]?in|\bcode\b|\bOTP\b|\bPIN\b|2FA|two[- ]factor)/i;

// 3桁+3桁（"482 913" "482-913"）か、4〜8桁の連続数字
const CODE = /(?<![\d¥$￥.,:\/-])(\d{3}[ -]\d{3}|\d{4,8})(?![\d:\/]|[.,]\d|\s?(円|年|月|日|時|分|秒|件|個|名|%|％|yen))/g;

function normalize(s) {
  // 全角数字→半角
  return String(s || '').replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
}

function looksLikeNoise(code, text, index) {
  const digits = code.replace(/\D/g, '');
  if (digits.length === 4 && /^(19|20)\d\d$/.test(digits)) return true; // 年
  if (/^0\d{9,10}$/.test(digits)) return true; // 電話番号
  if (/^(\d)\1+$/.test(digits) && digits.length >= 6) return false; // 000000 などもコードとしてあり得る
  const before = text.slice(Math.max(0, index - 12), index);
  if (/(〒|TEL|tel|電話|No\.|番号:?\s*$|注文|order|#)\s*$/i.test(before) && !KEYWORDS.test(before)) return true;
  return false;
}

function lastKeywordBefore(src, index) {
  const re = new RegExp(KEYWORDS.source, 'gi');
  let pos = -1, m;
  const head = src.slice(0, index);
  while ((m = re.exec(head)) !== null) { pos = m.index; if (m[0].length === 0) re.lastIndex++; }
  return pos;
}

/**
 * @returns {string|null} 見つかったコード（表示用：3桁+3桁はスペース区切り）
 */
function extractOtp(subject, text) {
  const s = normalize(subject);
  const t = normalize(text).slice(0, 1500);
  const all = s + '\n' + t;
  if (!KEYWORDS.test(all)) return null;

  let best = null;
  for (const src of [s, t]) {
    CODE.lastIndex = 0;
    let m;
    while ((m = CODE.exec(src)) !== null) {
      if (looksLikeNoise(m[1], src, m.index)) continue;
      // キーワードとの距離が近いほど優先
      const kwPos = lastKeywordBefore(src, m.index);
      const dist = kwPos >= 0 ? m.index - kwPos : 500 + m.index;
      if (!best || dist < best.dist) best = { code: m[1], dist };
    }
    if (best && best.dist < 200) break;
  }
  if (!best) return null;
  const digits = best.code.replace(/\D/g, '');
  return digits.length === 6 ? digits.slice(0, 3) + ' ' + digits.slice(3) : digits;
}

module.exports = { extractOtp };
