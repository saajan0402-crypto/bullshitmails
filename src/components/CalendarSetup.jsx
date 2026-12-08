import React, { useEffect, useState } from 'react';

const api = window.bsm;

// Googleカレンダーの接続設定（クライアント登録 → Googleでログイン）
export default function CalendarSetup({ status, onStatus, compact }) {
  const [clientId, setClientId] = useState(status.clientId || '');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [err, setErr] = useState('');
  const [company, setCompany] = useState(null); // 会社のサーバーに Google 連携の設定があるか
  const [manual, setManual] = useState(false);
  useEffect(() => {
    (async () => {
      try {
        const b = await api.biz.status();
        if (!b.connected) return setCompany(false);
        const r = await api.biz.request('GET', '/api/google-client/status');
        setCompany(r.status === 200 && r.data.shared);
      } catch (e) { setCompany(false); }
    })();
  }, []);
  async function useCompany() {
    setErr(''); setWaiting(true);
    try { const st = await api.gcal.useCompany(); onStatus(st); onStatus(await api.gcal.signIn()); } catch (e) { setErr(e.message); }
    setWaiting(false);
  }

  async function saveClient() {
    setErr(''); setBusy(true);
    try { onStatus(await api.gcal.saveClient(clientId, secret)); setSecret(''); } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  async function signIn() {
    setErr(''); setWaiting(true);
    try { onStatus(await api.gcal.signIn()); } catch (e) { setErr(e.message); }
    setWaiting(false);
  }

  if (status.connected && !status.needsReauth) {
    return (
      <div className="row-card">
        <span className="dot" style={{ background: 'var(--ok)', width: 10, height: 10 }} />
        <div className="grow"><b>{status.email || 'Googleアカウント'} に接続中</b><small>予定の表示・作成・編集ができます</small></div>
        <button className="btn danger" onClick={async () => { if (window.confirm('Googleカレンダーとの接続を解除しますか？（Google側の予定は消えません）')) onStatus(await api.gcal.signOut()); }}>接続を解除</button>
      </div>
    );
  }

  return (
    <div className={'gsetup' + (compact ? ' compact' : '')}>
      {status.needsReauth && <div className="warn-box">Googleのログインが切れました。もう一度「Googleでログイン」を押してください。</div>}
      {!status.configured && company && !manual ? (
        <div className="section">
          <div className="detected ok">会社でGoogleカレンダーの連携が用意されています。あなたの Google アカウントでログインすると、自分のカレンダーが表示されます。</div>
          <ol className="steps">
            <li><b>「Googleでログイン」を押す</b><span>ブラウザが開くので、カレンダーを使う Google アカウントを選んで許可します。</span></li>
            <li><b>「このアプリは Google で確認されていません」と出たら</b><span>「詳細」→「（安全ではないページ）に移動」で進めます。会社用のアプリのため表示されます。</span></li>
          </ol>
          <div className="dialog-foot">
            {err && <span className="err">{err}</span>}
            {waiting
              ? <><span className="hint" style={{ fontSize: 13, color: 'var(--muted)' }}>ブラウザでログインして許可してください…</span><button className="btn-ghost" onClick={() => api.gcal.cancelSignIn()}>中止</button></>
              : <><button className="btn-ghost" onClick={() => setManual(true)}>自分で設定する</button><button className="btn-sticker" style={{ height: 44 }} onClick={useCompany}>Googleでログイン</button></>}
          </div>
        </div>
      ) : !status.configured ? (<>
        <ol className="steps">
          <li><b>Google Cloud でアプリ用の鍵を作る</b><span>プロジェクトを作り、Google Calendar API を有効にして、「OAuth クライアントID（デスクトップアプリ）」を作成します。<button className="linkish" onClick={() => api.openExternal('https://console.cloud.google.com/apis/credentials')}>Google Cloud を開く</button></span></li>
          <li><b>クライアントIDとシークレットをここに貼る</b><span>どちらもあなた専用の値です。パソコンの中に暗号化して保存し、外には送りません。</span></li>
          <li><b>「Googleでログイン」</b><span>ブラウザが開くので、カレンダーを使う Gmail のアカウントを選んで許可します。</span></li>
        </ol>
        <div className="field">
          <label htmlFor="g-id">クライアントID</label>
          <input id="g-id" value={clientId} onChange={e => setClientId(e.target.value)} placeholder="1234567890-xxxx.apps.googleusercontent.com" />
        </div>
        <div className="field">
          <label htmlFor="g-secret">クライアントシークレット</label>
          <input id="g-secret" type="password" value={secret} onChange={e => setSecret(e.target.value)} placeholder="GOCSPX-…" autoComplete="off" />
        </div>
        <div className="dialog-foot">
          {err && <span className="err">{err}</span>}
          <button className="btn-sticker" style={{ height: 44 }} onClick={saveClient} disabled={busy || !clientId || !secret}>{busy ? '保存中…' : '保存する'}</button>
        </div>
      </>) : (
        <div className="section">
          <div className="detected ok">クライアントIDは登録済みです（{status.clientId.slice(0, 18)}…）。</div>
          <div className="dialog-foot">
            {err && <span className="err">{err}</span>}
            {waiting
              ? <><span className="hint" style={{ fontSize: 13, color: 'var(--muted)' }}>ブラウザでログインして許可してください…</span><button className="btn-ghost" onClick={() => api.gcal.cancelSignIn()}>中止</button></>
              : <><button className="btn-ghost" onClick={async () => { onStatus({ ...status, configured: false }); }}>IDを入れ直す</button>
                {company && <button className="btn" onClick={useCompany}>会社の設定に切り替える</button>}
                <button className="btn-sticker" style={{ height: 44 }} onClick={signIn}>Googleでログイン</button></>}
          </div>
        </div>
      )}
    </div>
  );
}
