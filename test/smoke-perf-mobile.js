'use strict';
// スマホ画面で、CPUを4倍遅くして（スマホ相当）重さを測る
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/perf.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 150000);
  const val = code => win.webContents.executeJavaScript(code);
  try {
    win.setContentSize(412, 915);
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setCPUThrottlingRate', { rate: 4 });
    for (let i = 0; i < 300; i++) { if (await val(`document.querySelectorAll('.m-row').length`) > 50) break; await sleep(100); }
    log('rows: ' + await val(`document.querySelectorAll('.m-row').length`));
    await sleep(6000);
    // 再描画（5秒ごとの時計・接続状態の更新と同じく、画面全体が描き直される）20回
    const r = await val(`(async () => {
      const b = document.querySelector('.m-chip-btn'); const t = performance.now();
      for (let i = 0; i < 20; i++) { b.click(); await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0))); }
      return performance.now() - t;
    })()`);
    log('20 re-renders (toggle unread filter, phone speed): ' + Math.round(r) + 'ms  → 1回 ' + Math.round(r / 20) + 'ms');
    // 接続状態の更新（受信のたびに届く）を20回：画面全体の描き直しにかかったCPU時間
    const dbg = win.webContents.debugger;
    await dbg.sendCommand('Performance.enable');
    const metric = async () => Object.fromEntries((await dbg.sendCommand('Performance.getMetrics')).metrics.map(x => [x.name, x.value]));
    const m0 = await metric();
    for (let i = 0; i < 20; i++) { win.webContents.send('status', { accountId: 'a1', state: 'idle', unseen: 5 + (i % 3), lastSync: new Date().toISOString() }); await sleep(150); }
    await sleep(500);
    const m1 = await metric();
    log('20 status updates: script ' + Math.round((m1.ScriptDuration - m0.ScriptDuration) * 1000) + 'ms, layout ' + Math.round((m1.LayoutDuration - m0.LayoutDuration) * 1000) + 'ms, total task ' + Math.round((m1.TaskDuration - m0.TaskDuration) * 1000) + 'ms');
    // 長いタスク（50ms超）の観測：何もしない20秒
    const lt = await val(`new Promise(res => { const list = []; const o = new PerformanceObserver(l => l.getEntries().forEach(e => list.push(Math.round(e.duration)))); o.observe({ entryTypes: ['longtask'] }); setTimeout(() => { o.disconnect(); res(list); }, 20000); })`);
    log('long tasks while idle 20s (ms): ' + JSON.stringify(lt));
    // スクロールのなめらかさ：フレーム時間
    const fr = await val(`(async () => {
      const el = document.querySelector('.m-list'); const times = []; let last = performance.now();
      for (let i = 0; i < 60; i++) { el.scrollTop += 40; await new Promise(r => requestAnimationFrame(r)); const n = performance.now(); times.push(n - last); last = n; }
      times.sort((a, b) => a - b); return { median: Math.round(times[30]), p90: Math.round(times[54]), max: Math.round(times[59]) };
    })()`);
    log('scroll frame ms: ' + JSON.stringify(fr));
  } catch (e) { log('error ' + (e && e.stack || e)); }
  clearTimeout(guard);
  app.exit(0);
};
