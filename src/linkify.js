// 文章の中のURLを見つけて、押せるリンクにするための部品。
// Googleカレンダーの説明は、ふつうの文字のときと HTML（<a> や <br>）のときがあるので両方に対応する。
const URL_RE = /(https?:\/\/[^\s<>"'`、。「」『』（）()]+|mailto:[^\s<>"'`、。]+)/g;
const TRAIL = /[.,;:!?。、）)\]]+$/;
const SAFE = /^(https?:|mailto:)/i;

/** ふつうの文字 → [{ text } | { href, text }] */
export function linkifyText(text) {
  const out = [];
  let last = 0;
  String(text || '').replace(URL_RE, (m, _g, idx) => {
    let url = m;
    const trail = (url.match(TRAIL) || [''])[0];
    if (trail) url = url.slice(0, -trail.length);
    if (idx > last) out.push({ text: text.slice(last, idx) });
    out.push({ href: url, text: url });
    last = idx + url.length;
    return m;
  });
  if (last < String(text || '').length) out.push({ text: String(text).slice(last) });
  return out;
}

export const looksLikeHtml = s => /<\/?(a|br|p|div|span|b|i|u|ul|ol|li|strong|em)\b[^>]*>/i.test(String(s || ''));

/** 説明（HTML かもしれない）→ [{ text } | { href, text }]。スクリプトなどは実行されない（DOMParser は読むだけ） */
export function descriptionParts(desc) {
  if (!desc) return [];
  if (!looksLikeHtml(desc)) return linkifyText(desc);
  const doc = new DOMParser().parseFromString(`<div>${desc}</div>`, 'text/html');
  const out = [];
  const pushText = t => { if (t) out.push(...linkifyText(t)); };
  const walk = node => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) pushText(n.nodeValue);
      else if (n.nodeType === 1) {
        const tag = n.tagName.toLowerCase();
        if (tag === 'script' || tag === 'style') continue;
        if (tag === 'br') { out.push({ text: '\n' }); continue; }
        if (tag === 'a') {
          const href = n.getAttribute('href') || '';
          const label = n.textContent || href;
          if (SAFE.test(href)) out.push({ href, text: label });
          else pushText(label);
          continue;
        }
        const block = /^(p|div|li|ul|ol|h\d)$/.test(tag);
        if (block && out.length && !/\n$/.test(out[out.length - 1].text || '')) out.push({ text: '\n' });
        if (tag === 'li') out.push({ text: '・' });
        walk(n);
        if (block) out.push({ text: '\n' });
      }
    }
  };
  walk(doc.body.firstChild);
  // 連続する空行を詰める
  return out.filter((p, i) => !(p.text === '\n' && out[i - 1] && out[i - 1].text === '\n' && out[i - 2] && out[i - 2].text === '\n'));
}

export const firstUrl = s => { const m = String(s || '').match(URL_RE); return m ? m[0].replace(TRAIL, '') : null; };
