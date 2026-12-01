'use strict';
// 一覧のプレビュー用に、本文の先頭だけを取り出してデコードする

/** bodyStructure から最初の text/plain（なければ text/html）を探す */
function findTextPart(node) {
  let plain = null, html = null;
  (function walk(n) {
    if (!n || plain) return;
    const type = String(n.type || '').toLowerCase();
    const isAttachment = n.disposition && String(n.disposition).toLowerCase() === 'attachment';
    if (!isAttachment && type === 'text/plain' && !plain) plain = n;
    else if (!isAttachment && type === 'text/html' && !html) html = n;
    (n.childNodes || []).forEach(walk);
  })(node);
  const p = plain || html;
  if (!p) return null;
  return {
    part: p.part || '1',
    isHtml: !plain,
    encoding: String(p.encoding || '7bit').toLowerCase(),
    charset: (p.parameters && p.parameters.charset) || 'utf-8'
  };
}

function hasAttachments(node) {
  let found = false;
  (function walk(n) {
    if (!n || found) return;
    const disp = String(n.disposition || '').toLowerCase();
    if (disp === 'attachment') found = true;
    (n.childNodes || []).forEach(walk);
  })(node);
  return found;
}

function stripHtml(html) {
  return String(html)
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function decodeCharset(buf, charset) {
  const cs = String(charset || 'utf-8').toLowerCase().replace(/^["']|["']$/g, '');
  try {
    if (/^iso-?2022-?jp/.test(cs)) {
      const ej = require('encoding-japanese');
      return ej.codeToString(ej.convert(Array.from(buf), { to: 'UNICODE', from: 'JIS' }));
    }
    const iconv = require('iconv-lite');
    const map = { 'shift_jis': 'cp932', 'shift-jis': 'cp932', 'sjis': 'cp932', 'x-sjis': 'cp932', 'windows-31j': 'cp932' };
    const enc = map[cs] || cs;
    if (iconv.encodingExists(enc)) return iconv.decode(buf, enc);
  } catch (e) { /* fallthrough */ }
  return buf.toString('utf8');
}

function decodePart(buf, info) {
  if (!buf) return '';
  let data = buf;
  try {
    if (info.encoding === 'base64') {
      let s = buf.toString('ascii').replace(/[^A-Za-z0-9+/=]/g, '');
      s = s.slice(0, s.length - (s.length % 4));
      data = Buffer.from(s, 'base64');
    } else if (info.encoding === 'quoted-printable') {
      let s = buf.toString('binary').replace(/=[0-9A-Fa-f]?$/, '');
      data = require('libqp').decode(s);
    }
  } catch (e) { data = buf; }
  let text = decodeCharset(data, info.charset);
  if (info.isHtml) text = stripHtml(text);
  return text.replace(/�+$/g, '');
}

function makePreview(text) {
  return String(text || '')
    .split('\n')
    .filter(l => !/^\s*>/.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

module.exports = { decodeCharset, findTextPart, decodePart, makePreview, hasAttachments, stripHtml };
