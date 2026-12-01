// スマホの「戻る」ボタン：あとから開いた画面（ダイアログ・メニュー）から順に閉じる
import { useEffect, useRef } from 'react';

const stack = [];

/** handler が true を返したら「戻る」を使い切ったとみなす。active=false のあいだは登録しない */
export function useBack(handler, active = true) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!active) return undefined;
    const entry = { ref };
    stack.push(entry);
    return () => { const i = stack.indexOf(entry); if (i >= 0) stack.splice(i, 1); };
  }, [active]);
}

export function handleBack() {
  for (let i = stack.length - 1; i >= 0; i--) {
    try { if (stack[i].ref.current()) return true; } catch (e) { /* 次へ */ }
  }
  return false;
}

window.__bsjHandleBack = handleBack;
