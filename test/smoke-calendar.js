'use strict';
// カレンダー画面のスクリーンショット確認（BSM_SMOKE=calendar のときに読み込まれる）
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
    await sleep(3500);
    await js(`[...document.querySelectorAll('.mode-switch button')].find(b => b.textContent.includes('カレンダー')).click()`);
    await sleep(2500);
    log('events: ' + await val(`document.querySelectorAll('.cal-ev').length + ' timed / ' + document.querySelectorAll('.chip-ev').length + ' allday'`));
    await shot('c1-week');

    // 空き時間をドラッグして予定作成（明日の 16:00〜17:30）
    await js(`
      const cols = document.querySelectorAll('.tg-col'); const today = [...cols].findIndex(c => c.classList.contains('today'));
      const col = cols[Math.min(today + 1, cols.length - 1)]; const r = col.getBoundingClientRect();
      const h = parseFloat(document.querySelector('.tg-body').style.height) / 24;
      const y1 = r.top + 16 * h + 2, y2 = r.top + 17.5 * h - 2, x = r.left + r.width / 2;
      window.__d = { x, y1, y2 };
      col.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y1 }))`);
    await sleep(150);
    await js(`const { x, y1, y2 } = window.__d; window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: (y1 + y2) / 2 }))`);
    await sleep(100);
    await js(`const { x, y2 } = window.__d; window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y2 }))`);
    await sleep(150);
    await shot('c1b-selecting');
    await js(`const { x, y2 } = window.__d; window.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y2 }))`);
    await sleep(700);
    await js(`const t = document.querySelector('.event-title'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(t, '提案書レビュー'); t.dispatchEvent(new Event('input', { bubbles: true }));
      const g = document.querySelector('#ev-guest'); set.call(g, 'ken@example.co.jp'); g.dispatchEvent(new Event('input', { bubbles: true }));
      g.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      [...document.querySelectorAll('.event-dialog label.opt')].find(l => l.textContent.includes('Meet')).querySelector('input').click()`);
    await sleep(500);
    await shot('c2-create-dialog');
    await js(`[...document.querySelectorAll('.event-dialog button')].find(b => b.textContent === '保存').click()`);
    await sleep(500);
    await shot('c3-confirm');
    await js(`[...document.querySelectorAll('.event-dialog button')].find(b => b.textContent.includes('送信して保存')).click()`);
    await sleep(2200);
    log('after create: ' + await val(`[...document.querySelectorAll('.cal-ev-title')].map(e => e.textContent).join(', ')`));

    // ゲストのいない予定をドラッグで1時間後ろへ
    await js(`const ev = [...document.querySelectorAll('.cal-ev')].find(e => e.textContent.includes('打ち合わせ（A社）'));
      const r = ev.getBoundingClientRect(); const h = parseFloat(document.querySelector('.tg-body').style.height) / 24;
      const x = r.left + 10, y = r.top + 10; window.__m = { x, y, h };
      ev.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y }))`);
    await sleep(150);
    await js(`const { x, y, h } = window.__m; window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y + h / 2 }))`);
    await sleep(100);
    await js(`const { x, y, h } = window.__m; window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y + h }))`);
    await sleep(100);
    await js(`const { x, y, h } = window.__m; window.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y + h }))`);
    await sleep(1500);
    log('moved: ' + await val(`[...document.querySelectorAll('.cal-ev')].find(e => e.textContent.includes('打ち合わせ（A社）')).querySelector('.cal-ev-time').textContent`));
    await shot('c4-after');

    // Ctrl + ホイールで拡大
    const before = await val(`document.querySelector('.tg-body').style.height`);
    await js(`const s = document.querySelector('.tg-scroll'); const r = s.getBoundingClientRect();
      for (let i = 0; i < 4; i++) s.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -100, clientX: r.left + 200, clientY: r.top + 200 }))`);
    await sleep(600);
    log('zoom: ' + before + ' -> ' + await val(`document.querySelector('.tg-body').style.height`));
    await shot('c5-zoomed');

    await js(`[...document.querySelectorAll('.cal-seg button')].find(b => b.textContent === '月').click()`);
    await sleep(1800);
    await shot('c6-month');
    await js(`document.querySelector('.theme-switch button[aria-label="ナイトモード"]').click()`);
    await js(`[...document.querySelectorAll('.cal-seg button')].find(b => b.textContent === '週').click()`);
    await sleep(1500);
    await shot('c7-dark-week');
    await js(`[...document.querySelectorAll('.cal-ev')].find(e => e.textContent.includes('定例')).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 1, clientY: 1 }))`);
    await sleep(150);
    await js(`window.dispatchEvent(new PointerEvent('pointerup', { clientX: 1, clientY: 1 }))`);
    await sleep(700);
    await shot('c8-dark-detail');
    await js(`document.querySelector('.theme-switch button[aria-label="ライトモード"]').click()`);
  } catch (e) {
    log('error ' + (e && e.stack || e));
  }
  clearTimeout(guard);
  app.exit(0);
};
