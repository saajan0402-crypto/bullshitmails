import React, { useState } from 'react';
import { useBack } from '../back.js';
import { COLORS } from '../util.js';

const api = window.bsm;

export default function AccountDialog({ account, existing, needsPassword, onClose, onSaved }) {
  useBack(() => { if (existing.length > 0) onClose(); return true; });
  const editing = !!account;
  const [f, setF] = useState(() => account ? {
    ...account, password: '',
    imapHost: account.imap.host, imapPort: account.imap.port,
    smtpHost: account.smtp.host, smtpPort: account.smtp.port, smtpSecure: account.smtp.secure !== false
  } : {
    email: '', password: '', label: '', displayName: '',
    color: COLORS[existing.length % COLORS.length],
    imapHost: '', imapPort: 993, smtpHost: '', smtpPort: 465, smtpSecure: true, provider: ''
  });
  const [detect, setDetect] = useState(account ? { ok: true, text: `${account.imap.host}（受信 ${account.imap.port} / 送信 ${account.smtp.port}）` } : null);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const set = patch => setF(x => ({ ...x, ...patch }));
  const isGmail = f.provider === 'gmail' || f.provider === 'google-workspace' || /@(gmail|googlemail)\.com$/i.test(f.email);

  async function runDetect() {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email) || editing) return;
    setDetect({ ok: false, text: 'サーバーを探しています…' });
    try {
      const r = await api.detect(f.email.trim());
      if (r.unsupported || !r.imap) {
        setDetect({ ok: false, text: r.message || '自動で見つけられませんでした' });
        setAdvanced(true);
        return;
      }
      set({
        provider: r.provider, imapHost: r.imap.host, imapPort: r.imap.port,
        smtpHost: r.smtp.host, smtpPort: r.smtp.port, smtpSecure: r.smtp.secure,
        label: f.label || (r.provider === 'gmail' ? 'Gmail' : f.email.split('@')[1].split('.')[0])
      });
      const name = { gmail: 'Gmail', 'google-workspace': 'Google Workspace', xserver: 'Xserver', onamae: 'お名前.com' }[r.provider];
      setDetect({ ok: true, text: `${name ? name + '：' : ''}${r.imap.host} を見つけました（受信 ${r.imap.port} / 送信 ${r.smtp.port}）` });
    } catch (e) {
      setDetect({ ok: false, text: e.message });
      setAdvanced(true);
    }
  }

  async function save() {
    setErr('');
    if (!f.email || ((!editing || needsPassword) && !f.password)) { setErr('メールアドレスとパスワードを入力してください'); return; }
    if (!f.imapHost || !f.smtpHost) { setErr('サーバー名が未入力です（詳細設定で入力できます）'); setAdvanced(true); return; }
    setBusy(true);
    try {
      const res = await api.saveAccount({
        id: account && account.id,
        email: f.email.trim(), username: f.email.trim(),
        password: f.password.replace(isGmail ? /\s/g : /^$/, ''),
        label: f.label.trim() || f.email, displayName: f.displayName.trim(), color: f.color, provider: f.provider,
        imap: { host: f.imapHost.trim(), port: Number(f.imapPort), secure: Number(f.imapPort) === 993 },
        smtp: { host: f.smtpHost.trim(), port: Number(f.smtpPort), secure: Number(f.smtpPort) === 465 }
      });
      onSaved(res.accounts);
    } catch (e) { setErr(e.message); setBusy(false); }
  }

  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && existing.length > 0 && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="アカウント">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="dialog-title"><h2>{editing ? 'アカウントを編集' : 'アカウントを追加'}</h2><span className="marker-sticker">Plug it in.</span></div>
          <p className="sub">{needsPassword ? '設定ファイルから読み込んだアカウントです。パスワードを入れると受信を始めます（パスワードは設定ファイルに入れていません）。' : 'メールアドレスを入れると、サーバーを自動で探します。'}</p>
        </div>

        <div className="field">
          <label htmlFor="a-email">メールアドレス</label>
          <input id="a-email" type="email" value={f.email} disabled={editing} autoFocus={!editing}
            onChange={e => set({ email: e.target.value })} onBlur={runDetect} placeholder="you@example.com" />
        </div>
        {detect && <div className={'detected' + (detect.ok ? ' ok' : '')}>{detect.text}</div>}

        <div className="field">
          <label htmlFor="a-pass">{isGmail ? 'アプリパスワード（16文字）' : 'パスワード'}{editing && !needsPassword && '（変更するときだけ入力）'}</label>
          <input id="a-pass" type="password" autoFocus={!!needsPassword} value={f.password} onChange={e => set({ password: e.target.value })} autoComplete="new-password" />
          {isGmail && (
            <span className="hint">
              Gmail は通常のパスワードではなく「アプリパスワード」を使います（2段階認証が必要）。
              <button className="linkish" onClick={() => api.openExternal('https://myaccount.google.com/apppasswords')}>Googleのアプリパスワード画面を開く</button>
            </span>
          )}
        </div>

        <div className="grid2">
          <div className="field">
            <label htmlFor="a-label">タブに表示する名前</label>
            <input id="a-label" value={f.label} onChange={e => set({ label: e.target.value })} placeholder="例：仕事" />
          </div>
          <div className="field">
            <label htmlFor="a-name">送信者名（相手に見える名前）</label>
            <input id="a-name" value={f.displayName} onChange={e => set({ displayName: e.target.value })} placeholder="例：山田 太郎" />
          </div>
        </div>

        <div className="field">
          <label>色</label>
          <div className="swatches">
            {COLORS.map(c => <button key={c} className={'swatch' + (f.color === c ? ' on' : '')} style={{ background: c }} aria-label={`色 ${c}`} aria-pressed={f.color === c} onClick={() => set({ color: c })} />)}
          </div>
        </div>

        <div>
          <button className="linkish" style={{ fontSize: 13 }} onClick={() => setAdvanced(a => !a)}>{advanced ? '詳細設定を閉じる' : '詳細設定（サーバー名を手入力）'}</button>
          {advanced && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 14 }}>
              <div className="grid3">
                <div className="field"><label htmlFor="a-ih">受信サーバー（IMAP）</label><input id="a-ih" value={f.imapHost} onChange={e => set({ imapHost: e.target.value })} placeholder="sv1234.xserver.jp" /></div>
                <div className="field"><label htmlFor="a-ip">ポート</label><input id="a-ip" type="number" value={f.imapPort} onChange={e => set({ imapPort: e.target.value })} /></div>
                <div className="field"><label>&nbsp;</label><span className="hint" style={{ paddingTop: 10 }}>993 = SSL</span></div>
              </div>
              <div className="grid3">
                <div className="field"><label htmlFor="a-sh">送信サーバー（SMTP）</label><input id="a-sh" value={f.smtpHost} onChange={e => set({ smtpHost: e.target.value })} placeholder="sv1234.xserver.jp" /></div>
                <div className="field"><label htmlFor="a-sp">ポート</label><input id="a-sp" type="number" value={f.smtpPort} onChange={e => set({ smtpPort: e.target.value })} /></div>
                <div className="field"><label>&nbsp;</label><span className="hint" style={{ paddingTop: 10 }}>465 = SSL / 587 = STARTTLS</span></div>
              </div>
              <span className="hint" style={{ fontSize: 12, color: 'var(--muted)' }}>Xserver・お名前.com は、サーバーパネルの「サーバー情報」にあるホスト名（sv○○○.xserver.jp など）を入れてください。</span>
            </div>
          )}
        </div>

        <div className="dialog-foot">
          {err && <span className="err">{err}</span>}
          {existing.length > 0 && <button className="btn-ghost" onClick={onClose}>キャンセル</button>}
          <button className="btn-sticker" style={{ height: 44, padding: '0 24px', fontSize: 14 }} onClick={save} disabled={busy}>{busy ? '接続を確認中…' : '保存して接続'}</button>
        </div>
      </div>
    </div>
  );
}
