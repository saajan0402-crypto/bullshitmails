import React, { useState } from 'react';
import { refreshSession } from './api.js';

// 会社用サーバーへの接続（BullShitTimecards / BullShitProjects 共通）
// 1) URLを確かめる → 2) まだ誰もいなければ「管理者として始める」、いれば「招待コードで参加」
export default function BizSetup({ status, lost, title }) {
  const [url, setUrl] = useState((status && status.baseUrl) || '');
  const [step, setStep] = useState(status && status.baseUrl ? 'checking-skip' : 'url');
  const [ready, setReady] = useState(null);
  const [form, setForm] = useState({ name: '', companyName: '', code: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const check = async () => {
    setBusy(true); setErr('');
    try {
      const r = await window.bsm.biz.check(url);
      setUrl(r.baseUrl); setReady(r.ready); setStep(r.ready ? 'join' : 'setup');
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const submit = async () => {
    setBusy(true); setErr('');
    try {
      if (step === 'setup') await window.bsm.biz.setup(url, { name: form.name.trim(), companyName: form.companyName.trim() });
      else await window.bsm.biz.join(url, form.code);
      await refreshSession();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const curStep = step === 'checking-skip' ? 'url' : step;
  return (
    <div className="bz-setup-wrap">
      <div className="card bz-setup">
        <div className="dialog-title"><span className="marker-sticker">{title}</span><h2>会社のサーバーにつなぐ</h2></div>
        {lost && <p className="bz-warn">この端末の登録が取り消されたか、アカウントが無効になりました。管理者に招待コードをもらって、もう一度つないでください。</p>}
        <p className="sub">出退勤と案件は、会社のみんなで共有するサーバー（Cloudflare）に保存します。管理者が用意したサーバーのURLを入れてください。</p>

        <div className="field">
          <label htmlFor="bz-url">サーバーのURL</label>
          <input id="bz-url" value={url} onChange={e => { setUrl(e.target.value); setStep('url'); }} placeholder="https://bullshitjobs-biz.○○.workers.dev" autoComplete="off" spellCheck={false}
            onKeyDown={e => { if (e.key === 'Enter' && curStep === 'url') check(); }} />
        </div>

        {curStep === 'url' && (
          <div className="dialog-foot">{err && <span className="err">{err}</span>}<button className="btn-sticker" disabled={busy || !url.trim()} onClick={check}>{busy ? '確かめています…' : '次へ'}</button></div>
        )}

        {curStep === 'setup' && (
          <>
            <div className="bz-note"><b>はじめての設定です。</b>あなたがこの会社の<b>管理者</b>になります。社員は、あとで管理者が発行する招待コードで参加します。</div>
            <div className="grid2">
              <div className="field"><label htmlFor="bz-co">会社名</label><input id="bz-co" value={form.companyName} onChange={e => set('companyName', e.target.value)} placeholder="株式会社○○" /></div>
              <div className="field"><label htmlFor="bz-name">あなたの名前</label><input id="bz-name" value={form.name} onChange={e => set('name', e.target.value)} placeholder="山田 太郎" /></div>
            </div>
            <div className="dialog-foot">{err && <span className="err">{err}</span>}<button className="btn-sticker" disabled={busy || !form.name.trim()} onClick={submit}>{busy ? '設定しています…' : '管理者として始める'}</button></div>
          </>
        )}

        {curStep === 'join' && ready && (
          <>
            <div className="field">
              <label htmlFor="bz-code">招待コード</label>
              <input id="bz-code" className="bz-code" value={form.code} onChange={e => set('code', e.target.value.toUpperCase())} placeholder="ABCDE-FGH23" autoComplete="off" spellCheck={false}
                onKeyDown={e => { if (e.key === 'Enter') submit(); }} />
              <span className="hint">管理者が「社員」画面で発行した10文字のコードです（7日間有効・1回だけ使えます）。スマホとPCで使うときは、端末ごとに発行してもらってください。</span>
            </div>
            <div className="dialog-foot">{err && <span className="err">{err}</span>}<button className="btn-sticker" disabled={busy || form.code.replace(/[^A-Z0-9]/gi, '').length !== 10} onClick={submit}>{busy ? '登録しています…' : 'この端末を登録'}</button></div>
          </>
        )}
      </div>
    </div>
  );
}
