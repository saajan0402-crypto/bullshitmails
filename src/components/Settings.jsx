import React, { useEffect, useState } from 'react';
import { useBack } from '../back.js';
import { MOBILE, NATIVE } from '../platform.js';

const api = window.bsm;
import { IconX, IconUp, IconDown } from './Icons.jsx';
import { folderColor, folderDisplay, sinceText } from '../util.js';
import CalendarSetup from './CalendarSetup.jsx';
import { TodoSetup } from '../todo/TodoView.jsx';

const LABELS = { from: '差出人', fromDomain: 'ドメイン', fromName: '差出人名', subject: '件名', to: '宛先' };

function Switch({ checked, onChange, label }) {
  return (
    <label className="switch" aria-label={label}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span />
    </label>
  );
}

function updateText(u, packaged) {
  if (NATIVE) {
    if (!u) return '';
    if (u.state === 'available') return `v${u.version} が出ています。ダウンロードしてインストールしてください`;
    if (u.state === 'checking') return '新しいバージョンを確認しています…';
    if (u.state === 'latest') return '最新バージョンです';
    if (u.state === 'error') return `確認できませんでした：${u.message || ''}`;
    return '起動時に新しいバージョンを確認します';
  }
  if (!packaged) return '開発版のため自動更新はオフです';
  if (!u) return '';
  switch (u.state) {
    case 'checking': return '新しいバージョンを確認しています…';
    case 'downloading': return `v${u.version} をダウンロード中…${u.percent ? ` ${u.percent}%` : ''}`;
    case 'ready': return `v${u.version} の準備ができました`;
    case 'latest': return '最新バージョンです（自動で4時間ごとに確認しています）';
    case 'error': return `確認できませんでした：${u.message || ''}`;
    default: return '起動時と4時間ごとに自動で確認します';
  }
}

function stateText(s) {
  if (!s) return '未接続';
  return { online: `接続中・${s.lastChecked ? sinceText(s.lastChecked) + 'に確認' : ''}`, connecting: '接続しています…', offline: '切断（再接続を試みています）', error: 'エラー', idle: '待機中', 'needs-password': 'パスワードの入力が必要です（「編集」から入力）' }[s.state] || s.state;
}

// 設定の書き出し・読み込み（パスワードやGoogleのシークレットは入れない）
function ConfigCard({ onImported }) {
  const [msg, setMsg] = useState('');
  async function doExport() {
    setMsg('');
    try { const r = await api.exportConfig(); if (r) setMsg(`書き出しました：アカウント ${r.accounts} 件・ルール ${r.rules} 件${r.path ? `（${r.path}）` : ''}`); } catch (e) { setMsg(`書き出せませんでした：${e.message}`); }
  }
  async function doImport() {
    setMsg('');
    try {
      const r = await api.importConfig();
      if (!r) return;
      setMsg(`読み込みました：アカウント ${r.accountCount} 件・ルール ${r.ruleCount} 件${r.needsPassword ? '。各アカウントのパスワードを入れてください' : ''}`);
      if (onImported) onImported(r);
    } catch (e) { setMsg(`読み込めませんでした：${e.message}`); }
  }
  return (
    <div className="row-card wrap">
      <div className="grow">
        <b>設定の書き出し・読み込み</b>
        <small>{MOBILE ? 'PC版で書き出したファイルを読み込むと、アカウント・振り分けルール・表示設定を引き継げます。' : 'スマホ版に引き継ぐためのファイルを作ります。'}パスワードとGoogleのシークレットは含めません。</small>
        {msg && <small className="ok-text">{msg}</small>}
      </div>
      <div className="row-actions">
        <button className="btn" onClick={doExport}>書き出す</button>
        <button className="btn" onClick={doImport}>読み込む</button>
      </div>
    </div>
  );
}

// スマホ：アプリを閉じても受信を続ける（常駐）の状態
function BackgroundCard() {
  const [st, setSt] = useState(null);
  const refresh = () => api.native.status().then(setSt).catch(() => {});
  useEffect(() => { refresh(); const t = setInterval(refresh, 3000); return () => clearInterval(t); }, []);
  if (!st) return null;
  return (
    <div className="row-card wrap">
      <div className="grow">
        <b>アプリを閉じても受信を続ける</b>
        <small>通知欄に「受信待機中」を出したまま接続を保ちます。認証コードがすぐ届きます。</small>
        <small>{st.service ? '● 常駐中' : '○ 停止中'}{st.notifications ? '' : '・通知が許可されていません'}{st.batteryExempt ? '・電池の最適化：対象外' : '・電池の最適化：対象（遅れることがあります）'}</small>
      </div>
      <div className="row-actions">
        {!st.notifications && <button className="btn" onClick={() => api.native.requestNotifications().then(refresh)}>通知を許可</button>}
        {!st.batteryExempt && <button className="btn" onClick={() => api.native.requestBatteryExemption().then(refresh)}>最適化の対象から外す</button>}
      </div>
    </div>
  );
}

