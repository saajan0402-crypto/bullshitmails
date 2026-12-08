'use strict';
// 小さな .xlsx 読み取り（外部ライブラリなし。Node の zlib だけ。PC・スマホの両方で動く）
// セルの「値」だけを読む（書式・数式は見ない）。日付・時刻は Excel のシリアル値（数値）のまま返す。

const zlib = require('zlib');

function unzip(buf) {
  // 末尾の「中央ディレクトリの終わり」を探す
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Excel ファイル（.xlsx）ではないようです');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(local + 26), lExtraLen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lNameLen + lExtraLen;
    const data = buf.slice(start, start + csize);
    files[name] = () => (method === 0 ? data : zlib.inflateRawSync(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
const textOf = xml => { let out = ''; xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').replace(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, (_, t) => { out += unesc(t); }); return out; };
const colIndex = ref => { const m = /^([A-Z]+)/.exec(ref); let n = 0; for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

/** シートごとの行（セルの値の配列）を返す：[{ name, rows: [[v, v, ...], ...] }] */
function readXlsx(buf) {
  const files = unzip(buf);
  const get = name => { const f = files[name]; return f ? f().toString('utf8') : null; };
  const shared = [];
  const ss = get('xl/sharedStrings.xml');
  if (ss) ss.replace(/<si>([\s\S]*?)<\/si>/g, (_, si) => { shared.push(textOf(si)); });
  const wb = get('xl/workbook.xml') || '';
  const rels = get('xl/_rels/workbook.xml.rels') || '';
  const relMap = {};
  rels.replace(/<Relationship\b([^>]*)\/?>/g, (_, a) => {
    const id = /Id="([^"]+)"/.exec(a), target = /Target="([^"]+)"/.exec(a);
    if (id && target) relMap[id[1]] = target[1].replace(/^\/?xl\//, '').replace(/^\//, '');
  });
  const sheets = [];
  wb.replace(/<sheet\b([^>]*)\/?>/g, (_, a) => {
    const name = /name="([^"]*)"/.exec(a), rid = /r:id="([^"]+)"/.exec(a), state = /state="([^"]+)"/.exec(a);
    if (name && rid && relMap[rid[1]]) sheets.push({ name: unesc(name[1]), path: 'xl/' + relMap[rid[1]], hidden: !!(state && state[1] !== 'visible') });
  });
  return sheets.map(sh => {
    const xml = get(sh.path) || '';
    const rows = [];
    xml.replace(/<row\b[^>]*>([\s\S]*?)<\/row>/g, (_, rx) => {
      const row = [];
      rx.replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (__, attrs, inner = '') => {
        const r = /r="([A-Z]+\d+)"/.exec(attrs);
        const t = (/t="([^"]+)"/.exec(attrs) || [])[1];
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
        let val = null;
        if (t === 's') val = v ? shared[+v[1]] : null;
        else if (t === 'inlineStr') val = textOf(inner);
        else if (t === 'str' || t === 'e') val = v ? unesc(v[1]) : null;
        else if (t === 'b') val = v ? v[1] === '1' : null;
        else val = v ? Number(v[1]) : null;
        row[r ? colIndex(r[1]) : row.length] = val;
      });
      rows.push(row);
    });
    return { name: sh.name, hidden: sh.hidden, rows };
  });
}

module.exports = { readXlsx };
