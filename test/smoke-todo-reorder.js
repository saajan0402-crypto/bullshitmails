'use strict';
// スマホ：Todo のリストを見出しの長押し → 上下に動かして並べ替え。すぐ動かした場合はスクロール扱い
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/smoke.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 80000);
  const val = code => win.webContents.executeJavaScript(code);
  const shot = async name => { const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${name}.png`, img.toPNG()); };
  const order = () => val(`[...document.querySelectorAll('.td .group-name')].map(e => e.textContent).join(',')`);
  // 見出しを押す → wait ミリ秒待つ → dy だけ動かす → 離す
  const press = (index, wait, dy, holdShot) => val(`(async () => {
    const heads = [...document.querySelectorAll('.td .group-head')];
    const h = heads[${index}]; const r = h.getBoundingClientRect(); const x = r.left + 60, y = r.top + 15;
    const ev = (t, el, yy) => (el || window).dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 9, pointerType: 'touch', isPrimary: true, button: 0, clientX: x, clientY: yy }));
    ev('pointerdown', h, y);
    await new Promise(r => setTimeout(r, ${wait}));
    for (let i = 1; i <= 15; i++) { ev('pointermove', null, y + ${dy} * i / 15); await new Promise(r => setTimeout(r, 20)); }
    ${holdShot ? "window.__hold = () => ev('pointerup', null, y + " + dy + "); return 'held';" : "ev('pointerup', null, y + " + dy + "); return 'ok';"}
  })()`);
  try {
    win.setContentSize(412, 915);
    await sleep(3500);
    await val(`[...document.querySelectorAll('.m-nav button')].find(b => b.textContent.includes('Todo')).click()`);
    await sleep(2500);
    log('before: ' + await order());
    // すぐ動かした（長押しではない）→ 並べ替えにならない
    await press(0, 50, 300);
    await sleep(800);
    log('quick move (scroll): ' + await order());
    // 長押ししてから下へ
    const groupsH = await val(`[...document.querySelectorAll('.td .group')].slice(0, 2).reduce((n, g) => n + g.getBoundingClientRect().height, 0)`);
    await press(0, 500, groupsH + 20, true);
    await sleep(150);
    await shot('tr1-dragging');
    await val(`window.__hold()`);
    await sleep(1500);
    log('after long-press drag: ' + await order());
    await shot('tr2-after');
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
