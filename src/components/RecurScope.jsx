import React, { useState } from 'react';

// 繰り返し予定を変える・消すときに「どこまで」を選ぶ（Googleカレンダーと同じ3択）
export const SCOPES = [
  { id: 'this', label: 'この予定のみ' },
  { id: 'following', label: 'これ以降のすべての予定' },
  { id: 'all', label: 'すべての予定' }
];

export function ScopeChoice({ action = 'save', onChoose, onBack, busy }) {
  const [v, setV] = useState('this');
  const verb = action === 'delete' ? '削除' : '変更';
  return (
    <div className="scope-choice">
      <div className="scope-q">繰り返しの予定です。どの予定を{verb}しますか？</div>
      <div className="scope-opts" role="radiogroup" aria-label={`${verb}する範囲`}>
        {SCOPES.map(s => (
          <label key={s.id} className={'scope-opt' + (v === s.id ? ' on' : '')}>
            <input type="radio" name="recur-scope" value={s.id} checked={v === s.id} onChange={() => setV(s.id)} />
            {s.label}
          </label>
        ))}
      </div>
      <div className="dialog-foot">
        <button className="btn-ghost" onClick={onBack} disabled={busy}>戻る</button>
        <button className={action === 'delete' ? 'btn-danger' : 'btn-sticker'} style={action === 'delete' ? undefined : { height: 44 }} onClick={() => onChoose(v)} disabled={busy}>
          {busy ? '処理中…' : `OK（${SCOPES.find(s => s.id === v).label}を${verb}）`}
        </button>
      </div>
    </div>
  );
}

/** ドラッグで動かしたときなどに出す、小さな単独ダイアログ */
export function ScopeDialog({ title, action, onChoose, onCancel }) {
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onCancel()}>
      <div className="dialog" style={{ width: 420 }} role="dialog" aria-modal="true" aria-label="繰り返しの予定"
        onKeyDown={e => { if (e.key === 'Escape') onCancel(); }}>
        <div className="dialog-title"><h2>{title}</h2></div>
        <ScopeChoice action={action} onChoose={onChoose} onBack={onCancel} />
      </div>
    </div>
  );
}
