'use strict';
// v0.15：社員の勤怠（休憩が足りないと退勤できない・休暇は承認なしで登録）
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  const mobile = process.env.BSM_MOBILE === '1';
  const P = mobile ? 'm-' : 'd-';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/v15b.log', `[${P}] ${m}\n`);
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 100000);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2 && !/Content Security|ResizeObserver/.test(msg)) log('console: ' + msg); });
  const shot = async name => { log('shot ' + name); const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${P}${name}.png`, img.toPNG()); };
  const js = code => win.webContents.executeJavaScript(`(() => { ${code}; return true; })()`);
  const val = code => win.webContents.executeJavaScript(code);
  const clickText = (sel, text) => js(`const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent.trim().includes(${JSON.stringify(text)})); if (!el) throw new Error('no ' + ${JSON.stringify(sel + ' ' + text)}); el.click()`);
  try {
    if (mobile) win.setContentSize(412, 915); else win.setSize(1440, 900);
    await sleep(3000);
    // 7時間前に出勤・休憩10分（自分で直す）
    const r = await val(`(async () => {
      const now = Date.now(), cin = new Date(now - 7 * 3600e3).toISOString();
      const d = new Date(Date.parse(cin) + 9 * 3600e3).toISOString().slice(0, 10);
      const b = { s: new Date(Date.parse(cin) + 3 * 3600e3).toISOString(), e: new Date(Date.parse(cin) + 3 * 3600e3 + 10 * 60e3).toISOString() };
      const r = await window.bsm.biz.request('PUT', '/api/days/' + d, { in: cin, out: null, breaks: [b] });
      return r.status + ' ' + JSON.stringify(r.data).slice(0, 120);
    })()`);
    log('prepare: ' + r);
    if (mobile) await clickText('.m-nav button', '勤怠'); else await js(`document.querySelector('.mode-switch button[title="勤怠"]').click()`);
    await sleep(2500);
    await js(`document.querySelector('.bz-out').click()`); await sleep(1500);
    log('dialog: ' + await val(`(document.querySelector('.dialog') || {}).textContent || 'none'`));
    await shot('01-break-short');
    await clickText('.dialog button', '休憩を入れて退勤'); await sleep(2000);
    log('after: ' + await val(`(document.querySelector('.bz-state') || {}).textContent`) + ' / toast ' + await val(`(document.querySelector('.toast') || {}).textContent || ''`));
    await shot('02-out');
    // 休暇
    await clickText('[role=tablist] button', '休暇'); await sleep(1200);
    await clickText('button', '休暇を登録'); await sleep(600);
    log('leave dialog: ' + await val(`(document.querySelector('.dialog') || {}).textContent.slice(0, 200)`));
    await shot('03-leave');
    await clickText('.dialog button', '登録'); await sleep(2000);
    log('leave toast: ' + await val(`(document.querySelector('.toast') || {}).textContent || ''`) + ' / history: ' + await val(`[...document.querySelectorAll('.bz-list li')].map(l => l.textContent).join(' | ')`));
    await shot('04-leave-done');
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
