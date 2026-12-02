'use strict';
// v0.10：振り分けルールの対象アカウント／予定の説明のリンク／Todoのリスト並べ替え（PC）
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/smoke.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 110000);
  const opened = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2 && !/Content Security|ResizeObserver/.test(msg)) log('console: ' + msg); });
  const shot = async name => { const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${name}.png`, img.toPNG()); };
  const val = code => win.webContents.executeJavaScript(code);
  const js = code => val(`(() => { ${code}; return true; })()`);
  const clickText = (sel, text) => js(`const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent.trim().includes(${JSON.stringify(text)})); if (!el) throw new Error('no ' + ${JSON.stringify(sel + ' ' + text)}); el.click()`);
  try {
    win.setSize(1440, 900);
    await sleep(4000);
    // 外部で開くURLを記録（実際には開かない）
    await js(`window.__opened = []; const o = window.bsm.openExternal; window.bsm.openExternal = u => { window.__opened.push(u); return Promise.resolve(true); }`);

    // ---- 1) 振り分けルール：今のタブのアカウントだけが対象 ----
    await clickText('.tabs .tab, .acc-tab, [role=tab]', '仕事').catch(() => {});
    await sleep(1500);
    const tabNow = await val(`(document.querySelector('[role=tab][aria-selected=true]') || {}).textContent || ''`);
    log('tab: ' + tabNow);
    await js(`const r = [...document.querySelectorAll('.list-item, .msg-row, .row')].find(x => x.textContent.includes('素材の受け渡し')); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 600, clientY: 300 }))`).catch(e => log('ctx ' + e.message));
    await sleep(400);
    await clickText('.ctx-menu button, .menu button, [role=menuitem]', '振り分け').catch(e => log('menu ' + e.message));
    await sleep(800);
    log('rule dialog open: ' + await val(`!!document.querySelector('[aria-label="振り分けルール"]')`));
    log('account chips on: ' + await val(`[...document.querySelectorAll('[aria-label="振り分けルール"] .chip.on')].map(c => c.textContent.trim()).join(',')`));
    await shot('v10-1-rule');
    // 新しいフォルダを作って保存
    await clickText('[aria-label="振り分けルール"] .chip.new', '新しいフォルダ');
    await sleep(200);
    await js(`const i = document.querySelector('.chip-input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'テスト単独フォルダ'); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await sleep(300);
    await clickText('[aria-label="振り分けルール"] .btn-sticker', 'ルールを作成');
    await sleep(2500);
    const where = await val(`Promise.all(['a1','a2','a4'].map(id => window.bsm.mailboxes(id).then(l => id + ':' + l.some(m => m.path.includes('テスト単独フォルダ'))).catch(e => id + ':err'))).then(x => x.join(' '))`);
    log('folder created in: ' + where);
    const ruleAcc = await val(`window.bsm.init().then(d => JSON.stringify(d.rules.filter(r => r.folder.includes('テスト単独')).map(r => r.accountIds)))`);
    log('rule accountIds: ' + ruleAcc);

    // ---- 2) 予定の説明のリンク ----
    await js(`document.querySelector('.mode-switch button[aria-label="カレンダー"]').click()`);
    await sleep(3000);
    await js(`const e = [...document.querySelectorAll('.cal-ev')].find(e => e.textContent.includes('A社')); const r = e.getBoundingClientRect();
      const o = { bubbles: true, pointerId: 5, pointerType: 'mouse', button: 0, clientX: r.left + 20, clientY: r.top + 10 };
      e.dispatchEvent(new PointerEvent('pointerdown', o)); window.__o = o;`).catch(e => log('ev ' + e.message));
    await sleep(150);
    await js(`window.dispatchEvent(new PointerEvent('pointerup', window.__o))`);
    await sleep(800);
    log('desc links: ' + await val(`[...document.querySelectorAll('.ev-desc-view a')].map(a => a.textContent + '→' + a.getAttribute('href')).join(' | ')`));
    log('script shown as text only (no tag): ' + await val(`!document.querySelector('.ev-desc-view script')`));
    await shot('v10-2-desc');
    await js(`document.querySelector('.ev-desc-view a').click()`);
    await js(`[...document.querySelectorAll('.ev-loc-row .linkish')].find(b => b.textContent.includes('開く')).click()`);
    await sleep(200);
    log('opened: ' + await val(`window.__opened.join(' , ')`));
    await clickText('.ev-desc-head .linkish', '編集する');
    await sleep(300);
    log('edit textarea shown: ' + await val(`!!document.querySelector('#ev-desc')`));
    await js(`window.__bsjHandleBack ? window.__bsjHandleBack() : null`);
    await sleep(300);
    await js(`const b = [...document.querySelectorAll('.dialog .btn-ghost')].find(b => b.textContent.includes('キャンセル') || b.textContent.includes('閉じる')); if (b) b.click()`);
    await sleep(300);

    // ---- 3) Todo：左のリストをマウスでドラッグして並べ替え ----
    await js(`document.querySelector('.mode-switch button[aria-label="Todo＆メモ"]').click()`);
    await sleep(2500);
    const before = await val(`[...document.querySelectorAll('.td-listrow .td-listname')].map(e => e.textContent).join(',')`);
    log('lists before: ' + before);
    await val(`(async () => {
      const rows = [...document.querySelectorAll('.td-listrow')];
      const src = rows[0], dst = rows[2];
      const a = src.getBoundingClientRect(), b = dst.getBoundingClientRect();
      const ev = (t, el, y) => (el || window).dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 3, pointerType: 'mouse', button: 0, clientX: a.left + 40, clientY: y }));
      ev('pointerdown', src, a.top + 10);
      for (let i = 1; i <= 12; i++) { ev('pointermove', null, a.top + 10 + (b.bottom - a.top) * i / 12); await new Promise(r => setTimeout(r, 20)); }
      ev('pointerup', null, b.bottom);
      src.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return true;
    })()`);
    await sleep(1500);
    const after = await val(`[...document.querySelectorAll('.td-listrow .td-listname')].map(e => e.textContent).join(',')`);
    log('lists after: ' + after);
    log('dashboard order: ' + await val(`[...document.querySelectorAll('.td .group-name')].map(e => e.textContent).join(',')`));
    await shot('v10-3-todo');
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
