'use strict';
// 画面のスクリーンショットを撮って確認する（BSM_SMOKE=1 のときだけ読み込まれる）
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));

module.exports = async (win, app) => {
  const out = process.env.BSM_SHOTS || '/tmp/shots';
  fs.mkdirSync(out, { recursive: true });
  const log = m => fs.appendFileSync(out + '/smoke.log', m + '\n');
  const guard = setTimeout(() => { log('timeout'); app.exit(1); }, 60000);
  try {
    win.setSize(1440, 900);
    const shot = async name => { log('shot ' + name); const img = await win.webContents.capturePage(); fs.writeFileSync(`${out}/${name}.png`, img.toPNG()); };
    const js = code => win.webContents.executeJavaScript(`(() => { ${code}; return true; })()`);
    const val = code => win.webContents.executeJavaScript(code);
    await sleep(4500);

    // Gmail タブ、メールを開く（ライト）
    await js(`[...document.querySelectorAll('.tab')].find(t => t.textContent.includes('Gmail')).click()`);
    await sleep(2000);
    await js(`[...document.querySelectorAll('.item')].find(i => i.textContent.includes('請求')).click()`);
    await sleep(1800);
    await shot('1-light');

    // ナイトモード
    await js(`document.querySelector('.theme-switch button[aria-label="ナイトモード"]').click()`);
    await sleep(800);
    log('theme attr: ' + await val(`document.documentElement.dataset.theme`));
    await shot('2-dark');
    await js(`[...document.querySelectorAll('.item')].find(i => i.textContent.includes('打ち合わせ')).click()`);
    await sleep(1500);
    await shot('3-dark-text');

    // ドラッグ＆ドロップ：「保管」を「クライアント」の中へ
    await js(`
      const rows = [...document.querySelectorAll('.tree-row')];
      const src = rows.find(r => r.querySelector('.tree-label')?.textContent === '保管');
      const dst = rows.find(r => r.querySelector('.tree-label')?.textContent === 'クライアント');
      window.__dt = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.__dt }));
      window.__dst = dst`);
    await sleep(200);
    await js(`window.__dst = [...document.querySelectorAll('.tree-row')].find(r => r.querySelector('.tree-label')?.textContent === 'クライアント');
      window.__dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.__dt }))`);
    await sleep(300);
    await shot('4-dragging');
    await js(`const d = [...document.querySelectorAll('.tree-row')].find(r => r.querySelector('.tree-label')?.textContent === 'クライアント');
      d.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__dt }))`);
    await sleep(2500);
    await shot('5-after-move');
    log('tree: ' + await val(`[...document.querySelectorAll('.tree-row')].map(r => r.style.paddingLeft + ':' + r.innerText.trim()).join(' | ')`));
    await js(`document.querySelector('.theme-switch button[aria-label^="自動"]').click()`);
    await sleep(500);
    log('auto theme attr: ' + await val(`document.documentElement.dataset.theme`));
  } catch (e) {
    log('error ' + (e && e.stack || e));
  }
  clearTimeout(guard);
  app.exit(0);
};
