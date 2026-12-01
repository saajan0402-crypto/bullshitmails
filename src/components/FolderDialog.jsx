import React, { useState } from 'react';
import { useBack } from '../back.js';
import { folderDisplay } from '../util.js';

// フォルダ削除の確認。どちらを消すかを選んでから実行する
export default function FolderDialog({ folder, scopeLabel, ruleCount, onClose, onConfirm }) {
  useBack(() => { onClose(); return true; });
  const [mode, setMode] = useState('mails');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const name = folderDisplay(folder);

  async function run() {
    setBusy(true); setErr('');
    try { await onConfirm(mode); } catch (e) { setErr(e.message); setBusy(false); }
  }

  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-label={`「${name}」を削除`} style={{ width: 600 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2>「{name}」を削除</h2>
          <p className="sub">{scopeLabel}　どちらを削除するか選んでください。</p>
        </div>

        <div className="section">
          <label className={'choice' + (mode === 'mails' ? ' on' : '')}>
            <input type="radio" name="del-mode" checked={mode === 'mails'} onChange={() => setMode('mails')} />
            <span>
              <b>フォルダ内のメールだけ削除</b>
              <small>中のメールをすべてゴミ箱に移します。フォルダと振り分けルールはそのまま残ります。</small>
            </span>
          </label>
          <label className={'choice' + (mode === 'folder' ? ' on' : '')}>
            <input type="radio" name="del-mode" checked={mode === 'folder'} onChange={() => setMode('folder')} />
            <span>
              <b>フォルダと振り分けルールを削除</b>
              <small>
                フォルダを消し、中のメールは受信トレイに戻します（メールは消えません）。
                {ruleCount > 0 ? `このフォルダへ振り分けるルール ${ruleCount} 件も削除します。` : 'このフォルダへの振り分けルールはありません。'}
              </small>
            </span>
          </label>
        </div>

        <div className="warn-box">
          {mode === 'mails'
            ? 'ゴミ箱に移したメールは、ゴミ箱から元に戻せます。ゴミ箱を空にすると完全に消えます。'
            : 'フォルダの削除は元に戻せません（中のメールは受信トレイに残ります）。'}
        </div>

        <div className="dialog-foot">
          {err && <span className="err">{err}</span>}
          <button className="btn-ghost" onClick={onClose} disabled={busy}>キャンセル</button>
          <button className="btn-danger" onClick={run} disabled={busy}>
            {busy ? '処理中…' : mode === 'mails' ? 'メールをゴミ箱へ移す' : 'フォルダを削除する'}
          </button>
        </div>
      </div>
    </div>
  );
}
