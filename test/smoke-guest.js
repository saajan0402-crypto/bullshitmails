'use strict';
// 予定のゲスト入力：候補（過去の予定のゲスト・メールでやりとりした人）
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/smoke5.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 90000);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2 && !/Content Security|ResizeObserver/.test(msg)) log('console: ' + msg); });
  const shot = async name => { log('shot ' + name); const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/gs-${name}.png`, img.toPNG()); };
  const js = code => win.webContents.executeJavaScript(`(() => { ${code}; return true; })()`);
  const val = code => win.webContents.executeJavaScript(code);
  const type = t => js(`const i = document.querySelector('#ev-guest'); i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(t)}); i.dispatchEvent(new Event('input', { bubbles: true }));`);
  try {
    win.setSize(1440, 900);
    await sleep(6000); // メールの受信を待つ
    await js(`document.querySelector('.mode-switch button[aria-label="カレンダー"]').click()`); await sleep(3000);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }))`); await sleep(800);
    await js(`document.querySelector('#ev-guest').focus()`); await sleep(1500);
    log('empty: ' + await val(`[...document.querySelectorAll('.guest-suggest li')].map(l => l.textContent).join(' | ')`));
    await shot('01-frequent');
    await type('m'); await sleep(700);
    log('m: ' + await val(`[...document.querySelectorAll('.guest-suggest li')].map(l => l.textContent).join(' | ')`));
    await shot('02-typed');
    await js(`document.querySelector('#ev-guest').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`); await sleep(400);
    log('chips: ' + await val(`[...document.querySelectorAll('.guest-chip')].map(c => c.textContent).join(' | ')`));
    await type('ta'); await sleep(700);
    log('ta: ' + await val(`[...document.querySelectorAll('.guest-suggest li')].map(l => l.textContent).join(' | ')`));
    await shot('03-second');
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
