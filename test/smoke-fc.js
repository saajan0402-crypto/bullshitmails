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
    // 1月の行に項目「稼働費」、その下に「＋」で同じ月の「広告費」行
    const setVal = (sel, idx, v) => js(`const el = document.querySelectorAll(${JSON.stringify(sel)})[${idx}]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true }))`);
    await setVal('.bz-months-row .bz-item', 9, '稼働費');
    await js(`document.querySelectorAll('.bz-months-row [aria-label="同じ月に行を足す"]')[9].click()`); await sleep(300);
    await setVal('.bz-months-row .bz-item', 10, '広告費');
    await setVal('.bz-months-row input[aria-label="売上"]', 10, '590000');
    await setVal('.bz-months-row input[aria-label="原価"]', 10, '500000');
    await js(`const s = document.querySelectorAll('.bz-months-row .bz-kind')[10]; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'conf'); s.dispatchEvent(new Event('change', { bubbles: true }))`);
    await sleep(300);
    log('rows: ' + await val(`[...document.querySelectorAll('.bz-months-row:not(.sub):not(.total)')].map(r => r.querySelector('input[type=month]').value + ':' + r.querySelector('.bz-item').value + ':' + (r.querySelector('.bz-kind') || {}).value).slice(8).join(' | ')`));
    log('kinds: ' + await val(`[...document.querySelectorAll('.bz-months-row .bz-kind')].map(s => s.value).join(',')`));
    log('sub: ' + await val(`[...document.querySelectorAll('.bz-months-row.sub')].map(r => r.textContent).join(' | ')`));
    await js(`document.querySelectorAll('.bz-months-row')[9].scrollIntoView({ block: 'start' })`); await sleep(300);
    await shot('01-dialog');
    await clickText('.dialog button', '保存'); await sleep(2000);
    log('after save err: ' + await val(`(document.querySelector('.dialog .err') || {}).textContent || 'none'`));
    await clickText('.bz-table tr, .bz-pcard', 'B社 保守運用'); await sleep(1000);
    log('reopened rows: ' + await val(`[...document.querySelectorAll('.bz-months-row:not(.sub):not(.total)')].map(r => r.querySelector('input[type=month]').value + ':' + r.querySelector('.bz-item').value).slice(9).join(' | ')`));
    await clickText('.dialog button', 'やめる'); await sleep(500);
    await clickText('[role=tablist] button', '案件×月'); await sleep(1200);
    await shot('02-matrix');
    await clickText('[role=tablist] button', '月別の売上'); await sleep(1200);
    await shot('03-monthly');
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
