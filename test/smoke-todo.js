'use strict';
// Todo&Memo の画面確認（PC：BSM_MOBILE なし／スマホ：BSM_MOBILE=1）
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  const mobile = process.env.BSM_MOBILE === '1';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/smoke.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 100000);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2 && !/Content Security|ResizeObserver/.test(msg)) log('console: ' + msg); });
  const shot = async name => { log('shot ' + name); const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${name}.png`, img.toPNG()); };
  const js = code => win.webContents.executeJavaScript(`(() => { ${code}; return true; })()`);
  const val = code => win.webContents.executeJavaScript(code);
  const clickText = (sel, text) => js(`const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent.trim().includes(${JSON.stringify(text)})); if (!el) throw new Error('no ' + ${JSON.stringify(sel + ' ' + text)}); el.click()`);
  const typeInto = (sel, text) => js(`const i = document.querySelector(${JSON.stringify(sel)}); const proto = i.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true }));`);
  const back = async () => { const r = await val('window.__bsjHandleBack()'); await sleep(350); return r; };
  try {
    if (mobile) win.setContentSize(412, 915); else win.setSize(1440, 900);
    await sleep(3500);
    if (mobile) await clickText('.m-nav button', 'Todo'); else await js(`document.querySelector('.mode-switch button[aria-label="Todo＆メモ"]').click()`);
    await sleep(2500);
    log('groups: ' + await val(`document.querySelectorAll('.td .group').length`) + ' / memo cards: ' + await val(`document.querySelectorAll('.td .memocard').length`));
    await shot(mobile ? 'tm1-dashboard' : 't1-dashboard');
    // 完了
    await js(`[...document.querySelectorAll('.td .row')].find(r => r.textContent.includes('コーヒー豆')).querySelector('.check').click()`);
    await sleep(1500);
    log('after complete, coffee visible: ' + await val(`[...document.querySelectorAll('.td .row')].some(r => r.textContent.includes('コーヒー豆'))`));
    // 編集（別のリストへ移動）
    await js(`[...document.querySelectorAll('.td .row-title')].find(r => r.textContent.includes('食洗機')).click()`);
    await sleep(500);
    await shot(mobile ? 'tm2-edit' : 't2-edit');
    log('list select options: ' + await val(`document.querySelectorAll('.taskedit select option').length`));
    await js(`const s = document.querySelector('.taskedit select'); const o = [...s.options].find(o => o.textContent === '家のこと'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true }))`);
    await sleep(200);
    await clickText('.taskedit .btn', '保存');
    await sleep(1500);
    log('moved to 家のこと: ' + await val(`[...document.querySelectorAll('.td .group')].find(g => g.textContent.includes('家のこと')).textContent.includes('食洗機')`));
    // 追加
    if (mobile) await js(`document.querySelector('.m-fab').click()`); else await js(`document.querySelector('.td-addtask').click()`);
    await sleep(500);
    await typeInto('#tq-title', 'アプリから追加したタスク');
    await sleep(200);
    await shot(mobile ? 'tm3-quick' : 't3-quick');
    await clickText('.td-quick .btn-primary', '追加');
    await sleep(1200);
    await (mobile ? back() : clickText('.td-quick .btn-ghost', '閉じる'));
    await sleep(800);
    log('added visible: ' + await val(`document.body.textContent.includes('アプリから追加したタスク')`));
    await clickText(mobile ? '.td-m-tabs button' : '.td-tabs button', '期限');
    await sleep(700);
    await shot(mobile ? 'tm4-due' : 't4-due');
    await clickText(mobile ? '.td-m-tabs button' : '.td-tabs button', mobile ? '完了' : 'アーカイブ');
    await sleep(700);
    await shot(mobile ? 'tm5-archive' : 't5-archive');
    log('archive has coffee: ' + await val(`document.querySelector('.td').textContent.includes('コーヒー豆')`));
    await clickText(mobile ? '.td-m-tabs button' : '.td-tabs button', 'メモ');
    await sleep(800);
    await clickText('.td-scope button', 'ビジネス');
    await sleep(800);
    await clickText('.memoitem-btn', '議事メモ');
    await sleep(800);
    await shot(mobile ? 'tm6-memo' : 't6-memo');
    if (mobile) { await back(); await sleep(300); }
    await clickText(mobile ? '.td-m-tabs button' : '.td-tabs button', 'ダッシュボード');
    await sleep(700);
    if (mobile) { await js(`document.querySelector('.m-header .m-icon-btn').click()`); await sleep(200); await js(`document.querySelector('.m-header .m-icon-btn').click()`); }
    else await js(`document.querySelector('.theme-switch button[aria-label="ナイトモード"]').click()`);
    await sleep(800);
    await shot(mobile ? 'tm7-business-dark' : 't7-business-dark');
    log('theme: ' + await val('document.documentElement.dataset.theme'));
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
