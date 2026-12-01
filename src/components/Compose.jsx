import React, { useEffect, useRef, useState } from 'react';
import { useBack } from '../back.js';
import { IconClip, IconX } from './Icons.jsx';
import { fmtSize } from '../util.js';

const api = window.bsm;

export default function Compose({ draft, accounts, onClose, onSent }) {
  const [d, setD] = useState({ ...draft, accountId: draft.accountId || (accounts[0] && accounts[0].id) });
  const [showCc, setShowCc] = useState(!!draft.cc);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const bodyRef = useRef(null);
  const toRef = useRef(null);

  useEffect(() => {
    if (draft.to) { if (bodyRef.current) { bodyRef.current.focus(); bodyRef.current.setSelectionRange(0, 0); bodyRef.current.scrollTop = 0; } }
    else if (toRef.current) toRef.current.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const set = patch => setD(x => ({ ...x, ...patch }));
  const dirty = d.to || d.subject || (d.text && d.text !== draft.text) || files.length;

  async function send() {
    setErr('');
    if (!d.to.trim() && !(d.cc || '').trim()) { setErr('宛先を入力してください'); return; }
    if (!d.subject.trim() && !window.confirm('件名が空です。このまま送信しますか？')) return;
    setBusy(true);
    try {
      // PC版はファイルの場所、スマホ版は中身（base64）を渡す
      await api.send(d.accountId, { ...d, attachments: files.map(f => (f.base64 ? { name: f.name, base64: f.base64 } : f.path)) });
      onSent();
    } catch (e) { setErr(e.message); setBusy(false); }
  }

  function close() {
    if (dirty && !window.confirm('書きかけのメールを破棄しますか？')) return;
    onClose();
  }
  useBack(() => { close(); return true; });

  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && close()}>
      <div className="dialog compose" role="dialog" aria-modal="true" aria-label="メールを書く"
        onKeyDown={e => { if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); send(); } if (e.key === 'Escape') close(); }}>
        <div className="dialog-title" style={{ justifyContent: 'space-between' }}>
          <h2>{d.subject ? d.subject : '新規メール'}</h2>
          <button className="icon-btn" aria-label="閉じる" onClick={close}><IconX size={18} /></button>
        </div>
        <div>
          <div className="line">
            <label htmlFor="c-from">差出人</label>
            <select id="c-from" value={d.accountId} onChange={e => set({ accountId: e.target.value })}>
              {accounts.map(a => <option key={a.id} value={a.id}>{a.displayName ? `${a.displayName} <${a.email}>` : a.email}</option>)}
            </select>
          </div>
          <div className="line">
            <label htmlFor="c-to">宛先</label>
            <input id="c-to" ref={toRef} value={d.to} onChange={e => set({ to: e.target.value })} placeholder="複数はカンマ区切り" />
            {!showCc && <button className="linkish" style={{ fontSize: 12 }} onClick={() => setShowCc(true)}>CC/BCC</button>}
          </div>
          {showCc && (
            <>
              <div className="line"><label htmlFor="c-cc">CC</label><input id="c-cc" value={d.cc || ''} onChange={e => set({ cc: e.target.value })} /></div>
              <div className="line"><label htmlFor="c-bcc">BCC</label><input id="c-bcc" value={d.bcc || ''} onChange={e => set({ bcc: e.target.value })} /></div>
            </>
          )}
          <div className="line">
            <label htmlFor="c-subj">件名</label>
            <input id="c-subj" value={d.subject} onChange={e => set({ subject: e.target.value })} />
          </div>
        </div>
        <textarea ref={bodyRef} aria-label="本文" value={d.text} onChange={e => set({ text: e.target.value })} />
        {draft.note && <div className="detected">{draft.note}</div>}
        {files.length > 0 && (
          <div className="attachments">
            {files.map((f, i) => (
              <span key={f.path || f.name + i} className="att"><IconClip size={14} /><span>{f.name}</span><small>{fmtSize(f.size)}</small>
                <button className="linkish" aria-label={`${f.name} を外す`} onClick={() => setFiles(fs => fs.filter((_, j) => j !== i))}><IconX size={12} /></button>
              </span>
            ))}
          </div>
        )}
        <div className="dialog-foot">
          {err && <span className="err">{err}</span>}
          <button className="btn-ghost" onClick={async () => { const picked = await api.pickFiles(); setFiles(fs => [...fs, ...picked.filter(p => !fs.some(f => (f.path || f.name) === (p.path || p.name)))]); }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><IconClip size={15} />添付</span>
          </button>
          <button className="btn-primary" onClick={send} disabled={busy} title="Ctrl+Enter で送信">{busy ? '送信中…' : '送信'}</button>
        </div>
      </div>
    </div>
  );
}
