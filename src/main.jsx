import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/noto-sans-jp/400.css';
import '@fontsource/noto-sans-jp/700.css';
import '@fontsource/permanent-marker/400.css';
import '@fontsource/archivo-black/400.css';
import './styles.css';
import './mobile.css';

// スマホ（Android アプリ）では、画面より先に window.bsm（組み込みNode.jsとの橋渡し）を用意する
async function boot() {
  if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
    const { installAndroidBridge } = await import('./platform/android.js');
    await installAndroidBridge();
  }
  const { default: App } = await import('./App.jsx');
  createRoot(document.getElementById('root')).render(<App />);
}
boot();
