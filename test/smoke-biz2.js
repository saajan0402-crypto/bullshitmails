'use strict';
// 社員の端末：会社の Todo を使い始める・カレンダーを会社の設定でつなぐ画面
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  const mobile = process.env.BSM_MOBILE === '1';
  const P = mobile ? 'm2-' : 'd2-';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/smoke2.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 90000);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2 && !/Content Security|ResizeObserver/.test(msg)) log('console: ' + msg); });
  const shot = async name => { log('shot ' + name); const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${P}${name}.png`, img.toPNG()); };
  const js = code => win.webContents.executeJavaScript(`(() => { ${code}; return true; })()`);
  const val = code => win.webContents.executeJavaScript(code);
  const clickText = (sel, text) => js(`const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent.trim().includes(${JSON.stringify(text)})); if (!el) throw new Error('no ' + ${JSON.stringify(sel + ' ' + text)}); el.click()`);
  try {
    if (mobile) win.setContentSize(412, 915); else win.setSize(1440, 900);
    await sleep(3000);
    if (mobile) await clickText('.m-nav button', 'Todo'); else await js(`document.querySelector('.mode-switch button[aria-label="Todo＆メモ"]').click()`);
    await sleep(1500);
    await shot('01-todo-setup');
    await clickText('.td-company button', 'この Todo を使う'); await sleep(3000);
    log('todo groups: ' + await val(`[...document.querySelectorAll('.td .group-head, .td .group h3, .td .gtitle')].map(e => e.textContent).join('|')`) + ' / body: ' + await val(`document.querySelector('.td') ? document.querySelector('.td').textContent.slice(0, 80) : 'no .td'`));
    await shot('02-todo-company');
    if (mobile) await clickText('.m-nav button', '予定'); else await js(`document.querySelector('.mode-switch button[aria-label="カレンダー"]').click()`);
    await sleep(2500);
    log('calendar setup: ' + await val(`(document.querySelector('.gsetup .detected')||{}).textContent`));
    await shot('03-calendar-setup');
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
