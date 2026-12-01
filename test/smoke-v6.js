'use strict';
// v0.6 の確認：ヘッダー1行・画面ごとのテーマ・予定の色・手帳ローダー
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/smoke.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 70000);
  try {
    win.setSize(1440, 900);
    const shot = async name => { log('shot ' + name); const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${name}.png`, img.toPNG()); };
    const js = code => win.webContents.executeJavaScript(`(() => { ${code}; return true; })()`);
    const val = code => win.webContents.executeJavaScript(code);
    await sleep(4000);
    log('mail header height: ' + await val(`Math.round(document.querySelector('.topbar').getBoundingClientRect().height)`));
    await js(`document.querySelector('.theme-switch button[aria-label="ナイトモード"]').click()`);
    await sleep(600);
    await shot('v1-mail-dark');
    await js(`document.querySelector('.mode-switch button[aria-label="カレンダー"]').click()`);
    await sleep(6000);
    log('calendar theme: ' + await val(`document.documentElement.dataset.theme`) + ' / logo: ' + await val(`document.querySelector('.logo-word').textContent`));
    await js(`const ev = [...document.querySelectorAll('.cal-ev')].find(e => e.textContent.includes('打ち合わせ（A社）')); const r = ev.getBoundingClientRect();
      ev.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 20 }))`);
    await sleep(500);
    await shot('v2-color-menu');
    await js(`document.querySelector('.color-menu .ev-swatch[aria-label="トマト"]').click()`);
    await sleep(1200);
    log('color after: ' + await val(`[...document.querySelectorAll('.cal-ev')].find(e => e.textContent.includes('打ち合わせ（A社）')).style.background`));
    await js(`const ev = [...document.querySelectorAll('.cal-ev')].find(e => e.textContent.includes('デザインレビュー')); ev.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 1, clientY: 1 }))`);
    await sleep(150);
    await js(`window.dispatchEvent(new PointerEvent('pointerup', { clientX: 1, clientY: 1 }))`);
    await sleep(700);
    await shot('v3-dialog-colors');
    await js(`document.querySelector('.event-dialog .icon-btn[aria-label="閉じる"]').click()`);
    await sleep(300);
    await js(`document.querySelector('.cal-nav .icon-btn[aria-label="次へ"]').click()`);
    await sleep(1000);
    await shot('v4-notebook');
    await sleep(2500);
    await js(`document.querySelector('.mode-switch button[aria-label="メール"]').click()`);
    await sleep(800);
    log('back to mail theme: ' + await val(`document.documentElement.dataset.theme`));
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
