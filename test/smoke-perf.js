'use strict';
// 動作の重さを測る：起動から一覧表示まで・何もしていないときのCPU・メモリ・フォルダ切り替え
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/perf.log', m + '\n');
  const t0 = Date.now();
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 120000);
  const val = code => win.webContents.executeJavaScript(code);
  try {
    win.setSize(1440, 900);
    // 一覧が出るまで
    for (let i = 0; i < 200; i++) { if (await val(`document.querySelectorAll('.list-item, .msg, [data-uid], .row').length`) > 50) break; await sleep(100); }
    log('first list rows: ' + await val(`document.querySelectorAll('.list-item, .msg, [data-uid], .row').length`) + ' after ' + (Date.now() - t0) + 'ms');
    await sleep(8000);
    // 何もしていない30秒のCPU（描画プロセス）
    const pid = win.webContents.getOSProcessId();
    const cpu = () => { const f = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' '); return (Number(f[11]) + Number(f[12])) / 100; };
    const c0 = cpu(); const w0 = Date.now();
    await sleep(30000);
    const c1 = cpu();
    log(`idle renderer CPU: ${((c1 - c0) / ((Date.now() - w0) / 1000) * 100).toFixed(2)}%  (${(c1 - c0).toFixed(2)}s CPU in 30s)`);
    const mem = app.getAppMetrics().map(m => `${m.type}:${Math.round(m.memory.workingSetSize / 1024)}MB`).join(' ');
    log('memory: ' + mem);
    // 再描画1回の重さ：状態の更新（接続状態のイベント）を20回送って時間を測る
    const r = await val(`(async () => {
      const t = performance.now();
      for (let i = 0; i < 20; i++) { document.querySelector('.mode-switch button[aria-label="メール"]').click(); await new Promise(r => requestAnimationFrame(() => r())); }
      return performance.now() - t;
    })()`);
    log('20 forced re-renders (click current mode): ' + Math.round(r) + 'ms');
    // フォルダ切り替え（受信トレイ⇄アーカイブ）
    const sw = await val(`(async () => {
      const rows = [...document.querySelectorAll('.tree-row, .folder-row, [role=treeitem]')];
      const a = rows.find(r => r.textContent.includes('アーカイブ')), b = rows.find(r => r.textContent.includes('受信トレイ'));
      if (!a || !b) return 'no folders';
      const t = performance.now();
      for (let i = 0; i < 5; i++) { a.click(); await new Promise(r => setTimeout(r, 60)); b.click(); await new Promise(r => setTimeout(r, 60)); }
      await new Promise(r => requestAnimationFrame(() => r()));
      return Math.round(performance.now() - t - 600) + 'ms (10 switches, waits excluded)';
    })()`);
    log('folder switching: ' + sw);
    log('dom nodes: ' + await val(`document.getElementsByTagName('*').length`));
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
