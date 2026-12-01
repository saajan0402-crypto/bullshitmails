// 実行環境：PC（Electron）かスマホ（Android アプリ）か。?mobile を付けるとPC上でもスマホ画面で確認できる
export const NATIVE = !!(window.bsm && window.bsm.platform === 'android');
export const MOBILE = NATIVE || /[?&]mobile\b/.test(window.location.search);
if (MOBILE) document.documentElement.classList.add('mobile');
