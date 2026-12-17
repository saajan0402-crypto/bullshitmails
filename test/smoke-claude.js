'use strict';
// 案件 → 「Claude とつなぐ」の画面
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  const mobile = process.env.BSM_MOBILE === '1';
  const P = mobile ? 'm-' : 'd-';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/cc.log', `[${P}] ${m}\n`);
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 60000);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2 && !/Content Security|ResizeObserver/.test(msg)) log('console: ' + msg); });
  const shot = async name => { log('shot ' + name); const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${P}${name}.png`, img.toPNG()); };
  const js = code => win.webContents.executeJavaScript(`(() => { ${code}; return true; })()`);
  const val = code => win.webContents.executeJavaScript(code);
  const clickText = (sel, text) => js(`const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent.trim().includes(${JSON.stringify(text)})); if (!el) throw new Error('no ' + ${JSON.stringify(sel + ' ' + text)}); el.click()`);
  try {
    if (mobile) win.setContentSize(412, 915); else win.setSize(1440, 900);
    await sleep(3000);
    if (mobile) await clickText('.m-nav button', '案件'); else await js(`document.querySelector('.mode-switch button[title="案件"]').click()`);
    await sleep(2500);
    await shot('01-projects');
    await clickText('[role=tablist] button', '案件×月'); await sleep(1200);
    log('matrix head: ' + await val(`[...document.querySelectorAll('.bz-matrix thead th')].slice(0, 3).map(t => t.textContent).join(' | ')`));
    await shot('00-matrix');
    await clickText('[role=tablist] button', '案件一覧'); await sleep(600);
    await clickText('button', 'Claude とつなぐ'); await sleep(1200);
    log('url: ' + await val(`(document.querySelector('.cc-url code') || {}).textContent`));
    await clickText('.dialog button', '接続コードを発行'); await sleep(1200);
    log('code: ' + await val(`(document.querySelector('.cc-code-v') || {}).textContent`));
    await shot('02-connect');
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
