'use strict';
// v0.15：メールのお気に入り・予定の追加先カレンダー・繰り返し予定の範囲
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  const mobile = !!process.env.BSM_MOBILE;
  const tag = mobile ? 'm' : 'd';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/v15.log', `[${tag}] ${m}\n`);
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 120000);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2 && !/Content Security|ResizeObserver/.test(msg)) log('console: ' + msg); });
  const shot = async name => { log('shot ' + name); const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${tag}-${name}.png`, img.toPNG()); };
  const js = code => win.webContents.executeJavaScript(`(() => { ${code}; return true; })()`);
  const val = code => win.webContents.executeJavaScript(code);
  try {
    if (!mobile) win.setSize(1440, 900);
    await sleep(6000);
    // ---- メール：☆を押す → お気に入りだけ ----
    const sel = mobile ? '.m-row-star' : '.row-star';
    log('rows: ' + await val(`document.querySelectorAll('${sel}').length`));
    await js(`document.querySelectorAll('${sel}')[1].click()`); await sleep(1200);
    await js(`document.querySelectorAll('${sel}')[3].click()`); await sleep(1200);
    log('starred: ' + await val(`document.querySelectorAll('${sel}.on').length`));
    if (!mobile) await js(`document.querySelectorAll('.item')[1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
    await shot('01-stars');
    await js(`document.querySelector('${mobile ? '.m-star-chip' : '.star-toggle'}').click()`); await sleep(1500);
    log('filtered: ' + await val(`document.querySelectorAll('${mobile ? '.m-row' : '.item'}').length`));
    await shot('02-star-only');
    if (!mobile) {
      await js(`document.querySelector('.item').click()`); await sleep(1500);
      log('reader star on: ' + await val(`!!document.querySelector('.star-btn.on')`));
      await shot('03-reader');
    }
    await js(`document.querySelector('${mobile ? '.m-star-chip' : '.star-toggle'}').click()`); await sleep(500);

    // ---- カレンダー：新しい予定 → 追加先を選ぶ ----
    if (mobile) await js(`document.querySelectorAll('.m-nav button')[1].click()`);
    else await js(`document.querySelector('.mode-switch button[aria-label="カレンダー"]').click()`);
    await sleep(3500);
    if (mobile) await js(`document.querySelector('.m-fab').click()`);
    else await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }))`);
    await sleep(900);
    log('cal chips: ' + await val(`[...document.querySelectorAll('.cal-chip')].map(c => c.textContent + (c.classList.contains('on') ? '*' : '')).join(' | ')`));
    await js(`[...document.querySelectorAll('.cal-chip')].find(c => /チーム/.test(c.textContent)).click()`); await sleep(300);
    await shot('04-new-event-calendar');
    await js(`document.querySelector('.event-title').focus()`);
    await js(`const i = document.querySelector('.event-title'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'チームの予定'); i.dispatchEvent(new Event('input', { bubbles: true }))`);
    await js(`[...document.querySelectorAll('.dialog-foot button')].find(b => b.textContent === '保存').click()`); await sleep(1500);
    log('toast: ' + await val(`(document.querySelector('.toast') || {}).textContent || ''`));

    // ---- 繰り返しの予定を開いて保存 → 範囲を聞かれる ----
    await sleep(1200);
    const opened = await val(`(() => { const el = [...document.querySelectorAll('.cal-ev')].find(e => /週次定例/.test(e.textContent)); if (!el) return 'none: ' + [...document.querySelectorAll('.cal-ev-title')].map(x => x.textContent).join(','); const r = el.getBoundingClientRect(); const o = { bubbles: true, button: 0, clientX: r.x + 6, clientY: r.y + 6, pointerId: 1, isPrimary: true };
      el.dispatchEvent(new PointerEvent('pointerdown', o)); el.dispatchEvent(new PointerEvent('pointerup', o)); window.dispatchEvent(new PointerEvent('pointerup', o)); el.click(); return true; })()`);
    await sleep(900);
    log('recurring opened: ' + opened + ' dialog: ' + await val(`!!document.querySelector('.event-dialog')`));
    log('detected: ' + await val(`(document.querySelector('.event-dialog .detected') || {}).textContent || ''`));
    if (await val(`!!document.querySelector('.event-dialog')`)) {
      await shot('05-recurring-dialog');
      await js(`[...document.querySelectorAll('.dialog-foot button')].find(b => b.textContent === '保存').click()`); await sleep(500);
      log('scope opts: ' + await val(`[...document.querySelectorAll('.scope-opt')].map(o => o.textContent).join(' | ')`));
      await js(`document.querySelectorAll('.scope-opt input')[2].click()`); await sleep(200);
      await shot('06-scope');
      await js(`document.querySelector('.scope-choice .btn-sticker').click()`); await sleep(1800);
      log('toast2: ' + await val(`(document.querySelector('.toast') || {}).textContent || ''`));
    }
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
