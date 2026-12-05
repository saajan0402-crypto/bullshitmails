'use strict';
// BullShitTimecards / BullShitProjects の画面確認（PC：BSM_MOBILE なし／スマホ：BSM_MOBILE=1）
// BSM_BIZ_ROLE=member で社員の画面
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  const mobile = process.env.BSM_MOBILE === '1';
  const member = process.env.BSM_BIZ_ROLE === 'member';
  const P = (mobile ? 'm' : 'd') + (member ? 'm' : 'a') + '-';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/smoke.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 170000);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2 && !/Content Security|ResizeObserver/.test(msg)) log('console: ' + msg); });
  const shot = async name => { log('shot ' + name); const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${P}${name}.png`, img.toPNG()); };
  const js = code => win.webContents.executeJavaScript(`(() => { ${code}; return true; })()`);
  const val = code => win.webContents.executeJavaScript(code);
  const clickText = (sel, text) => js(`const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent.trim().includes(${JSON.stringify(text)})); if (!el) throw new Error('no ' + ${JSON.stringify(sel + ' ' + text)}); el.click()`);
  const tab = t => clickText(mobile ? '.bz-mtabs button' : '.bz-tabs button', t);
  const typeInto = (sel, text) => js(`const i = document.querySelector(${JSON.stringify(sel)}); const proto = i.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true }));`);
  const back = async () => { await val('window.__bsjHandleBack()'); await sleep(400); };
  const scrollMain = y => js(`const m = document.querySelector('.bz-main, .bz-m-main'); if (m) m.scrollTop = ${y}`);
  const step = async (name, fn) => { try { await fn(); } catch (e) { log(`error in ${name}: ${e.message}`); } };
  try {
    if (mobile) win.setContentSize(412, 915); else win.setSize(1440, 900);
    await sleep(3500);
    if (mobile) await clickText('.m-nav button', '勤怠'); else await js(`document.querySelector('.mode-switch button[title="勤怠"]').click()`);
    await sleep(3000);
    log('punch card: ' + await val(`!!document.querySelector('.bz-punch')`) + ' state: ' + await val(`(document.querySelector('.bz-state')||{}).textContent`));
    await shot('01-home');
    await step('punch', async () => {
      const label = await val(`[...document.querySelectorAll('.bz-punch-btns button')].map(b => b.textContent).join('|')`);
      log('buttons: ' + label);
      if (label.includes('出勤')) { await clickText('.bz-punch-btns button', '出勤'); await sleep(1500); log('after in: ' + await val(`document.querySelector('.bz-state').textContent`)); }
      if (member) { await clickText('.bz-punch-btns button', '休憩'); await sleep(1500); log('after break: ' + await val(`document.querySelector('.bz-state').textContent`)); await shot('02-break'); await clickText('.bz-punch-btns button', '戻る'); await sleep(1200); }
    });
    await step('sheet', async () => {
      await tab('勤務表'); await sleep(900);
      if (!member && !mobile) { await js(`const s = document.querySelector('.bz-user-pick'); const o = [...s.options].find(o => o.textContent.includes('山田')); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true }))`); await sleep(500); }
      await js(`document.querySelector('.bz-month button[aria-label="前の月"]').click()`); await sleep(500);
      log('sheet rows: ' + await val(`document.querySelectorAll('.bz-table tbody tr, .bz-mrow').length`) + ' overtime: ' + await val(`[...document.querySelectorAll('.bz-stat')].map(s => s.textContent).join(' / ')`));
      await shot('03-sheet');
      await js(`document.querySelector('.bz-month button[aria-label="次の月"]').click()`); await sleep(400);
      // 修正ダイアログ
      await js(`const r = [...document.querySelectorAll('.bz-table tbody tr.click, .bz-mrow:not(:disabled)')].filter(r => r.textContent.match(/\\d:\\d\\d/)).pop(); r.click()`); await sleep(600);
      await shot('04-daydialog');
      await back();
    });
    await step('leave', async () => {
      await tab('休暇'); await sleep(800);
      log('leave balance: ' + await val(`(document.querySelector('.bz-hero')||{}).textContent`));
      await shot('05-leave');
      await clickText('.bz-toolbar button', member ? '休暇を申請' : '休暇を登録'); await sleep(500);
      await shot('06-leavedialog');
      await back();
    });
    await step('req', async () => {
      await tab('申請'); await sleep(700);
      log('requests: ' + await val(`document.querySelectorAll('.bz-req').length`));
      await shot('07-requests');
    });
    if (!member) {
      await step('team', async () => { await tab('全員'); await sleep(700); log('team cards: ' + await val(`document.querySelectorAll('.bz-member').length`)); await shot('08-team'); });
      await step('month', async () => {
        await tab('月次集計'); await sleep(700);
        await js(`document.querySelector('.bz-month button[aria-label="前の月"]').click()`); await sleep(500);
        await shot('09-month');
      });
      await step('alerts', async () => {
        await tab('アラート'); await sleep(700);
        log('alerts: ' + await val(`[...document.querySelectorAll('.bz-alert b')].map(b => b.textContent).join(' | ')`));
        await shot('10-alerts');
      });
      await step('members', async () => {
        await tab('社員'); await sleep(1200);
        await shot('11-members');
        await clickText('.bz-mem button', '招待コード'); await sleep(900);
        log('invite code: ' + await val(`(document.querySelector('.bz-invite-code')||{}).textContent`));
        await shot('12-invite');
        await back();
      });
      await step('company', async () => { await tab('会社設定'); await sleep(700); await shot('13-company'); });
      await step('approve', async () => {
        await tab('申請'); await sleep(700);
        const before = await val(`document.querySelectorAll('.bz-req.s-pending').length`);
        await clickText('.bz-req-btns button', '承認'); await sleep(1500);
        log(`approve: pending ${before} -> ${await val(`document.querySelectorAll('.bz-req.s-pending').length`)}`);
      });
    }
    // ---- 案件 ----
    if (mobile) await clickText('.m-nav button', '案件'); else await js(`document.querySelector('.mode-switch button[title="案件"]').click()`);
    await sleep(2500);
    log('projects: ' + await val(`document.querySelectorAll('.bz-table tbody tr, .bz-pcard').length`));
    await shot('20-projects');
    await step('pdialog', async () => {
      await js(`[...document.querySelectorAll('.bz-table tbody tr, .bz-pcard')].find(r => r.textContent.includes('ECリニューアル')).click()`); await sleep(700);
      await shot('21-project-edit');
      await clickText('.bz-dialog .linkish', '1か月足す'); await sleep(200);
      await js(`const rows = document.querySelectorAll('.bz-months-row:not(.total)'); const last = rows[rows.length - 1]; const i = last.querySelectorAll('input')[1]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '500000'); i.dispatchEvent(new Event('input', { bubbles: true }));`);
      await clickText('.bz-dialog .btn-sticker', '保存'); await sleep(1500);
      log('after save dialog open: ' + await val(`!!document.querySelector('.bz-dialog')`));
    });
    await step('new', async () => {
      if (mobile) await js(`document.querySelector('.m-fab').click()`); else await clickText('.bz-bar .btn-sticker', '案件');
      await sleep(500);
      await typeInto('#pj-name', 'テスト新規案件'); await typeInto('#pj-client', 'テスト社');
      await clickText('.bz-dialog .linkish', 'まとめて'); await sleep(200);
      await typeInto('.bz-bulk input[aria-label="毎月の売上"]', '1,000,000'); await typeInto('.bz-bulk input[aria-label="毎月の原価"]', '400000');
      await clickText('.bz-bulk button', '入れる'); await sleep(200);
      await shot('22-project-new');
      await clickText('.bz-dialog .btn-sticker', '保存'); await sleep(1500);
      log('new project listed: ' + await val(`document.body.textContent.includes('テスト新規案件')`));
    });
    await step('monthly', async () => { await tab('月別'); await sleep(800); await shot('23-monthly'); await scrollMain(600); await sleep(300); await shot('24-monthly-table'); });
    await step('matrix', async () => { await tab('案件×月'); await sleep(800); await shot('25-matrix'); });
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
