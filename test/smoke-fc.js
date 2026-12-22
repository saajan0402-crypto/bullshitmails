'use strict';
// 案件：進行中の案件で先の月を見込みにする → 案件×月
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  const mobile = process.env.BSM_MOBILE === '1';
  const P = mobile ? 'm-' : 'd-';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/fc.log', `[${P}] ${m}\n`);
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 70000);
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
    await clickText(mobile ? '.bz-pcard' : '.bz-table tr', 'B社 保守運用'); await sleep(1200);
    await clickText('.dialog button', '来月以降を見込みに'); await sleep(400);
    // 2つ目の見込みの行を80%に
    await js(`const s = [...document.querySelectorAll('.bz-months-row .bz-kind.fc')][1]; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'fc:80'); s.dispatchEvent(new Event('change', { bubbles: true }))`);
    await sleep(300);
    log('kinds: ' + await val(`[...document.querySelectorAll('.bz-months-row .bz-kind')].map(s => s.value).join(',')`));
    log('sub: ' + await val(`[...document.querySelectorAll('.bz-months-row.sub')].map(r => r.textContent).join(' | ')`));
    await js(`document.querySelector('.dialog .bz-months').scrollIntoView({ block: 'start' })`); await sleep(300);
    await shot('01-dialog');
    await clickText('.dialog button', '保存'); await sleep(2000);
    log('after save err: ' + await val(`(document.querySelector('.dialog .err') || {}).textContent || 'none'`));
    await clickText('[role=tablist] button', '案件×月'); await sleep(1200);
    await shot('02-matrix');
    await clickText('[role=tablist] button', '月別の売上'); await sleep(1200);
    await shot('03-monthly');
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
