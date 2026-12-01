import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useBack } from '../back.js';
import { folderColor, folderDisplay, stripRe } from '../util.js';

const api = window.bsm;
const LABELS = { from: '差出人が', fromDomain: '差出人のドメインが', fromName: '差出人名に含む', subject: '件名に含む', to: '宛先に含む' };
const ORDER = ['from', 'fromDomain', 'subject', 'fromName', 'to'];
const PRESETS = ['認証コード', '請求書・領収書', 'ニュースレター', '通知'];
const FREE_DOMAINS = /^(gmail|googlemail|yahoo|outlook|hotmail|icloud|me|docomo|ezweb|au|softbank|i\.softbank)\./;

function initialConds(seed, rule) {
  if (rule) {
    const used = rule.conditions.map(c => ({ ...c, on: true }));
    const rest = ORDER.filter(f => !used.some(c => c.field === f)).slice(0, 2).map(field => ({ field, value: '', on: false }));
    return [...used, ...rest];
  }
  if (seed) {
    const addr = seed.from.address || '';
    const domain = addr.split('@')[1] || '';
    return [
      { field: 'from', value: addr, on: true },
      { field: 'fromDomain', value: domain, on: false, hint: FREE_DOMAINS.test(domain + '.') ? '（フリーメールなので非推奨）' : '' },
      { field: 'subject', value: stripRe(seed.subject), on: false },
      { field: 'fromName', value: seed.from.name || '', on: false }
    ].filter(c => c.value || c.field === 'subject');
  }
  return ORDER.slice(0, 4).map(field => ({ field, value: '', on: false }));
}

