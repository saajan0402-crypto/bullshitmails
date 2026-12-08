'use strict';
// 管理者：アラートを押して詳しい画面を見る
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/smoke4.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 120000);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2 && !/Content Security|ResizeObserver/.test(msg)) log('console: ' + msg); });
  const shot = async name => { log('shot ' + name); const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/al-${name}.png`, img.toPNG()); };
  const js = code => win.webContents.executeJavaScript(`(() => { ${code}; return true; })()`);
  const val = code => win.webContents.executeJavaScript(code);
  const back = async () => { await val('window.__bsjHandleBack()'); await sleep(400); };
  try {
    win.setSize(1440, 900);
    await sleep(3000);
    await js(`document.querySelector('.mode-switch button[title="勤怠"]').click()`); await sleep(2500);
    await js(`[...document.querySelectorAll('.bz-tabs button')].find(b => b.textContent.includes('アラート')).click()`); await sleep(1000);
    log('alerts: ' + await val(`[...document.querySelectorAll('.bz-alert b')].map(b => b.textContent).join(' | ')`));
    await shot('00-list');
    for (const [key, name] of [['残日数を超えて', '01-overdraw'], ['45時間', '02-overtime'], ['打刻漏れ', '03-missing'], ['有給をあと', '04-paid5']]) {
      const ok = await val(`(() => { const b = [...document.querySelectorAll('button.bz-alert')].find(b => b.textContent.includes(${JSON.stringify(key)})); if (!b) return false; b.click(); return true; })()`);
      if (!ok) { log('no alert ' + key); continue; }
      await sleep(700);
      log(name + ': ' + await val(`(document.querySelector('.bz-dialog')||{}).innerText.slice(0, 300).replace(/\\n/g, ' ¦ ')`));
      await shot(name);
      if (name === '03-missing') { await js(`[...document.querySelectorAll('.bz-dialog button')].find(b => b.textContent.includes('この日を直す')).click()`); await sleep(500); log('day dialog: ' + await val(`(document.querySelector('.bz-dialog .marker-sticker')||{}).textContent`)); await shot('03b-fix'); }
      if (name === '02-overtime') { await js(`document.querySelector('.bz-dialog tbody tr.click').click()`); await sleep(700); log('sheet month: ' + await val(`document.querySelector('.bz-month b').textContent`)); await js(`[...document.querySelectorAll('.bz-tabs button')].find(b => b.textContent.includes('アラート')).click()`); await sleep(600); continue; }
      await back();
    }
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