export default function Settings(p) {
  useBack(() => { p.onClose(); return true; });
  const { tab, onTab, accounts, statuses, rules, settings } = p;
  const accName = id => { const a = accounts.find(x => x.id === id); return a ? a.label || a.email : '(削除済み)'; };

  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && p.onClose()}>
      <div className="dialog settings" role="dialog" aria-modal="true" aria-label="設定">
        <div className="dialog-title" style={{ justifyContent: 'space-between' }}>
          <h2>設定</h2>
          <button className="icon-btn" aria-label="閉じる" onClick={p.onClose}><IconX size={18} /></button>
        </div>
        <div className="settings-tabs">
          {[['accounts', 'アカウント'], ['rules', '振り分けルール'], ['calendar', 'カレンダー'], ['todo', 'Todo&Memo'], ['general', '一般']].map(([k, l]) => (
            <button key={k} className={'tab' + (tab === k ? ' active' : '')} onClick={() => onTab(k)}>{l}</button>
          ))}
        </div>

        {tab === 'accounts' && (
          <div className="section">
            {accounts.map((a, i) => {
              const s = statuses[a.id];
              return (
                <div key={a.id} className="row-card">
                  <span className="dot" style={{ background: a.color, width: 12, height: 12 }} />
                  <div className="grow">
                    <b>{a.label || a.email}</b>
                    <small>{a.email}・{a.imap.host}</small>
                    {s && s.lastError ? <span className="err">{s.lastError}</span> : <small>{stateText(s)}</small>}
                  </div>
                  <button className="icon-btn" aria-label="上へ" disabled={i === 0} onClick={() => p.onMoveAccount(a, -1)}><IconUp size={16} /></button>
                  <button className="icon-btn" aria-label="下へ" disabled={i === accounts.length - 1} onClick={() => p.onMoveAccount(a, 1)}><IconDown size={16} /></button>
                  <button className="btn" onClick={() => p.onEditAccount(a)}>編集</button>
                  <button className="btn danger" onClick={() => p.onRemoveAccount(a)}>外す</button>
                </div>
              );
            })}
            <button className="nav-add" style={{ alignSelf: 'flex-start' }} onClick={p.onAddAccount}>＋ アカウントを追加</button>
          </div>
        )}

        {tab === 'rules' && (
          <div className="section">
            {rules.length === 0 && <div className="detected">まだルールはありません。メールを開いて「振り分けを作る」を押すと、そのメールから作れます。</div>}
            {rules.length > 1 && <span className="hint" style={{ fontSize: 12, color: 'var(--muted)' }}>上にあるルールが優先されます。</span>}
            {rules.map((r, i) => (
              <div key={r.id} className={'row-card' + (r.enabled ? '' : ' off')}>
                <Switch checked={r.enabled} onChange={() => p.onToggleRule(r)} label="有効" />
                <div className="grow">
                  <b style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="sq" style={{ width: 8, height: 8, borderRadius: 2, background: folderColor(r.folder), display: 'inline-block' }} />
                    {folderDisplay(r.folder)}へ
                  </b>
                  <small>
                    {r.conditions.map(c => `${LABELS[c.field]}「${c.value}」`).join(r.match === 'any' ? ' または ' : ' かつ ')}
                    {r.accountIds && r.accountIds.length > 0 && `｜${r.accountIds.map(accName).join('・')} のみ`}
                    {r.markRead && '｜既読にする'}
                  </small>
                </div>
                <button className="icon-btn" aria-label="上へ" disabled={i === 0} onClick={() => p.onMoveRule(r, -1)}><IconUp size={16} /></button>
                <button className="icon-btn" aria-label="下へ" disabled={i === rules.length - 1} onClick={() => p.onMoveRule(r, 1)}><IconDown size={16} /></button>
                <button className="btn" onClick={() => p.onEditRule(r)}>編集</button>
                <button className="btn danger" onClick={() => p.onRemoveRule(r)}>削除</button>
              </div>
            ))}
          </div>
        )}

        {tab === 'calendar' && (
          <div className="section">
            <CalendarSetup status={p.gcalStatus} onStatus={p.onGcalStatus} />
            <div className="row-card">
              <div className="grow"><b>週の始まり</b><small>週表示・月表示の左端の曜日</small></div>
              <div className="seg">
                {[[0, '日曜'], [1, '月曜']].map(([v, l]) => <button key={v} className={Number(settings.weekStart || 0) === v ? 'on' : ''} onClick={() => p.onSettings({ weekStart: v })}>{l}</button>)}
              </div>
            </div>
            {!MOBILE && <div className="detected" style={{ fontSize: 12 }}>
              カレンダー画面のショートカット：T 今日 ／ ← → 前・次 ／ D 日・W 週・M 月 ／ N 新しい予定 ／ Ctrl＋ホイール 拡大・縮小 ／ 空いている時間をドラッグで予定作成・予定をドラッグで移動・下端で長さ変更
            </div>}
          </div>
        )}

        {tab === 'todo' && (
          <div className="section">
            {settings.todo && settings.todo.baseUrl ? (
              <div className="row-card wrap">
                <div className="grow">
                  <b>{settings.todo.mode === 'company' ? '会社のサーバー（自分専用）とつながっています' : 'Webアプリ版とつながっています'}</b>
                  <small>{settings.todo.mode === 'company' ? '社員ひとりずつ別々で、ほかの人からは見えません。' : settings.todo.baseUrl}</small>
                  <small>PC・スマホのどこで変えても同期されます。古い内容での上書きはしません（他の端末で先に変えていたら、そちらを取り込みます）。</small>
                </div>
                <div className="row-actions">
                  <button className="btn" onClick={async () => { if (window.confirm('接続先の設定を外しますか？（サーバーのデータは消えません）')) { await api.todo.disconnect(); p.onSettings({}); } }}>接続を外す</button>
                </div>
              </div>
            ) : (
              <TodoSetup settings={settings} onSettings={s => p.onSettings({ todo: s.todo })} compact />
            )}
          </div>
        )}

        {tab === 'general' && (
          <div className="section">
            {[
              ['showPreview', '一覧に本文の書き出しを表示', 'オフにすると、一覧は件名と差出人だけのすっきり表示になります（認証コードは常に表示）'],
              ['notifications', MOBILE ? '通知' : 'デスクトップ通知', '新着メールを通知します'],
              ['autoCopyOtp', '認証コードを自動でコピー', 'ワンタイムパスワードのメールが届いたら、コードをクリップボードに入れます'],
              ['loadRemoteImages', '外部の画像をいつも表示', 'オフにすると開封の追跡を防げます（メールごとに表示もできます）'],
              ...(MOBILE ? [] : [
                ['minimizeToTray', '×で閉じてもトレイで受信を続ける', 'オンのままがおすすめ（認証コードをすぐ受け取れます）'],
                ['launchAtLogin', 'Windows 起動時に自動で起動', 'トレイに常駐した状態で起動します']
              ])
            ].map(([k, t, d]) => (
              <div key={k} className="row-card">
                <div className="grow"><b>{t}</b><small>{d}</small></div>
                <Switch checked={!!settings[k]} onChange={v => p.onSettings({ [k]: v })} label={t} />
              </div>
            ))}
            {NATIVE && <BackgroundCard />}
            <ConfigCard onImported={p.onImported} />
            {!MOBILE && (
              <div className="detected" style={{ marginTop: 8 }}>
                ショートカット：F5 受信を確認 ／ Ctrl+N 新規メール ／ ↑↓ 移動 ／ E アーカイブ ／ Delete 削除 ／ R 返信 ／ Ctrl+Enter 送信
              </div>
            )}
            <div className="row-card">
              <div className="grow">
                <b>BullShitJobs v{p.version}</b>
                <small>{updateText(p.update, p.packaged)}</small>
              </div>
              {p.update && (p.update.state === 'ready' || p.update.state === 'available')
                ? <button className="btn-sticker" onClick={p.onInstallUpdate}>{p.update.state === 'available' ? 'ダウンロード' : '再起動して更新'}</button>
                : <button className="btn" onClick={p.onCheckUpdate} disabled={!p.packaged || (p.update && ['checking', 'downloading'].includes(p.update.state))}>更新を確認</button>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
