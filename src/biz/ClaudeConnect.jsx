import React, { useEffect, useState } from 'react';
import { biz } from './api.js';
import { Dialog, ConfirmDialog } from './BizDialogs.jsx';

const api = window.bsm;
const fmt = iso => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

// claude.ai のチャットから BullShitProjects を見る・書き込めるようにする（カスタムコネクタ）
export default function ClaudeConnectDialog({ onClose, showToast }) {
  const [info, setInfo] = useState(null);
  const [code, setCode] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState(null);
  const load = () => biz('GET', '/api/claude/connections').then(setInfo).catch(e => setErr(e.message));
  useEffect(() => { load(); }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  // つないだら一覧に出るので、コードを出している間はときどき読み直す
  useEffect(() => { if (!code) return undefined; const t = setInterval(load, 4000); return () => clearInterval(t); }, [code]);
  const left = code ? Math.max(0, Math.floor((Date.parse(code.expiresAt) - now) / 1000)) : 0;
  const issue = async () => {
    setBusy(true); setErr('');
    try { setCode(await biz('POST', '/api/claude/code')); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const copy = t => { api.copy(t); showToast('コピーしました'); };
  const url = (info && info.url) || (code && code.url) || '';
  const n = info ? info.connections.length : 0;

  if (confirm) {
    return <ConfirmDialog title="この Claude との接続を解除しますか？" body={`${confirm.name}（${fmt(confirm.createdAt)} につないだもの）。解除すると、その Claude からは案件を見たり書き込んだりできなくなります。もう一度つなぐには接続コードを発行し直してください。`}
      okLabel="解除する" danger onClose={() => setConfirm(null)}
      onOk={async () => { try { await biz('DELETE', `/api/claude/connections/${confirm.id}`); showToast('接続を解除しました'); load(); } catch (e) { showToast(e.message); } }} />;
  }
  return (
    <Dialog title="Claude とつなぐ" sticker="Claude" onClose={onClose} wide
      sub="claude.ai のチャットで「この資金繰りを案件に書き込んで」「今年度の利益を見て」と頼めるようになります。Claude はあなたと同じ権限で操作し、書き込みは記録に残ります。"
      foot={<>{err && <span className="err">{err}</span>}<button className="btn-ghost" onClick={onClose}>閉じる</button></>}>
      <ol className="cc-steps">
        <li>
          <b>claude.ai でコネクタを追加</b>
          <span>設定（Customize）→「コネクタ」→「＋」→「カスタムコネクタを追加」。名前は「BullShitProjects」、URL に下を貼って「追加」。</span>
          <div className="cc-url"><code>{url || '読み込み中…'}</code>{url && <button className="btn" onClick={() => copy(url)}>コピー</button>}</div>
          <small className="hint">Team / Enterprise プランでは、組織のオーナーがここを設定します。</small>
        </li>
        <li>
          <b>「連携」を押して、接続コードを入れる</b>
          <span>ブラウザで BullShitProjects の画面が開いたら、ここで発行した接続コードを入れて「許可してつなぐ」。</span>
          {code && left > 0 ? (
            <div className="cc-code">
              <span className="cc-code-v">{code.code}</span>
              <button className="btn" onClick={() => copy(code.code)}>コピー</button>
              <small>あと {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}・1回だけ使えます</small>
            </div>
          ) : (
            <button className="btn-sticker" onClick={issue} disabled={busy}>{code ? '期限が切れました。もう一度発行' : '接続コードを発行'}</button>
          )}
        </li>
        <li>
          <b>チャットで頼む</b>
          <span>例：「この資金繰りの計算を Anomasala の案件に月ごとに書き込んで」「BullShitProjects で今年度の粗利を区分ごとに見て」「先月の制作案件の利益は？」</span>
        </li>
      </ol>
      <div className="cc-list">
        <div className="bz-panel-head"><h3>つないでいる Claude {n > 0 && <small>{n}</small>}</h3></div>
        {info && n === 0 && <div className="bz-muted">まだつないでいません</div>}
        {info && info.connections.map(c => (
          <div key={c.id} className="cc-row">
            <span><b>{c.name || 'Claude'}</b><small>{fmt(c.createdAt)} につなぐ{c.lastUsed ? `・最後に使った ${fmt(c.lastUsed)}` : ''}</small></span>
            <button className="linkish" onClick={() => setConfirm(c)}>解除</button>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
