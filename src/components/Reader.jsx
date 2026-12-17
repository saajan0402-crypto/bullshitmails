import React, { useEffect, useRef, useState } from 'react';
import { IconReply, IconForward, IconArchive, IconTrash, IconFilter, IconMail, IconClip, IconStar } from './Icons.jsx';
import { formatFull, initial, fmtSize, fmtAddr } from '../util.js';
import BulldogLoader, { useDelayed } from './Loader.jsx';

export const REMOTE = /(<img[^>]+src\s*=\s*["']?\s*https?:|url\(\s*["']?https?:|background\s*=\s*["']?https?:)/i;

function buildDoc(html, allowImages) {
  const remote = allowImages ? ' https: http:' : '';
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:${remote}; style-src 'unsafe-inline'${remote}; font-src data:${remote}; media-src 'none'; form-action 'none'">
<base target="_blank">
<style>html,body{margin:0;padding:0;background:#FFFFFF}body{font-family:Inter,'Noto Sans JP','Yu Gothic UI','Meiryo UI',sans-serif;font-size:15px;line-height:1.75;color:#2A2F35;word-break:break-word;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}a{color:#16181B}blockquote{margin:0 0 0 8px;padding-left:12px;border-left:2px solid #E4E4DE;color:#5C636B}pre{white-space:pre-wrap}</style>
</head><body>${html}</body></html>`;
}

export function HtmlBody({ html, allowImages }) {
  const ref = useRef(null);
  const [h, setH] = useState(300);
  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let ro;
    const fit = () => {
      try {
        const doc = frame.contentDocument;
        if (!doc) return;
        // 本文のリンクは外部ブラウザで開く（スマホのWebViewは新しいウィンドウを開けないため、ここで受け取る）
        if (!doc.__bsjLinks) {
          doc.__bsjLinks = true;
          doc.addEventListener('click', e => {
            const a = e.target && e.target.closest && e.target.closest('a[href]');
            if (!a) return;
            const href = a.getAttribute('href') || '';
            if (/^(https?|mailto):/i.test(href)) { e.preventDefault(); window.bsm.openExternal(href); }
          });
        }
        setH(Math.max(120, doc.documentElement.scrollHeight + 8));
        if (!ro && window.ResizeObserver) { ro = new ResizeObserver(() => setH(Math.max(120, doc.documentElement.scrollHeight + 8))); ro.observe(doc.body); }
      } catch (e) { /* noop */ }
    };
    frame.addEventListener('load', fit);
    return () => { frame.removeEventListener('load', fit); if (ro) ro.disconnect(); };
  }, [html, allowImages]);
  return (
    <iframe
      ref={ref} title="メール本文" className="body-frame" style={{ height: h }}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={buildDoc(html, allowImages)}
    />
  );
}

export function TextBody({ text }) {
  const parts = String(text || '').split(/(https?:\/\/[^\s<>「」（）()]+)/g);
  return (
    <div className="body-text">
      {parts.map((p, i) => (/^https?:\/\//.test(p)
        ? <a key={i} href={p} target="_blank" rel="noreferrer" style={{ color: '#16181B' }} onClick={e => { e.preventDefault(); window.bsm.openExternal(p); }}>{p}</a>
        : <React.Fragment key={i}>{p}</React.Fragment>))}
    </div>
  );
}

export default function Reader({ message, detail, error, account, settings, onReply, onReplyAll, onForward, onArchive, onTrash, onUnread, onStar, onMakeRule, onCopy, onSaveAttachment }) {
  const [allowImages, setAllowImages] = useState(false);
  const [copied, setCopied] = useState(false);
  const showLoader = useDelayed(!!message && !detail && !error, 300);
  useEffect(() => { setAllowImages(!!settings.loadRemoteImages); setCopied(false); }, [message && message.uid, settings.loadRemoteImages]);

  if (!message) {
    return (
      <article className="card reader">
        <div className="reader-empty"><span className="big">No BS. Just mail.</span><span>メールを選ぶとここに表示されます</span></div>
      </article>
    );
  }

  const d = detail;
  const hasRemote = d && d.html && REMOTE.test(d.html);
  return (
    <article className="card reader" aria-label="メール本文">
      <div className="actions">
        <button className="btn" onClick={() => d && onReply(d)} disabled={!d}><IconReply size={15} />返信</button>
        <button className="btn" onClick={() => d && onReplyAll(d)} disabled={!d}>全員に返信</button>
        <button className="btn" onClick={() => d && onForward(d)} disabled={!d}><IconForward size={15} />転送</button>
        <span className="act-sep" />
        <button className="icon-btn" onClick={onArchive} aria-label="アーカイブ" title="アーカイブ（E）"><IconArchive size={18} /></button>
        <button className="icon-btn danger" onClick={onTrash} aria-label="削除" title="削除（Delete）"><IconTrash size={18} /></button>
        <button className="icon-btn" onClick={onUnread} aria-label="未読にする" title="未読に戻す"><IconMail size={18} /></button>
        {onStar && <button className={'icon-btn star-btn' + (message.flagged ? ' on' : '')} onClick={onStar} aria-pressed={!!message.flagged}
          aria-label={message.flagged ? 'お気に入りから外す' : 'お気に入りに追加'} title={message.flagged ? 'お気に入りから外す（S）' : 'お気に入りに追加（S）'}><IconStar size={18} filled={message.flagged} /></button>}
        <div className="spacer" />
        <button className="btn-sticker" onClick={onMakeRule}><IconFilter size={15} />振り分けを作る</button>
      </div>

      <div className="head">
        <h1>{(d && d.subject) || message.subject}</h1>
        <div className="sender">
          <span className="avatar">{initial(message.from)}</span>
          <div className="meta">
            <b>{message.from.name || message.from.address} {message.from.name && <span className="addr">{message.from.address}</span>}</b>
            <span className="to">
              宛先：{d ? d.to.map(fmtAddr).join(', ') || '(なし)' : '…'}
              {d && d.cc.length > 0 && `　CC：${d.cc.map(fmtAddr).join(', ')}`}
              {account && `（${account.label || account.email}）`}
            </span>
          </div>
          <span className="date">{formatFull(message.date)}</span>
        </div>
      </div>

      {d && d.otp && (
        <div className="otp-banner">
          <span className="lbl">認証コード</span>
          <span className="otp-chip">{d.otp}</span>
          <button className={'btn-copy' + (copied ? ' done' : '')} onClick={() => { onCopy(d.otp); setCopied(true); }}>{copied ? 'コピー済み' : 'コピー'}</button>
        </div>
      )}

      {d && d.attachments.length > 0 && (
        <div className="attachments">
          {d.attachments.map(a => (
            <button key={a.index} className="att" onClick={() => onSaveAttachment(a.index)} title="クリックで保存">
              <IconClip size={14} /><span>{a.filename}</span><small>{fmtSize(a.size)}</small>
            </button>
          ))}
        </div>
      )}

      {error && <div className="detected" style={{ color: 'var(--danger)' }}>{error}</div>}
      {!d && !error && showLoader && <div className="reader-loading"><BulldogLoader /></div>}
      {d && hasRemote && !allowImages && (
        <div className="img-banner">外部の画像は止めています（追跡防止）。<button onClick={() => setAllowImages(true)}>このメールの画像を表示</button></div>
      )}
      {d && <div className="mail-paper">{d.html ? <HtmlBody html={d.html} allowImages={allowImages} /> : <TextBody text={d.text} />}</div>}
    </article>
  );
}
