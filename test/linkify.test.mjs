// 予定の説明のリンク化（ふつうの文字の部分）
import { linkifyText, firstUrl, looksLikeHtml } from '../src/linkify.js';
let fail = 0;
const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fail = 1; };
const links = t => linkifyText(t).filter(p => p.href).map(p => p.href);

ok(links('資料：https://example.com/a?b=1 です').join() === 'https://example.com/a?b=1', 'URLを見つける（後ろの空白で区切る）');
ok(links('議事録（https://notes.example.com/x）参照').join() === 'https://notes.example.com/x', '全角カッコの中でもURLだけ取り出す');
ok(links('see https://example.com/page.').join() === 'https://example.com/page', '文末の「.」はURLに含めない');
ok(links('https://a.example.com、https://b.example.com。').join() === 'https://a.example.com,https://b.example.com', '読点・句点で区切る');
ok(links('連絡は mailto:me@example.com まで').join() === 'mailto:me@example.com', 'mailto: もリンクにする');
ok(links('javascript:alert(1) と ftp://x').length === 0, 'javascript: などはリンクにしない');
ok(linkifyText('a https://x.example b').map(p => p.text).join('') === 'a https://x.example b', '文字は欠けずにそのまま残る');
ok(firstUrl('Zoom https://zoom.example/j/123 です') === 'https://zoom.example/j/123', '場所欄からURLを1つ取り出す');
ok(firstUrl('3F 会議室') === null, 'URLがなければ何もしない');
ok(looksLikeHtml('a<br>b') && !looksLikeHtml('1 < 2 > 0'), 'HTMLかどうかを見分ける');
console.log(fail ? '\nFAILED' : '\nALL PASSED');
process.exit(fail);
