'use strict';
// 画面のスクリーンショットを撮って確認する（BSM_SMOKE=1 のときだけ読み込まれる）
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  fs.mkdirSync(out, { recursive: true });
  win.setSize(1440, 900);
  const shot = async name => { const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${name}.png`, img.toPNG()); };
  const js = code => win.webContents.executeJavaScript(code);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) console.log('[renderer]', msg); });
  await sleep(4500);
  await shot('1-inbox');
  await js(`(document.querySelectorAll('.item')[0]||{click(){}}).click()`);
  await sleep(1800);
  await shot('2-reading');
  await js(`[...document.querySelectorAll('.item')].find(e=>e.textContent.includes('請求'))?.click()`);
  await sleep(1500);
  await shot('3-html');
  await js(`document.querySelector('.btn-sticker')?.click()`);
  await sleep(1500);
  await shot('4-rule');
  await js(`document.querySelector('.overlay')?.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))`);
  await sleep(300);
  await js(`document.querySelector('.icon-btn[aria-label="設定"]').click()`);
  await sleep(800);
  await shot('5-settings');
  app.exit(0);
};
