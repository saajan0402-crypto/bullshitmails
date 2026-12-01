'use strict';
// スマホ：横スワイプでアーカイブ（短いスワイプは元に戻る・縦の動きはスクロールのまま）
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/smoke.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 80000);
  const val = code => win.webContents.executeJavaScript(code);
  const shot = async name => { const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${name}.png`, img.toPNG()); };
  // 指の動きを再現：start → steps 回に分けて (dx, dy) 動かす → hold なら離さない
  const drag = (text, dx, dy, hold) => val(`(async () => {
    const row = [...document.querySelectorAll('.m-row')].find(r => r.textContent.includes(${JSON.stringify(text)}));
    if (!row) return 'no row';
    const r = row.getBoundingClientRect(); const x0 = r.left + 120, y0 = r.top + 30;
    const ev = (t, x, y) => row.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0 }));
    ev('pointerdown', x0, y0);
    for (let i = 1; i <= 10; i++) { ev('pointermove', x0 + ${dx} * i / 10, y0 + ${dy} * i / 10); await new Promise(r => setTimeout(r, 16)); }
    if (!${!!hold}) { ev('pointerup', x0 + ${dx}, y0 + ${dy}); row.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
    return 'ok';
  })()`);
  const count = () => val(`document.querySelectorAll('.m-row').length`);
  const subjects = () => val(`[...document.querySelectorAll('.m-row-subj-text')].map(e => e.textContent).join(' | ')`);
  const has = t => val(`[...document.querySelectorAll('.m-row')].some(r => r.textContent.includes(${JSON.stringify(t)}))`);
  try {
    win.setContentSize(412, 915);
    await sleep(4500);
    const n0 = await count();
    log('rows: ' + n0); log('S0 ' + await subjects());
    // 1) 短いスワイプは戻るだけ（開かない・アーカイブしない）
    await drag('来週の打ち合わせ', -60, 2);
    await sleep(500);
    log('short swipe: still there=' + await has('来週の打ち合わせ') + ' reader opened=' + await val(`!!document.querySelector('.m-reader')`) + ' rows=' + await count());
    // 2) 途中の見た目（離さずに）
    await drag('来週の打ち合わせ', -200, 3, true);
    await sleep(200);
    await shot('sw1-dragging');
    await val(`(() => { const row = [...document.querySelectorAll('.m-row')].find(r => r.textContent.includes('来週の打ち合わせ')); row.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 7, pointerType: 'touch' })); })()`);
    await sleep(400);
    log('after cancel: transform reset=' + await val(`[...document.querySelectorAll('.m-row')].find(r => r.textContent.includes('来週の打ち合わせ')).style.transform || 'none'`));
    // 3) 長いスワイプ（左）→ アーカイブ
    await drag('来週の打ち合わせ', -260, 4);
    await sleep(1500);
    log('left swipe archived: gone=' + !(await has('来週の打ち合わせ')) + ' rows=' + await count() + ' toast=' + await val(`(document.querySelector('.toast') || {}).textContent || ''`));
    log('S1 ' + await subjects());
    // 4) 右向きでもアーカイブ
    await drag('請求', 260, 4);
    await sleep(1500);
    log('right swipe archived: gone=' + !(await has('請求')) + ' rows=' + await count());
    log('S2 ' + await subjects());
    // 5) 縦の動きはスワイプにならない
    const before = await count();
    await drag('ワンタイム', 8, 120);
    await sleep(800);
    log('vertical move: rows unchanged=' + (before === await count()));
    log('S3 ' + await subjects());
    await shot('sw2-after');
    // サーバー側：アーカイブフォルダに入ったか
    log('archive folder has it: ' + await val(`window.bsm.list('a1', 'Archive', { fresh: true }).then(l => l.some(m => m.subject.includes('来週の打ち合わせ'))).catch(e => 'err ' + e.message)`));
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
