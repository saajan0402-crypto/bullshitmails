'use strict';
// 画面のスクリーンショットを撮って確認する（BSM_SMOKE=1 のときだけ読み込まれる）
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));

module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/smoke.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 45000);
  try {
    win.setSize(1440, 900);
    const shot = async name => { log('shot ' + name); const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${name}.png`, img.toPNG()); };
    const js = code => { log('js ' + code.slice(0, 50).replace(/\s+/g, ' ')); return win.webContents.executeJavaScript(code); };
    await sleep(4500);
    await shot('1-inbox');

    // 仕切りをドラッグして一覧の幅を広げる
    await js(`(() => {
      const s = document.querySelectorAll('.splitter')[1]; const r = s.getBoundingClientRect();
      const o = { bubbles: true, clientX: r.left + 8, clientY: 300, pointerId: 1 };
      s.dispatchEvent(new PointerEvent('pointerdown', o));
      s.dispatchEvent(new PointerEvent('pointermove', Object.assign({}, o, { clientX: r.left + 128 })));
      s.dispatchEvent(new PointerEvent('pointerup', Object.assign({}, o, { clientX: r.left + 128 })));
      return true; })()`);
    await sleep(400);
    log('list width after drag: ' + await js(`document.querySelector('.list').getBoundingClientRect().width`));

    await js(`(() => { const t = [...document.querySelectorAll('.tab')].find(t => t.textContent.includes('Gmail')); if (t) t.click(); return true; })()`);
    await sleep(2500);
    await shot('2-tree');

    await js(`(() => { document.querySelectorAll('.tab')[0].click(); return true; })()`);
    await sleep(1500);
    await js(`(() => { const i = document.querySelectorAll('.item')[1]; if (i) i.click(); return true; })()`);
    await sleep(1800);
    await shot('3-reading');
  } catch (e) {
    log('error ' + (e && e.stack || e));
  }
  clearTimeout(guard);
  app.exit(0);
};
