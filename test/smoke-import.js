'use strict';
// 管理者：Excel の取り込み（ファイル選択は差し替え）→ 勤務表・休暇・休日の設定
const fs = require('fs');
const { dialog } = require('electron');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  const file = process.env.BSM_IMPORT_FILE;
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/smoke3.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 120000);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2 && !/Content Security|ResizeObserver/.test(msg)) log('console: ' + msg); });
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  const shot = async name => { log('shot ' + name); const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/im-${name}.png`, img.toPNG()); };
  const js = code => win.webContents.executeJavaScript(`(() => { ${code}; return true; })()`);
  const val = code => win.webContents.executeJavaScript(code);
  const clickText = (sel, text) => js(`const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent.trim().includes(${JSON.stringify(text)})); if (!el) throw new Error('no ' + ${JSON.stringify(sel + ' ' + text)}); el.click()`);
  const tab = t => clickText('.bz-tabs button', t);
  const setSelect = (sel, text) => js(`const s = document.querySelector(${JSON.stringify(sel)}); const o = [...s.options].find(o => o.textContent.includes(${JSON.stringify(text)})); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true }))`);
  try {
    win.setSize(1440, 900);
    await sleep(3000);
    await js(`document.querySelector('.mode-switch button[title="勤怠"]').click()`); await sleep(2500);
    await tab('社員'); await sleep(1200);
    await js(`const sec = [...document.querySelectorAll('.bz-mem')].find(s => s.textContent.includes('山田')); [...sec.querySelectorAll('button')].find(b => b.textContent.includes('Excel')).click()`);
    await sleep(3000);
    log('preview: ' + await val(`(document.querySelector('.bz-dialog .bz-stats')||{}).textContent`) + ' / warn: ' + await val(`(document.querySelector('.bz-dialog .bz-warn')||{}).textContent`));
    await shot('01-preview');
    await clickText('.bz-dialog .btn-sticker', '取り込む'); await sleep(4000);
    await tab('勤務表'); await sleep(800);
    await setSelect('.bz-user-pick', '山田'); await sleep(500);
    for (let i = 0; i < 12; i++) { await js(`document.querySelector('.bz-month button[aria-label="前の月"]').click()`); await sleep(80); }
    await sleep(600);
    log('2025-12 sheet: ' + await val(`document.querySelector('.bz-month b').textContent`) + ' rows with time: ' + await val(`[...document.querySelectorAll('.bz-table tbody tr')].filter(r => /\\d:\\d\\d/.test(r.children[1].textContent)).length`) + ' stats: ' + await val(`[...document.querySelectorAll('.bz-stat')].map(s => s.textContent).join(' / ')`));
    await shot('02-sheet-2025-12');
    for (let i = 0; i < 12; i++) { await js(`document.querySelector('.bz-month button[aria-label="次の月"]').click()`); await sleep(60); }
    await sleep(400);
    await clickText('.bz-toolbar button', '休日を設定'); await sleep(300);
    await js(`[...document.querySelectorAll('.bz-table tbody tr')].find(r => r.textContent.includes('12/24')).click()`); await sleep(400);
    await clickText('.bz-dialog .chip', '休日にする'); await sleep(150);
    await clickText('.bz-dialog .chip', '振替休日'); await sleep(150);
    await shot('03-holiday-dialog');
    await clickText('.bz-dialog .btn-sticker', '保存'); await sleep(1200);
    log('12/24 row: ' + await val(`[...document.querySelectorAll('.bz-table tbody tr')].find(r => r.textContent.includes('12/24')).textContent`));
    await shot('04-holiday-set');
    await tab('休暇'); await sleep(900);
    log('leave: ' + await val(`document.querySelector('.bz-hero').textContent`) + ' history: ' + await val(`document.querySelectorAll('.bz-list li').length`));
    await shot('05-leave');
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