export default function RuleDialog({ seed, rule, accounts, mailboxes, rules, onClose, onSaved }) {
  useBack(() => { onClose(); return true; });
  const [conds, setConds] = useState(() => initialConds(seed, rule));
  const [match, setMatch] = useState(rule ? rule.match : 'all');
  const seedAccount = seed ? seed.accountId : rule && rule.accountIds && rule.accountIds[0];
  const [onlyAccount, setOnlyAccount] = useState(!!(rule && rule.accountIds && rule.accountIds.length));
  const [folder, setFolder] = useState(rule ? rule.folder : '');
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [applyExisting, setApplyExisting] = useState(!rule);
  const [markRead, setMarkRead] = useState(rule ? !!rule.markRead : false);
  const [count, setCount] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const inputRef = useRef(null);

  const draft = useMemo(() => ({
    ...(rule || {}),
    match,
    conditions: conds.filter(c => c.on && String(c.value).trim()).map(({ field, value }) => ({ field, value: String(value).trim() })),
    folder,
    accountIds: onlyAccount && seedAccount ? [seedAccount] : [],
    markRead,
    enabled: rule ? rule.enabled : true
  }), [rule, match, conds, folder, onlyAccount, seedAccount, markRead]);

  // 今ある該当メールの件数
  useEffect(() => {
    setCount(null);
    if (draft.conditions.length === 0) return;
    const t = setTimeout(() => { api.countRule(draft).then(setCount).catch(() => setCount(null)); }, 450);
    return () => clearTimeout(t);
  }, [JSON.stringify(draft.conditions), draft.match, JSON.stringify(draft.accountIds)]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (adding && inputRef.current) inputRef.current.focus(); }, [adding]);

  const folders = useMemo(() => {
    const fromRules = rules.map(r => r.folder);
    const fromServer = Object.values(mailboxes).flat().filter(m => !m.specialUse && m.path !== 'INBOX' && m.path !== '[Gmail]').map(m => m.path);
    const list = [...new Set([...fromRules, ...fromServer, ...PRESETS])];
    if (folder && !list.includes(folder)) list.unshift(folder);
    return list;
  }, [rules, mailboxes, folder]);

  const setCond = (i, patch) => setConds(cs => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const seedAcc = accounts.find(a => a.id === seedAccount);

  async function save() {
    setErr('');
    if (draft.conditions.length === 0) { setErr('条件を1つ以上チェックしてください'); return; }
    if (!draft.folder) { setErr('移動先フォルダを選んでください'); return; }
    setBusy(true);
    try {
      const res = await api.saveRule(draft, { applyExisting });
      onSaved(res);
    } catch (e) { setErr(e.message); setBusy(false); }
  }

  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="振り分けルール">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="dialog-title">
            <h2>{rule ? '振り分けルールを編集' : seed ? 'このメールを自動で振り分ける' : '振り分けルールを作る'}</h2>
            <span className="marker-sticker">Sort the BS.</span>
          </div>
          <p className="sub">{seed ? '条件はこのメールから入力済みです。使う条件にチェックして、移動先を選ぶだけ。' : '条件にチェックを入れて値を入力し、移動先を選んでください。'}</p>
        </div>

        <div className="section">
          <div className="section-label">
            <span>条件</span>
            <div className="seg" role="group" aria-label="条件の組み合わせ">
              <button className={match === 'all' ? 'on' : ''} aria-pressed={match === 'all'} onClick={() => setMatch('all')}>すべて一致</button>
              <button className={match === 'any' ? 'on' : ''} aria-pressed={match === 'any'} onClick={() => setMatch('any')}>どれか一致</button>
            </div>
          </div>
          {conds.map((c, i) => (
            <label key={i} className={'cond' + (c.on ? ' on' : '')}>
              <input type="checkbox" checked={c.on} onChange={e => setCond(i, { on: e.target.checked })} />
              <span className="k">{LABELS[c.field]}</span>
              <input className="v" value={c.value} placeholder="入力…" aria-label={LABELS[c.field]}
                onChange={e => setCond(i, { value: e.target.value, on: e.target.value.trim() ? true : c.on })} />
              {c.hint && <small style={{ color: 'var(--subtle)', fontSize: 12, whiteSpace: 'nowrap' }}>{c.hint}</small>}
            </label>
          ))}
          {seedAcc && accounts.length > 1 && (
            <label className={'cond' + (onlyAccount ? ' on' : '')}>
              <input type="checkbox" checked={onlyAccount} onChange={e => setOnlyAccount(e.target.checked)} />
              <span className="k">受信アカウントが</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span className="dot" style={{ background: seedAcc.color }} />{seedAcc.label || seedAcc.email}</span>
            </label>
          )}
        </div>

        <div className="section">
          <div className="section-label"><span>移動先フォルダ</span></div>
          <div className="chips">
            {folders.map(f => (
              <button key={f} className={'chip' + (folder === f ? ' on' : '')} aria-pressed={folder === f} onClick={() => setFolder(f)}>
                <span className="sq" style={{ width: 8, height: 8, borderRadius: 2, background: folderColor(f) }} />{folderDisplay(f)}
              </button>
            ))}
            {adding ? (
              <input ref={inputRef} className="chip-input" placeholder="フォルダ名 → Enter" value={newName}
                onChange={e => setNewName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && newName.trim()) { setFolder(newName.trim().replace(/[/\\]/g, '・')); setAdding(false); setNewName(''); }
                  if (e.key === 'Escape') { setAdding(false); setNewName(''); }
                }}
                onBlur={() => { if (newName.trim()) setFolder(newName.trim().replace(/[/\\]/g, '・')); setAdding(false); setNewName(''); }} />
            ) : (
              <button className="chip new" onClick={() => setAdding(true)}>＋ 新しいフォルダ</button>
            )}
          </div>
        </div>

        <div className="opts">
          <label className="opt">
            <input type="checkbox" checked={applyExisting} onChange={e => setApplyExisting(e.target.checked)} />
            今の受信トレイにあるメールにも適用
            <small>{draft.conditions.length === 0 ? '' : count === null ? '（数えています…）' : `（該当 ${count} 件）`}</small>
          </label>
          <label className="opt">
            <input type="checkbox" checked={markRead} onChange={e => setMarkRead(e.target.checked)} />
            振り分けたメールを既読にする
          </label>
        </div>

        <div className="dialog-foot">
          {err && <span className="err">{err}</span>}
          <button className="btn-ghost" onClick={onClose}>キャンセル</button>
          <button className="btn-sticker" style={{ height: 44, padding: '0 24px', fontSize: 14 }} onClick={save} disabled={busy}>
            {busy ? '保存中…' : rule ? 'ルールを保存' : 'ルールを作成'}
          </button>
        </div>
      </div>
    </div>
  );
}
