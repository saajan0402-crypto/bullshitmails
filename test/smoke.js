'use strict';
// 画面のスクリーンショットを撮って確認する（BSM_SMOKE=1 のときだけ読み込まれる）
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));

module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/smoke.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 60000);
  try {
    win.setSize(1440, 900);
    const shot = async name => { log('shot ' + name); const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${name}.png`, img.toPNG()); };
    const js = code => win.webContents.executeJavaScript(`(() => { ${code}; return true; })()`);
    const val = code => win.webContents.executeJavaScript(code);
    await sleep(4500);
    await shot('1-inbox');

    // 仕切りをドラッグ
    await js(`const s = document.querySelectorAll('.splitter')[1]; const r = s.getBoundingClientRect();
      const o = { bubbles: true, clientX: r.left + 8, clientY: 300, pointerId: 1 };
      s.dispatchEvent(new PointerEvent('pointerdown', o));
      s.dispatchEvent(new PointerEvent('pointermove', Object.assign({}, o, { clientX: r.left + 80 })));
      s.dispatchEvent(new PointerEvent('pointerup', Object.assign({}, o, { clientX: r.left + 80 })))`);
    await sleep(300);
    log('list width: ' + await val(`document.querySelector('.list').getBoundingClientRect().width`));

    // Gmail タブでツリー表示、フォルダを右クリック
    await js(`[...document.querySelectorAll('.tab')].find(t => t.textContent.includes('Gmail')).click()`);
    await sleep(2500);
    await js(`const row = [...document.querySelectorAll('.tree-row')].find(r => r.textContent.includes('A社'));
      const b = row.getBoundingClientRect();
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 60, clientY: b.top + 18 }))`);
    await sleep(500);
    await shot('2-folder-menu');
    await js(`[...document.querySelectorAll('.ctx button')].find(b => b.textContent.includes('削除')).click()`);
    await sleep(500);
    await shot('3-folder-dialog');
    await js(`[...document.querySelectorAll('.dialog button')].find(b => b.textContent === 'キャンセル').click()`);
    await sleep(300);

    // タブを右クリック
    await js(`const t = document.querySelectorAll('.tab')[0]; const b = t.getBoundingClientRect();
      t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 20, clientY: b.bottom + 4 }))`);
    await sleep(400);
    await shot('4-tab-menu');
    await js(`[...document.querySelectorAll('.ctx button')].find(b => b.textContent.includes('既読')).click()`);
    await sleep(1500);
    await shot('5-after-read');

    // 本文読み込み中のブルドッグ（BSM_SLOW で遅延させる）
    await js(`document.querySelectorAll('.tab')[0].click()`);
    await sleep(1200);
    await js(`document.querySelectorAll('.item')[1].click()`);
    await sleep(900);
    log('loader in DOM: ' + await val(`JSON.stringify(document.querySelector('.reader-loading').getBoundingClientRect()) + getComputedStyle(document.querySelector('.bulldog')).display + document.querySelector('.reader-loading').innerText`) + ' / detail text: ' + await val(`(document.querySelector('.reader')||{}).innerText.slice(0,80)`));
    await shot('6-loading');
    await sleep(Number(process.env.BSM_SLOW || 0) + 800);
    await shot('7-reading');
  } catch (e) {
    log('error ' + (e && e.stack || e));
  }
  clearTimeout(guard);
  app.exit(0);
};
